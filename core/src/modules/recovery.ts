import type { BrowserAdapter, TabId, TabInfo } from '../adapters/browser-adapter';
import type { Clock } from '../kernel/clock';
import type { Logger } from '../kernel/logger';
import { isSensitiveUrl, type CoreConfig } from '../kernel/policy';
import type { IncidentRecord, RecoveryStats } from '../store/records';
import type { SqliteStore } from '../store/sqlite-store';

export interface RecoveryDecision {
  action: 'rebuild' | 'reload' | 'none';
  tabId: TabId;
  url: string;
  attempt: number;
  reason: string;
  delayMs: number;
}

export interface RecoveryOutcome {
  decision: RecoveryDecision;
  executed: boolean;
  ok: boolean;
  detail: string;
}

const ACTIONABLE = new Set(['renderer-crash', 'renderer-oom', 'tab-unresponsive']);

/**
 * Recovery owns the "should we try again?" question. Every answer is recorded with its
 * reason, so a blocked recovery is diagnosable rather than mysterious.
 *
 * Safety rules baked in here, not in each caller:
 *  - a tab may not be recovered more than N times inside a window (no reload loops);
 *  - a cooldown sits between attempts on the same tab;
 *  - sensitive URLs (payment/login/one-time links) are never auto-reloaded, because a reload
 *    can repeat the operation the user was performing;
 *  - an engine-managed failure (GPU process) is not something a page reload can fix.
 */
export class Recovery {
  private readonly attemptTimes = new Map<TabId, number[]>();
  private readonly lastAttemptAt = new Map<TabId, number>();
  private readonly inFlight = new Set<TabId>();
  private blocked = 0;
  private readonly decisions: RecoveryOutcome[] = [];

  constructor(
    private readonly deps: {
      adapter: BrowserAdapter;
      store: SqliteStore;
      clock: Clock;
      config: CoreConfig;
      logger: Logger;
      onOutcome?: (outcome: RecoveryOutcome) => void;
    },
  ) {}

  decide(incident: IncidentRecord): RecoveryDecision {
    const now = this.deps.clock.now();
    const policy = this.deps.config.recovery;
    const tabId = incident.tabId ?? '';
    const url = incident.url ?? '';
    const base = { tabId, url, attempt: 0, delayMs: 0 };

    // Non-actionable failures are answered first: a GPU process death has no tab, and
    // reporting it as "no tab" would hide the real reason from the diagnostics.
    if (!ACTIONABLE.has(incident.kind)) {
      const reason =
        incident.kind === 'gpu-process-crash'
          ? 'gpu-process-is-managed-by-chromium'
          : 'not-auto-recoverable';
      return { ...base, action: 'none', reason };
    }
    if (!tabId) {
      return { ...base, action: 'none', reason: 'no-tab' };
    }
    if (url && isSensitiveUrl(url, policy)) {
      return { ...base, action: 'none', reason: 'sensitive-url' };
    }

    const attempts = (this.attemptTimes.get(tabId) ?? []).filter((t) => now - t <= policy.windowMs);
    if (attempts.length >= policy.maxAttemptsPerTab) {
      return {
        ...base,
        action: 'none',
        attempt: attempts.length,
        reason: 'attempt-limit',
      };
    }
    const last = this.lastAttemptAt.get(tabId);
    if (last !== undefined && now - last < policy.cooldownMs) {
      return {
        ...base,
        action: 'none',
        attempt: attempts.length,
        reason: 'cooldown',
      };
    }

    const attempt = attempts.length + 1;
    const delayMs = policy.backoffMs[attempt - 1] ?? 0;
    const action = incident.kind === 'tab-unresponsive' ? 'reload' : 'rebuild';
    return { ...base, action, attempt, delayMs, reason: `attempt-${attempt}` };
  }

  /** Decide, act, verify the tab is actually usable, and record the result honestly. */
  async recover(incident: IncidentRecord): Promise<RecoveryOutcome> {
    const decision = this.decide(incident);
    if (decision.action === 'none') {
      this.blocked += 1;
      this.deps.logger.info('recovery blocked', { tabId: decision.tabId, reason: decision.reason });
      const outcome: RecoveryOutcome = {
        decision,
        executed: false,
        ok: false,
        detail: decision.reason,
      };
      this.remember(outcome);
      return outcome;
    }
    if (this.inFlight.has(decision.tabId)) {
      const outcome: RecoveryOutcome = {
        decision: { ...decision, action: 'none', reason: 'in-flight' },
        executed: false,
        ok: false,
        detail: 'a recovery for this tab is already running',
      };
      this.remember(outcome);
      return outcome;
    }

    this.inFlight.add(decision.tabId);
    try {
      if (decision.delayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, decision.delayMs));
      }
      const now = this.deps.clock.now();
      const list = this.attemptTimes.get(decision.tabId) ?? [];
      list.push(now);
      this.attemptTimes.set(decision.tabId, list.filter((t) => now - t <= this.deps.config.recovery.windowMs));
      this.lastAttemptAt.set(decision.tabId, now);

      const acted =
        decision.action === 'rebuild'
          ? await this.deps.adapter.rebuildTab(decision.tabId, decision.url)
          : await this.deps.adapter.reloadTab(decision.tabId);

      const tabs = await this.deps.adapter.listTabs();
      const tab: TabInfo | undefined = tabs.find((t) => t.id === decision.tabId);
      const healthy = acted && tab !== undefined && tab.alive && !tab.unresponsive;
      const detail = !acted
        ? 'the engine refused the action'
        : !tab
          ? 'the tab no longer exists'
          : !tab.alive
            ? 'the renderer did not come back'
            : tab.unresponsive
              ? 'the tab is still unresponsive'
              : 'ok';

      this.deps.store.insertRecovery({
        at: now,
        incidentId: incident.id ?? null,
        tabId: decision.tabId,
        url: decision.url,
        action: decision.action,
        attempt: decision.attempt,
        ok: healthy,
        reason: healthy ? decision.reason : `${decision.reason}:${detail}`,
      });

      const outcome: RecoveryOutcome = { decision, executed: true, ok: healthy, detail };
      this.deps.logger[healthy ? 'info' : 'warn']('recovery', {
        tabId: decision.tabId,
        action: decision.action,
        attempt: decision.attempt,
        ok: healthy,
        detail,
      });
      this.remember(outcome);
      return outcome;
    } finally {
      this.inFlight.delete(decision.tabId);
    }
  }

  private remember(outcome: RecoveryOutcome): void {
    this.decisions.push(outcome);
    if (this.decisions.length > 200) this.decisions.shift();
    try {
      this.deps.onOutcome?.(outcome);
    } catch {
      // Notification failure must not fail the recovery.
    }
  }

  blockedCount(): number {
    return this.blocked;
  }

  attemptsFor(tabId: TabId): number {
    const now = this.deps.clock.now();
    return (this.attemptTimes.get(tabId) ?? []).filter(
      (t) => now - t <= this.deps.config.recovery.windowMs,
    ).length;
  }

  stats(): RecoveryStats {
    return this.deps.store.recoveryStats(0);
  }

  recent(): readonly RecoveryOutcome[] {
    return this.decisions;
  }
}

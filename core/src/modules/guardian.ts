import type { AdapterEvent } from '../adapters/browser-adapter';
import type { Clock } from '../kernel/clock';
import type { Logger } from '../kernel/logger';
import type { CoreConfig } from '../kernel/policy';
import type { IncidentRecord, Severity } from '../store/records';
import type { SqliteStore } from '../store/sqlite-store';

export interface GuardianStats {
  total: number;
  byKind: Record<string, number>;
  lastAt: number | null;
}

/** Duplicate suppression window: both 'crashed' and 'render-process-gone' describe one death. */
const DEDUPE_MS = 3000;

/**
 * Guardian turns raw adapter events into incidents with an identity, a severity and a
 * persistent record. It never acts: decisions belong to Recovery/APEX so a detector
 * cannot start reloading pages on its own.
 */
export class Guardian {
  private readonly crashTimes = new Map<string, number[]>();
  private readonly unresponsiveTimes = new Map<string, number[]>();
  private readonly navFailureTimes = new Map<string, number[]>();
  private readonly dedupe = new Map<string, number>();
  private readonly byKind = new Map<string, number>();
  private lastAt: number | null = null;
  private total = 0;

  constructor(
    private readonly deps: {
      store: SqliteStore;
      clock: Clock;
      config: CoreConfig;
      logger: Logger;
    },
  ) {}

  handle(event: AdapterEvent): IncidentRecord | null {
    const now = this.deps.clock.now();
    switch (event.type) {
      case 'tab-crashed':
        this.note(this.crashTimes, event.tabId, now);
        return this.record({
          kind: event.reason === 'oom' ? 'renderer-oom' : 'renderer-crash',
          tabId: event.tabId,
          url: event.url,
          reason: event.reason,
          severity: 'error',
          detail: { exitCode: event.exitCode },
        });
      case 'tab-unresponsive':
        this.note(this.unresponsiveTimes, event.tabId, now);
        return this.record({
          kind: 'tab-unresponsive',
          tabId: event.tabId,
          url: event.url,
          reason: 'unresponsive',
          severity: 'warning',
          detail: null,
        });
      case 'tab-destroyed':
        return this.record({
          kind: 'webcontents-destroyed',
          tabId: event.tabId,
          url: null,
          reason: 'destroyed',
          severity: 'info',
          detail: null,
        });
      case 'navigation-failed':
        this.note(this.navFailureTimes, `${event.tabId}|${originOf(event.url)}`, now);
        return this.record({
          kind: 'navigation-failed',
          tabId: event.tabId,
          url: event.url,
          reason: event.description,
          severity: 'info',
          detail: { code: event.code },
        });
      case 'gpu-crashed':
        return this.record({
          kind: 'gpu-process-crash',
          tabId: null,
          url: null,
          reason: event.reason,
          severity: 'critical',
          detail: null,
        });
      case 'child-process-gone':
        return this.record({
          kind: `child-process-${event.processType}`,
          tabId: null,
          url: null,
          reason: event.reason,
          severity: event.reason === 'clean-exit' ? 'info' : 'error',
          detail: { exitCode: event.exitCode },
        });
      case 'tab-responsive':
      case 'tabs-changed':
        return null;
      default:
        return null;
    }
  }

  private record(input: Omit<IncidentRecord, 'at' | 'id'>): IncidentRecord | null {
    const now = this.deps.clock.now();
    const key = `${input.kind}:${input.tabId ?? '-'}`;
    const last = this.dedupe.get(key);
    if (last !== undefined && now - last < DEDUPE_MS) {
      this.deps.logger.debug('guardian dedupe', { key });
      return null;
    }
    this.dedupe.set(key, now);
    const incident: IncidentRecord = { ...input, at: now };
    const id = this.deps.store.insertIncident(incident);
    incident.id = id;
    this.total += 1;
    this.byKind.set(incident.kind, (this.byKind.get(incident.kind) ?? 0) + 1);
    this.lastAt = now;
    this.deps.logger.warn('incident', {
      kind: incident.kind,
      tabId: incident.tabId,
      url: incident.url,
      severity: incident.severity,
    });
    return incident;
  }

  private note(map: Map<string, number[]>, key: string, now: number): void {
    const list = map.get(key) ?? [];
    list.push(now);
    // Keep the arrays bounded; only the last hour matters for any policy.
    const cutoff = now - 60 * 60 * 1000;
    while (list.length > 0 && (list[0] ?? 0) < cutoff) list.shift();
    map.set(key, list);
  }

  countWithin(map: Map<string, number[]>, key: string, windowMs: number, now: number): number {
    const list = map.get(key) ?? [];
    return list.filter((t) => now - t <= windowMs).length;
  }

  crashesFor(tabId: string, windowMs: number): number {
    return this.countWithin(this.crashTimes, tabId, windowMs, this.deps.clock.now());
  }

  unresponsiveFor(tabId: string, windowMs: number): number {
    return this.countWithin(this.unresponsiveTimes, tabId, windowMs, this.deps.clock.now());
  }

  navigationFailuresFor(tabId: string, origin: string, windowMs: number): number {
    return this.countWithin(
      this.navFailureTimes,
      `${tabId}|${origin}`,
      windowMs,
      this.deps.clock.now(),
    );
  }

  stats(): GuardianStats {
    return { total: this.total, byKind: Object.fromEntries(this.byKind), lastAt: this.lastAt };
  }

  /** Tabs with any failure inside the window — used by the dashboard and by recovery cooldowns. */
  tabsWithFailures(windowMs: number): string[] {
    const now = this.deps.clock.now();
    const out: string[] = [];
    for (const [tabId, times] of this.crashTimes) {
      if (times.some((t) => now - t <= windowMs)) out.push(tabId);
    }
    return out;
  }
}

export function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

export function severityRank(s: Severity): number {
  switch (s) {
    case 'info':
      return 0;
    case 'warning':
      return 1;
    case 'error':
      return 2;
    case 'critical':
      return 3;
  }
}

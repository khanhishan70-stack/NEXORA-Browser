import type { AdapterEvent, MetricsSnapshot } from '../adapters/browser-adapter';
import type { Clock } from '../kernel/clock';
import type { CoreConfig } from '../kernel/policy';
import { originOf, type Guardian } from './guardian';
import type { Severity } from '../store/records';

export type WarningKind =
  | 'memory-pressure'
  | 'cpu-pressure'
  | 'repeated-unresponsiveness'
  | 'crash-loop-risk'
  | 'navigation-failures'
  | 'gpu-unstable';

export interface Warning {
  key: string;
  kind: WarningKind;
  severity: Severity;
  at: number;
  expiresAt: number;
  message: string;
  evidence: Record<string, unknown>;
}

/**
 * Sentinel predicts problems; it never acts on them. Two rules keep it from crying wolf:
 *
 * 1. Hysteresis — a threshold must be breached for `sustainedTicks` consecutive samples
 *    before a warning exists, and must be normal for `clearTicks` before it clears. A single
 *    spike is recorded (`spikesIgnored`) instead of raised.
 * 2. No termination — nothing here suspends, reloads or closes a tab. Unreliable predictions
 *    must never decide a site's fate.
 */
export class Sentinel {
  private readonly active = new Map<string, Warning>();
  private readonly raised: Warning[] = [];
  private memBreach = 0;
  private memOk = 0;
  private cpuBreach = 0;
  private cpuOk = 0;
  private cpuBreachSeverity: Severity = 'warning';
  private memBreachSeverity: Severity = 'warning';
  private spikesIgnored = 0;

  constructor(
    private readonly deps: { clock: Clock; config: CoreConfig; guardian: Guardian },
  ) {}

  warnings(): Warning[] {
    const now = this.deps.clock.now();
    for (const [key, w] of this.active) {
      if (w.expiresAt <= now) this.active.delete(key);
    }
    return Array.from(this.active.values()).sort((a, b) => b.at - a.at);
  }

  spikes(): number {
    return this.spikesIgnored;
  }

  /** True only while a measured memory/CPU pressure warning is active. */
  pressure(): boolean {
    return this.warnings().some(
      (w) => w.kind === 'memory-pressure' || w.kind === 'cpu-pressure',
    );
  }

  onSample(sample: MetricsSnapshot): Warning[] {
    const t = this.deps.config.sentinel;
    const changed: Warning[] = [];
    const memPct = sample.memTotalMB > 0 ? (sample.memUsedMB / sample.memTotalMB) * 100 : 0;

    if (memPct >= t.memoryUsedPctCritical) {
      this.memBreach += 1;
      this.memBreachSeverity = 'critical';
      this.memOk = 0;
    } else if (memPct >= t.memoryUsedPctWarn) {
      this.memBreach += 1;
      this.memBreachSeverity = 'warning';
      this.memOk = 0;
    } else {
      this.memOk += 1;
      if (this.memBreach > 0 && this.memBreach < t.sustainedTicks) this.spikesIgnored += 1;
      this.memBreach = 0;
    }
    if (this.memBreach >= t.sustainedTicks) {
      const w = this.raise('memory-pressure', 'memory-pressure', this.memBreachSeverity, this.memBreach * 10_000, {
        message:
          this.memBreachSeverity === 'critical'
            ? `Memory is critically low (${memPct.toFixed(1)}% used).`
            : `Memory pressure is rising (${memPct.toFixed(1)}% used).`,
        evidence: {
          usedMB: sample.memUsedMB,
          totalMB: sample.memTotalMB,
          usedPct: Number(memPct.toFixed(1)),
          ticks: this.memBreach,
        },
      });
      if (w) changed.push(w);
    } else if (this.memOk >= t.clearTicks) {
      this.active.delete('memory-pressure');
    }

    if (sample.cpuPct >= t.cpuPctCritical || sample.cpuPct >= t.cpuPctWarn) {
      this.cpuBreach += 1;
      this.cpuBreachSeverity = sample.cpuPct >= t.cpuPctCritical ? 'critical' : 'warning';
      this.cpuOk = 0;
    } else {
      this.cpuOk += 1;
      if (this.cpuBreach > 0 && this.cpuBreach < t.sustainedTicks) this.spikesIgnored += 1;
      this.cpuBreach = 0;
    }
    if (this.cpuBreach >= t.sustainedTicks) {
      const w = this.raise('cpu-pressure', 'cpu-pressure', this.cpuBreachSeverity, this.cpuBreach * 10_000, {
        message: `CPU is saturated (${sample.cpuPct.toFixed(0)}% across the system).`,
        evidence: { cpuPct: sample.cpuPct, ticks: this.cpuBreach },
      });
      if (w) changed.push(w);
    } else if (this.cpuOk >= t.clearTicks) {
      this.active.delete('cpu-pressure');
    }

    return changed;
  }

  onEvent(event: AdapterEvent): Warning | null {
    const t = this.deps.config.sentinel;
    const now = this.deps.clock.now();
    switch (event.type) {
      case 'tab-unresponsive': {
        const n = this.deps.guardian.unresponsiveFor(event.tabId, t.unresponsiveWindowMs);
        if (n < t.unresponsivePerTabWarn) return null;
        return this.raise('repeated-unresponsiveness', `unresponsive:${event.tabId}`, 'warning', t.unresponsiveWindowMs, {
          message: `This tab has stopped responding ${n} times recently.`,
          evidence: { tabId: event.tabId, count: n, url: event.url },
        });
      }
      case 'tab-crashed': {
        const n = this.deps.guardian.crashesFor(event.tabId, t.crashWindowMs);
        if (n < t.crashRateWarn) return null;
        return this.raise('crash-loop-risk', `crash-loop:${event.tabId}`, 'error', t.crashWindowMs, {
          message: `This tab crashed ${n} times in a few minutes; automatic reloads will stop.`,
          evidence: { tabId: event.tabId, count: n, url: event.url },
        });
      }
      case 'navigation-failed': {
        const origin = originOf(event.url);
        const n = this.deps.guardian.navigationFailuresFor(event.tabId, origin, t.navFailureWindowMs);
        if (n < t.navFailuresWarn) return null;
        return this.raise('navigation-failures', `nav:${event.tabId}:${origin}`, 'warning', t.navFailureWindowMs, {
          message: `Repeated connection failures to ${origin}.`,
          evidence: { tabId: event.tabId, origin, count: n, code: event.code },
        });
      }
      case 'gpu-crashed':
        return this.raise('gpu-unstable', 'gpu-unstable', 'error', 5 * 60 * 1000, {
          message: 'The GPU process stopped and was restarted by Chromium.',
          evidence: { reason: event.reason, at: now },
        });
      default:
        return null;
    }
  }

  private raise(
    kind: WarningKind,
    key: string,
    severity: Severity,
    ttlMs: number,
    body: { message: string; evidence: Record<string, unknown> },
  ): Warning | null {
    const now = this.deps.clock.now();
    const existing = this.active.get(key);
    if (existing) {
      // Already warned: refresh the evidence without creating a duplicate warning.
      existing.evidence = body.evidence;
      existing.at = existing.at;
      existing.expiresAt = now + ttlMs;
      existing.severity = severity;
      return null;
    }
    const w: Warning = {
      key,
      kind,
      severity,
      at: now,
      expiresAt: now + ttlMs,
      message: body.message,
      evidence: body.evidence,
    };
    this.active.set(key, w);
    this.raised.push(w);
    if (this.raised.length > 100) this.raised.shift();
    return w;
  }
}

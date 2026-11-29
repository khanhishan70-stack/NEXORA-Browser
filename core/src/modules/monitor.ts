import type { MetricsSnapshot, TabInfo } from '../adapters/browser-adapter';
import type { Clock } from '../kernel/clock';
import type { IncidentRecord, RecoveryStats } from '../store/records';
import type { Guardian } from './guardian';
import type { Recovery } from './recovery';
import type { Sentinel, Warning } from './sentinel';
import type { TabDecision } from './apex';
import type { SqliteStore } from '../store/sqlite-store';

export interface HealthSnapshot {
  at: number;
  health: 'ok' | 'degraded' | 'critical';
  reasons: string[];
  metrics: {
    cpuPct: number;
    memUsedMB: number;
    memTotalMB: number;
    memUsedPct: number;
    /** null = not measurable on this platform; never a made-up 0. */
    gpuMemMB: number | null;
    gpuProcessAlive: boolean;
    thermal: string;
  };
  renderers: { alive: number; crashed: number; unresponsive: number; total: number };
  tabs: number;
  incidents: { total: number; byKind: Record<string, number>; lastAt: number | null };
  recoveries: RecoveryStats;
  recoveryBlocked: number;
  warnings: Warning[];
  recentIncidents: IncidentRecord[];
  throttling: TabDecision[];
}

export class Monitor {
  constructor(
    private readonly deps: {
      clock: Clock;
      store: SqliteStore;
      guardian: Guardian;
      sentinel: Sentinel;
      recovery: Recovery;
    },
  ) {}

  snapshot(metrics: MetricsSnapshot, tabs: readonly TabInfo[], throttling: readonly TabDecision[]): HealthSnapshot {
    const warnings = this.deps.sentinel.warnings();
    const alive = tabs.filter((t) => t.alive).length;
    const crashed = tabs.filter((t) => !t.alive).length;
    const unresponsive = tabs.filter((t) => t.unresponsive).length;
    const memUsedPct =
      metrics.memTotalMB > 0 ? Number(((metrics.memUsedMB / metrics.memTotalMB) * 100).toFixed(1)) : 0;

    const reasons: string[] = [];
    let health: HealthSnapshot['health'] = 'ok';
    if (!metrics.gpuProcessAlive) {
      health = 'critical';
      reasons.push('gpu-process-down');
    }
    for (const w of warnings) {
      if (w.severity === 'critical') {
        health = 'critical';
        reasons.push(w.kind);
      } else if (health !== 'critical') {
        health = 'degraded';
        reasons.push(w.kind);
      }
    }
    if (health === 'ok' && (crashed > 0 || unresponsive > 0)) {
      health = 'degraded';
      if (crashed > 0) reasons.push('crashed-renderer');
      if (unresponsive > 0) reasons.push('unresponsive-tab');
    }

    return {
      at: this.deps.clock.now(),
      health,
      reasons: Array.from(new Set(reasons)),
      metrics: {
        cpuPct: metrics.cpuPct,
        memUsedMB: metrics.memUsedMB,
        memTotalMB: metrics.memTotalMB,
        memUsedPct,
        gpuMemMB: metrics.gpuMemMB,
        gpuProcessAlive: metrics.gpuProcessAlive,
        thermal: metrics.thermal,
      },
      renderers: { alive, crashed, unresponsive, total: tabs.length },
      tabs: tabs.length,
      incidents: this.deps.guardian.stats(),
      recoveries: this.deps.recovery.stats(),
      recoveryBlocked: this.deps.recovery.blockedCount(),
      warnings,
      recentIncidents: this.deps.store.incidents(10),
      throttling: throttling.map((d) => ({ ...d })),
    };
  }
}

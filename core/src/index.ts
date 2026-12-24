import type {
  AdapterEvent,
  BrowserAdapter,
  MetricsSnapshot,
  TabInfo,
} from './adapters/browser-adapter';
import { systemClock, type Clock } from './kernel/clock';
import { createLogger, silentSink, type Logger, type LogSink } from './kernel/logger';
import { mergeConfig, type CoreConfig, type PartialConfig } from './kernel/policy';
import { SqliteStore } from './store/sqlite-store';
import type { IncidentRecord } from './store/records';
import { Guardian } from './modules/guardian';
import { Sentinel, type Warning } from './modules/sentinel';
import { Recovery, type RecoveryDecision, type RecoveryOutcome } from './modules/recovery';
import { Apex, type TabDecision } from './modules/apex';
import { Monitor, type HealthSnapshot } from './modules/monitor';

export type {
  AdapterEvent,
  BrowserAdapter,
  MetricsSnapshot,
  TabInfo,
  TabId,
} from './adapters/browser-adapter';
export type { CoreConfig, PartialConfig } from './kernel/policy';
export type { Warning } from './modules/sentinel';
export type { RecoveryDecision, RecoveryOutcome } from './modules/recovery';
export type { TabDecision } from './modules/apex';
export type { HealthSnapshot } from './modules/monitor';
export type { IncidentRecord, RecoveryStats } from './store/records';
export { FakeAdapter } from './adapters/fake-adapter';
export { SqliteStore } from './store/sqlite-store';
export { DEFAULT_CONFIG, mergeConfig, isSensitiveUrl } from './kernel/policy';

export interface CreateCoreOptions {
  adapter: BrowserAdapter;
  /** SQLite file path, or ':memory:' for tests. */
  dbPath: string;
  config?: PartialConfig;
  clock?: Clock;
  logSink?: LogSink;
  /** When false the core only observes and records; it never asks the adapter to act. */
  autoRecover?: boolean;
  onRecovery?: (outcome: RecoveryOutcome) => void;
  onWarning?: (warning: Warning) => void;
  onIncident?: (incident: IncidentRecord) => void;
  /** Injected so tests never start a real timer. */
  setIntervalFn?: (fn: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

const noopInterval = (): unknown => 0;

export class ResilienceCore {
  readonly config: CoreConfig;
  readonly guardian: Guardian;
  readonly sentinel: Sentinel;
  readonly recovery: Recovery;
  readonly apex: Apex;
  readonly monitor: Monitor;

  private readonly clock: Clock;
  private readonly logger: Logger;
  private readonly store: SqliteStore;
  private readonly adapter: BrowserAdapter;
  private readonly autoRecover: boolean;
  private readonly setIntervalFn: (fn: () => void, ms: number) => unknown;
  private readonly clearIntervalFn: (handle: unknown) => void;
  private readonly options: CreateCoreOptions;
  private unsubscribe: (() => void) | null = null;
  private timer: unknown = null;
  private ticks = 0;
  private lastMetrics: MetricsSnapshot | null = null;
  private lastTabs: readonly TabInfo[] = [];
  private lastThrottling: readonly TabDecision[] = [];

  constructor(options: CreateCoreOptions) {
    this.options = options;
    this.adapter = options.adapter;
    this.clock = options.clock ?? systemClock;
    this.config = mergeConfig(options.config);
    this.autoRecover = options.autoRecover ?? true;
    this.setIntervalFn = options.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms));
    this.clearIntervalFn =
      options.clearIntervalFn ?? ((handle) => clearInterval(handle as NodeJS.Timeout));
    this.logger = createLogger(
      () => this.clock.now(),
      options.logSink ?? silentSink,
    );
    this.store = new SqliteStore({ path: options.dbPath });
    this.guardian = new Guardian({
      store: this.store,
      clock: this.clock,
      config: this.config,
      logger: this.logger,
    });
    this.sentinel = new Sentinel({
      clock: this.clock,
      config: this.config,
      guardian: this.guardian,
    });
    this.recovery = new Recovery({
      adapter: this.adapter,
      store: this.store,
      clock: this.clock,
      config: this.config,
      logger: this.logger,
      onOutcome: options.onRecovery,
    });
    this.apex = new Apex({ adapter: this.adapter, config: this.config });
    this.monitor = new Monitor({
      clock: this.clock,
      store: this.store,
      guardian: this.guardian,
      sentinel: this.sentinel,
      recovery: this.recovery,
    });
  }

  async start(): Promise<void> {
    if (!this.unsubscribe) {
      this.unsubscribe = this.adapter.onEvent((event) => {
        void this.handleEvent(event);
      });
    }
    if (this.timer === null && this.config.tickMs > 0) {
      this.timer = this.setIntervalFn(() => {
        void this.tick();
      }, this.config.tickMs);
    }
    await this.tick();
    this.logger.info('core started', {
      tickMs: this.config.tickMs,
      autoRecover: this.autoRecover,
      engine: this.adapter.engine().engine,
    });
  }

  stop(): void {
    if (this.timer !== null) {
      this.clearIntervalFn(this.timer);
      this.timer = null;
    }
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    try {
      this.store.close();
    } catch {
      // Closing twice is harmless; never throw on shutdown.
    }
  }

  /**
   * One synchronous-ish pass: pull real metrics, record them, let Sentinel judge them and
   * let APEX apply its tab policy. Any of the three failing must not stop the others.
   */
  async tick(): Promise<void> {
    this.ticks += 1;
    try {
      const metrics = await this.adapter.metrics();
      this.lastMetrics = metrics;
      this.store.insertSample({
        at: metrics.at,
        cpuPct: metrics.cpuPct,
        memUsedMB: metrics.memUsedMB,
        memTotalMB: metrics.memTotalMB,
        gpuMemMB: metrics.gpuMemMB,
        rendererCount: metrics.rendererCount,
        thermal: metrics.thermal,
      });
      for (const warning of this.sentinel.onSample(metrics)) this.emitWarning(warning);
    } catch (err) {
      this.logger.error('metrics sample failed', { message: messageOf(err) });
    }

    try {
      const tabs = await this.adapter.listTabs();
      this.lastTabs = tabs;
      this.lastThrottling = await this.apex.apply(tabs, this.sentinel.pressure());
    } catch (err) {
      this.logger.error('tab policy failed', { message: messageOf(err) });
    }

    if (this.ticks % 60 === 0) {
      try {
        this.store.prune(this.clock.now());
      } catch (err) {
        this.logger.warn('prune failed', { message: messageOf(err) });
      }
    }
  }

  /** Entry point for one adapter event. Exposed so tests can drive it without timers. */
  async handleEvent(event: AdapterEvent): Promise<RecoveryOutcome | null> {
    let incident: IncidentRecord | null = null;
    try {
      incident = this.guardian.handle(event);
      if (incident) {
        try {
          this.options.onIncident?.(incident);
        } catch {
          // Listener failures are not core failures.
        }
      }
    } catch (err) {
      this.logger.error('guardian failed', { message: messageOf(err), event: event.type });
    }

    try {
      const warning = this.sentinel.onEvent(event);
      if (warning) this.emitWarning(warning);
    } catch (err) {
      this.logger.error('sentinel failed', { message: messageOf(err), event: event.type });
    }

    if (!incident || !this.autoRecover) return null;
    try {
      return await this.recovery.recover(incident);
    } catch (err) {
      this.logger.error('recovery failed', { message: messageOf(err), tabId: incident.tabId });
      return null;
    }
  }

  async snapshot(): Promise<HealthSnapshot> {
    const metrics = this.lastMetrics ?? (await this.adapter.metrics());
    const tabs = this.lastTabs.length > 0 ? this.lastTabs : await this.adapter.listTabs();
    return this.monitor.snapshot(metrics, tabs, this.lastThrottling);
  }

  warnings(): Warning[] {
    return this.sentinel.warnings();
  }

  incidents(limit = 50): IncidentRecord[] {
    return this.store.incidents(limit);
  }

  recentRecoveries(): RecoveryOutcome[] {
    return [...this.recovery.recent()];
  }

  logs(): ReturnType<Logger['history']> {
    return this.logger.history();
  }

  private emitWarning(warning: Warning): void {
    try {
      this.options.onWarning?.(warning);
    } catch {
      // Same rule as above.
    }
  }
}

export function createResilienceCore(options: CreateCoreOptions): ResilienceCore {
  return new ResilienceCore(options);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Convenience for tests and for hosts that never want a timer. */
export const noTimer = { setIntervalFn: noopInterval, clearIntervalFn: (): void => undefined };

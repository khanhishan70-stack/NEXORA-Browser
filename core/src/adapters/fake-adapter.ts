import type {
  AdapterEvent,
  BrowserAdapter,
  EngineInfo,
  MetricsSnapshot,
  TabId,
  TabInfo,
} from './browser-adapter';

export interface RecordedAction {
  kind: 'rebuild' | 'reload' | 'throttle';
  tabId: TabId;
  url?: string;
  throttled?: boolean;
}

/**
 * Test double that behaves like the real browser in the ways the core depends on:
 * per-tab renderers, tabs that survive another tab's crash, and actions that can be
 * made to fail so recovery-failure paths are exercised instead of assumed.
 */
export class FakeAdapter implements BrowserAdapter {
  private readonly tabs = new Map<TabId, TabInfo>();
  private readonly listeners = new Set<(event: AdapterEvent) => void>();
  private readonly log: AdapterEvent[] = [];
  readonly actions: RecordedAction[] = [];
  /** When set, rebuild/reload return false, which must be recorded as a failed recovery. */
  failActions = false;
  private metricsValue: MetricsSnapshot;
  private nextPid = 1000;

  constructor(tabs: Array<Partial<TabInfo> & { id: TabId }> = []) {
    const now = Date.now();
    for (const t of tabs) {
      this.tabs.set(t.id, {
        id: t.id,
        url: t.url ?? 'https://example.test/',
        title: t.title ?? t.id,
        active: t.active ?? false,
        alive: t.alive ?? true,
        unresponsive: t.unresponsive ?? false,
        processId: t.processId ?? this.nextPid++,
        audible: t.audible ?? false,
        downloading: t.downloading ?? false,
        inCall: t.inCall ?? false,
        lastActiveAt: t.lastActiveAt ?? now,
      });
    }
    this.metricsValue = {
      at: now,
      cpuPct: 10,
      memUsedMB: 4096,
      memTotalMB: 16384,
      gpuMemMB: null,
      rendererCount: this.tabs.size,
      gpuProcessAlive: true,
      thermal: 'nominal',
      processes: [],
    };
  }

  engine(): EngineInfo {
    return { engine: 'electron', engineVersion: 'fake', chromiumVersion: 'fake' };
  }

  async listTabs(): Promise<readonly TabInfo[]> {
    return Array.from(this.tabs.values()).map((t) => ({ ...t }));
  }

  async rebuildTab(tabId: TabId, url: string): Promise<boolean> {
    this.actions.push({ kind: 'rebuild', tabId, url });
    if (this.failActions) return false;
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    tab.alive = true;
    tab.unresponsive = false;
    if (url) tab.url = url;
    tab.processId = this.nextPid++;
    return true;
  }

  async reloadTab(tabId: TabId): Promise<boolean> {
    this.actions.push({ kind: 'reload', tabId });
    if (this.failActions) return false;
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    tab.unresponsive = false;
    return true;
  }

  async setTabThrottled(tabId: TabId, throttled: boolean): Promise<boolean> {
    this.actions.push({ kind: 'throttle', tabId, throttled });
    return !this.failActions;
  }

  async metrics(): Promise<MetricsSnapshot> {
    return { ...this.metricsValue, rendererCount: this.countAlive() };
  }

  onEvent(listener: (event: AdapterEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ----- test controls -----

  setMetrics(partial: Partial<MetricsSnapshot>): void {
    this.metricsValue = { ...this.metricsValue, ...partial, at: Date.now() };
  }

  addTab(tab: Partial<TabInfo> & { id: TabId }): TabInfo {
    const now = Date.now();
    const full: TabInfo = {
      id: tab.id,
      url: tab.url ?? 'https://example.test/',
      title: tab.title ?? tab.id,
      active: tab.active ?? false,
      alive: tab.alive ?? true,
      unresponsive: tab.unresponsive ?? false,
      processId: tab.processId ?? this.nextPid++,
      audible: tab.audible ?? false,
      downloading: tab.downloading ?? false,
      inCall: tab.inCall ?? false,
      lastActiveAt: tab.lastActiveAt ?? now,
    };
    this.tabs.set(full.id, full);
    return { ...full };
  }

  getTab(tabId: TabId): TabInfo | undefined {
    const t = this.tabs.get(tabId);
    return t ? { ...t } : undefined;
  }

  /** Kills one renderer only. Other tabs keep their process and their state. */
  crashTab(tabId: TabId, reason = 'crashed'): void {
    const tab = this.tabs.get(tabId);
    if (tab) tab.alive = false;
    this.emit({
      type: 'tab-crashed',
      at: Date.now(),
      tabId,
      url: tab?.url ?? '',
      reason,
      exitCode: 133,
    });
  }

  hangTab(tabId: TabId): void {
    const tab = this.tabs.get(tabId);
    if (tab) tab.unresponsive = true;
    this.emit({ type: 'tab-unresponsive', at: Date.now(), tabId, url: tab?.url ?? '' });
  }

  respondTab(tabId: TabId): void {
    const tab = this.tabs.get(tabId);
    if (tab) tab.unresponsive = false;
    this.emit({ type: 'tab-responsive', at: Date.now(), tabId });
  }

  destroyTab(tabId: TabId): void {
    this.tabs.delete(tabId);
    this.emit({ type: 'tab-destroyed', at: Date.now(), tabId });
  }

  /** Switch which tab is visible, exactly like a user click would. */
  focusTab(tabId: TabId): void {
    for (const tab of this.tabs.values()) tab.active = tab.id === tabId;
    this.emit({
      type: 'tabs-changed',
      at: Date.now(),
      tabs: Array.from(this.tabs.values()).map((t) => ({ ...t })),
    });
  }

  crashGpu(reason = 'crashed'): void {
    this.metricsValue = { ...this.metricsValue, gpuProcessAlive: false };
    this.emit({ type: 'gpu-crashed', at: Date.now(), reason });
  }

  failNavigation(tabId: TabId, url: string, code = -105, description = 'ERR_NAME_NOT_RESOLVED'): void {
    this.emit({ type: 'navigation-failed', at: Date.now(), tabId, url, code, description });
  }

  emit(event: AdapterEvent): void {
    this.log.push(event);
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // A broken observer is not allowed to break the fake either.
      }
    }
  }

  emitted(): readonly AdapterEvent[] {
    return this.log;
  }

  private countAlive(): number {
    let n = 0;
    for (const t of this.tabs.values()) if (t.alive) n += 1;
    return n;
  }
}

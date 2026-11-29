/**
 * The one surface the Resilience Core knows about. Electron implements it today; a CEF or
 * Chromium-shell adapter implements the same file later. Nothing in `src/modules/**` may
 * import an engine API.
 */
export type TabId = string;

export interface EngineInfo {
  engine: 'electron' | 'cef' | 'chromium';
  engineVersion: string;
  chromiumVersion: string;
}

export interface TabInfo {
  id: TabId;
  url: string;
  title: string;
  active: boolean;
  /** False once the renderer for this tab is gone, until the adapter rebuilds it. */
  alive: boolean;
  unresponsive: boolean;
  processId?: number;
  /** Playback, downloads and calls make a tab ineligible for throttling/suspension. */
  audible?: boolean;
  downloading?: boolean;
  inCall?: boolean;
  lastActiveAt?: number;
}

export interface ProcessMetric {
  pid: number;
  type: string;
  cpuPct: number;
  memMB: number;
}

export interface MetricsSnapshot {
  at: number;
  cpuPct: number;
  memUsedMB: number;
  memTotalMB: number;
  /** Dedicated VRAM is not exposed by Chromium; null means "not measurable", never 0. */
  gpuMemMB: number | null;
  rendererCount: number;
  gpuProcessAlive: boolean;
  thermal: string;
  processes: readonly ProcessMetric[];
}

export type AdapterEvent =
  | { type: 'tab-crashed'; at: number; tabId: TabId; url: string; reason: string; exitCode: number }
  | { type: 'tab-unresponsive'; at: number; tabId: TabId; url: string }
  | { type: 'tab-responsive'; at: number; tabId: TabId }
  | { type: 'tab-destroyed'; at: number; tabId: TabId }
  | {
      type: 'navigation-failed';
      at: number;
      tabId: TabId;
      url: string;
      code: number;
      description: string;
    }
  | { type: 'gpu-crashed'; at: number; reason: string }
  | { type: 'child-process-gone'; at: number; processType: string; reason: string; exitCode: number }
  | { type: 'tabs-changed'; at: number; tabs: readonly TabInfo[] };

export type AdapterEventType = AdapterEvent['type'];

export interface BrowserAdapter {
  engine(): EngineInfo;
  listTabs(): Promise<readonly TabInfo[]>;
  /** Recreate the tab's renderer. Returns true only if the tab is usable afterwards. */
  rebuildTab(tabId: TabId, url: string): Promise<boolean>;
  reloadTab(tabId: TabId, opts?: { bypassCache?: boolean }): Promise<boolean>;
  /** Background throttling is a Chromium capability; adapters that cannot do it return false. */
  setTabThrottled(tabId: TabId, throttled: boolean): Promise<boolean>;
  metrics(): Promise<MetricsSnapshot>;
  onEvent(listener: (event: AdapterEvent) => void): () => void;
}

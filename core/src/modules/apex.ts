import type { BrowserAdapter, TabInfo } from '../adapters/browser-adapter';
import type { CoreConfig } from '../kernel/policy';

export interface TabDecision {
  tabId: string;
  throttled: boolean;
  reason: string;
}

/**
 * APEX v1 does exactly one thing, for real: it decides which background tabs should be
 * throttled and applies it through the adapter (`webContents.setBackgroundThrottling` in the
 * Electron adapter). Nothing here suspends, discards or closes a tab — those need a browser
 * action that does not exist in this build yet, and pretending otherwise would be fake.
 *
 * Protected workloads are never throttled: audible playback, active downloads, real-time
 * calls, the visible tab, and configured collaboration hosts.
 */
export class Apex {
  private readonly lastApplied = new Map<string, boolean>();
  private decisions: TabDecision[] = [];

  constructor(
    private readonly deps: { adapter: BrowserAdapter; config: CoreConfig },
  ) {}

  async apply(tabs: readonly TabInfo[], pressure = false): Promise<TabDecision[]> {
    if (!this.deps.config.apex.enabled) {
      this.decisions = [];
      return this.decisions;
    }
    // `pressure` comes from Sentinel's measured warnings, never from a guess.
    const throttleWanted =
      this.deps.config.apex.throttleBackgroundTabs &&
      (!this.deps.config.apex.pressureOnly || pressure);
    const out: TabDecision[] = [];
    for (const tab of tabs) {
      const protectedReason = this.protectedReason(tab);
      const shouldThrottle = protectedReason === null && throttleWanted;
      const reason =
        protectedReason ??
        (shouldThrottle ? 'background-tab-under-pressure' : 'unthrottled');

      // Only talk to the engine on a real transition, and treat "never applied" as
      // unthrottled: a healthy browser must not receive a single throttle call.
      if ((this.lastApplied.get(tab.id) ?? false) !== shouldThrottle) {
        try {
          const ok = await this.deps.adapter.setTabThrottled(tab.id, shouldThrottle);
          if (ok) this.lastApplied.set(tab.id, shouldThrottle);
        } catch {
          // An adapter that cannot throttle (future shell before the hook exists) is fine.
        }
      }
      out.push({ tabId: tab.id, throttled: shouldThrottle, reason });
    }
    this.decisions = out;
    return out;
  }

  protectedReason(tab: TabInfo): string | null {
    if (tab.active) return 'visible-tab';
    if (tab.audible) return 'playing-audio';
    if (tab.downloading) return 'downloading';
    if (tab.inCall) return 'real-time-call';
    if (tab.unresponsive) return 'unresponsive';
    if (!tab.alive) return 'renderer-gone';
    const lower = tab.url.toLowerCase();
    if (this.deps.config.apex.protectedUrlPatterns.some((p) => lower.includes(p))) {
      return 'protected-site';
    }
    return null;
  }

  current(): readonly TabDecision[] {
    return this.decisions;
  }

  forget(tabId: string): void {
    this.lastApplied.delete(tabId);
  }
}

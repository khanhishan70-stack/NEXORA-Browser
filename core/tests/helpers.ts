import { FakeAdapter } from '../src/adapters/fake-adapter';
import { FakeClock } from '../src/kernel/clock';
import { createResilienceCore, ResilienceCore, type CreateCoreOptions } from '../src/index';
import type { TabInfo } from '../src/adapters/browser-adapter';

export interface Harness {
  core: ResilienceCore;
  adapter: FakeAdapter;
  clock: FakeClock;
}

export function makeHarness(
  tabs: Array<Partial<TabInfo> & { id: string }> = [
    { id: 'a', url: 'https://alpha.test/', active: true },
  ],
  options: Partial<CreateCoreOptions> = {},
): Harness {
  const clock = new FakeClock();
  const adapter = new FakeAdapter(tabs);
  const core = createResilienceCore({
    adapter,
    dbPath: ':memory:',
    clock,
    logSink: () => undefined,
    autoRecover: true,
    // Tests never wait for backoff and never want a cooldown to hide a retry.
    config: { recovery: { backoffMs: [0, 0, 0], cooldownMs: 0 } },
    setIntervalFn: () => 0,
    clearIntervalFn: () => undefined,
    ...options,
  });
  return { core, adapter, clock };
}

/** Let every pending microtask/timer scheduled by the core run before asserting. */
export function flush(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

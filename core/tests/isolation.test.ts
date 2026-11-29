import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers';
import { FakeAdapter } from '../src/adapters/fake-adapter';
import { FakeClock } from '../src/kernel/clock';
import { createResilienceCore } from '../src/index';
import { flush } from './helpers';

test('a crash in tab A leaves tab B alive with the same renderer and URL', async () => {
  const { core, adapter, clock } = makeHarness([
    { id: 'a', url: 'https://alpha.test/', active: true, processId: 11 },
    { id: 'b', url: 'https://beta.test/deep/page', processId: 22 },
  ]);
  adapter.addTab({ id: 'b', url: 'https://beta.test/deep/page', processId: 22 });
  const before = adapter.getTab('b');
  assert.ok(before);

  await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 133,
  });

  const after = adapter.getTab('b');
  assert.ok(after);
  assert.equal(after.alive, true);
  assert.equal(after.processId, before.processId, 'renderer for B must not be replaced');
  assert.equal(after.url, before.url);
  assert.equal(adapter.actions.filter((x) => x.tabId === 'b').length, 0);

  const snapshot = await core.snapshot();
  assert.equal(snapshot.renderers.alive, 2);
  assert.equal(snapshot.renderers.crashed, 0);
});

test('adapter events flow through start() without timers', async () => {
  const clock = new FakeClock();
  const adapter = new FakeAdapter([
    { id: 'a', url: 'https://alpha.test/', active: true },
    { id: 'b', url: 'https://beta.test/' },
  ]);
  const core = createResilienceCore({
    adapter,
    dbPath: ':memory:',
    clock,
    logSink: () => undefined,
    config: { recovery: { backoffMs: [0, 0, 0], cooldownMs: 0 }, tickMs: 0 },
    setIntervalFn: () => 0,
    clearIntervalFn: () => undefined,
  });
  await core.start();
  adapter.crashTab('a');
  await flush(25);
  assert.equal(adapter.getTab('a')?.alive, true, 'crashed tab comes back');
  assert.equal(adapter.getTab('b')?.alive, true, 'unrelated tab never went away');
  assert.equal(core.incidents(10).length, 1);
  core.stop();
});

test('an unresponsive tab does not stop the core from serving others', async () => {
  const { core, adapter, clock } = makeHarness([
    { id: 'a', url: 'https://alpha.test/', active: true },
    { id: 'b', url: 'https://beta.test/' },
  ]);
  adapter.hangTab('a');
  await core.handleEvent({ type: 'tab-unresponsive', at: clock.now(), tabId: 'a', url: 'https://alpha.test/' });
  assert.equal(adapter.getTab('a')?.unresponsive, false, 'reload cleared the hang');
  assert.equal(adapter.getTab('b')?.alive, true);
  const snapshot = await core.snapshot();
  assert.equal(snapshot.renderers.total, 2);
});

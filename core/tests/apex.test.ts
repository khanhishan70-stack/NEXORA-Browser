import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers';

test('background tabs are throttled, protected workloads are not', async () => {
  const { core, adapter } = makeHarness(
    [
      { id: 'a', url: 'https://a.test/', active: true },
      { id: 'b', url: 'https://b.test/music', audible: true },
      { id: 'c', url: 'https://c.test/' },
      { id: 'd', url: 'https://d.test/file.zip', downloading: true },
      { id: 'e', url: 'https://meet.google.com/abc-defg-hij' },
      { id: 'f', url: 'https://f.test/', inCall: true },
    ],
    { config: { apex: { pressureOnly: false } } },
  );
  await core.tick();
  const decisions = Object.fromEntries(core.apex.current().map((d) => [d.tabId, d.throttled]));
  assert.equal(decisions['a'], false, 'visible tab keeps full speed');
  assert.equal(decisions['b'], false, 'audio playback is protected');
  assert.equal(decisions['c'], true, 'plain background tab is throttled');
  assert.equal(decisions['d'], false, 'active download is protected');
  assert.equal(decisions['e'], false, 'configured collaboration host is protected');
  assert.equal(decisions['f'], false, 'real-time call is protected');
  const applied = adapter.actions.filter((x) => x.kind === 'throttle');
  assert.deepEqual(
    applied.map((x) => x.tabId),
    ['c'],
    'only the unprotected background tab is touched in the engine',
  );
});

test('the same decision is not re-sent every tick', async () => {
  const { core, adapter } = makeHarness(
    [
      { id: 'a', url: 'https://a.test/', active: true },
      { id: 'b', url: 'https://b.test/' },
    ],
    { config: { apex: { pressureOnly: false } } },
  );
  await core.tick();
  const first = adapter.actions.filter((x) => x.kind === 'throttle').length;
  assert.equal(first, 1, 'one transition, for the background tab');
  await core.tick();
  await core.tick();
  assert.equal(adapter.actions.filter((x) => x.kind === 'throttle').length, first);
});

test('disabling the policy stops all engine calls', async () => {
  const { core, adapter } = makeHarness(
    [{ id: 'a', url: 'https://a.test/', active: true }, { id: 'b', url: 'https://b.test/' }],
    { config: { apex: { enabled: false } } },
  );
  await core.tick();
  assert.equal(adapter.actions.filter((x) => x.kind === 'throttle').length, 0);
});

test('a tab that becomes visible again is un-throttled', async () => {
  const { core, adapter } = makeHarness(
    [
      { id: 'a', url: 'https://a.test/', active: true },
      { id: 'b', url: 'https://b.test/' },
    ],
    { config: { apex: { pressureOnly: false } } },
  );
  await core.tick();
  assert.ok(adapter.actions.some((x) => x.tabId === 'b' && x.throttled === true));
  adapter.focusTab('b');
  await core.tick();
  assert.ok(adapter.actions.some((x) => x.tabId === 'b' && x.throttled === false));
  assert.equal(adapter.actions.filter((x) => x.tabId === 'b' && x.throttled === false).length, 1);
});

test('by default nothing is throttled while the browser is healthy', async () => {
  const { core, adapter } = makeHarness([
    { id: 'a', url: 'https://a.test/', active: true },
    { id: 'b', url: 'https://b.test/' },
  ]);
  await core.tick();
  assert.equal(adapter.actions.filter((x) => x.kind === 'throttle').length, 0);
});

test('sustained memory pressure throttles background tabs, and releases them after', async () => {
  const { core, adapter, clock } = makeHarness([
    { id: 'a', url: 'https://a.test/', active: true },
    { id: 'b', url: 'https://b.test/' },
  ]);
  adapter.setMetrics({ memUsedMB: 960, memTotalMB: 1000 });
  for (let i = 0; i < 3; i += 1) {
    await core.tick();
    clock.advance(1000);
  }
  assert.ok(
    adapter.actions.some((x) => x.tabId === 'b' && x.throttled === true),
    'background tab throttled under pressure',
  );
  assert.equal(
    adapter.actions.filter((x) => x.tabId === 'a' && x.throttled === true).length,
    0,
    'visible tab never throttled',
  );
  adapter.setMetrics({ memUsedMB: 200, memTotalMB: 1000 });
  for (let i = 0; i < 3; i += 1) {
    await core.tick();
    clock.advance(1000);
  }
  assert.ok(
    adapter.actions.some((x) => x.tabId === 'b' && x.throttled === false),
    'throttling is released when pressure clears',
  );
});

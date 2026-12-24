import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers';

test('a crashed tab is rebuilt and the outcome is recorded', async () => {
  const { core, adapter, clock } = makeHarness([{ id: 'a', url: 'https://alpha.test/', active: true }]);
  const outcome = await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 133,
  });
  assert.ok(outcome);
  assert.equal(outcome.decision.action, 'rebuild');
  assert.equal(outcome.executed, true);
  assert.equal(outcome.ok, true);
  assert.equal(adapter.actions.filter((x) => x.kind === 'rebuild').length, 1);
  assert.equal(core.recovery.stats().attempts, 1);
  assert.equal(core.recovery.stats().succeeded, 1);
});

test('a checkout page is never auto-reloaded', async () => {
  const { core, adapter, clock } = makeHarness([
    { id: 'a', url: 'https://shop.test/checkout', active: true },
  ]);
  const outcome = await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://shop.test/checkout',
    reason: 'crashed',
    exitCode: 133,
  });
  assert.ok(outcome);
  assert.equal(outcome.decision.action, 'none');
  assert.equal(outcome.decision.reason, 'sensitive-url');
  assert.equal(outcome.executed, false);
  assert.equal(adapter.actions.length, 0);
  assert.equal(core.recovery.blockedCount(), 1);
});

test('the retry limit stops a crash loop and stays recorded', async () => {
  const { core, adapter, clock } = makeHarness([{ id: 'a', url: 'https://alpha.test/', active: true }]);
  const results = [];
  for (let i = 0; i < 4; i += 1) {
    results.push(
      await core.handleEvent({
        type: 'tab-crashed',
        at: clock.now(),
        tabId: 'a',
        url: 'https://alpha.test/',
        reason: 'crashed',
        exitCode: 133,
      }),
    );
    clock.advance(4000);
  }
  const rebuilds = adapter.actions.filter((x) => x.kind === 'rebuild');
  assert.equal(rebuilds.length, 3, 'three attempts are allowed');
  assert.equal(results[3]?.decision.reason, 'attempt-limit');
  assert.equal(results[3]?.executed, false);
  assert.equal(core.recovery.attemptsFor('a'), 3);
});

test('a recovery the engine refuses is recorded as failed, not as success', async () => {
  const { core, adapter, clock } = makeHarness([{ id: 'a', url: 'https://alpha.test/', active: true }]);
  adapter.failActions = true;
  const outcome = await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 133,
  });
  assert.ok(outcome);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.detail, 'the engine refused the action');
  assert.equal(core.recovery.stats().failed, 1);
  assert.equal(core.recovery.stats().succeeded, 0);
});

test('an unresponsive tab is reloaded rather than rebuilt', async () => {
  const { core, adapter, clock } = makeHarness([{ id: 'a', url: 'https://alpha.test/', active: true }]);
  const outcome = await core.handleEvent({
    type: 'tab-unresponsive',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
  });
  assert.ok(outcome);
  assert.equal(outcome.decision.action, 'reload');
  assert.equal(outcome.ok, true);
  assert.equal(adapter.actions.filter((x) => x.kind === 'reload').length, 1);
});

test('a gpu process failure is not "recovered" by reloading a page', async () => {
  const { core, adapter, clock } = makeHarness();
  const outcome = await core.handleEvent({ type: 'gpu-crashed', at: clock.now(), reason: 'crashed' });
  assert.ok(outcome);
  assert.equal(outcome.decision.action, 'none');
  assert.equal(outcome.decision.reason, 'gpu-process-is-managed-by-chromium');
  assert.equal(adapter.actions.length, 0);
});

test('the cooldown blocks a second attempt on the same tab', async () => {
  const { core, adapter, clock } = makeHarness(
    [{ id: 'a', url: 'https://alpha.test/', active: true }],
    { config: { recovery: { backoffMs: [0, 0, 0], cooldownMs: 60_000 } } },
  );
  const first = await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 1,
  });
  clock.advance(5000);
  const second = await core.handleEvent({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 1,
  });
  assert.equal(first?.ok, true);
  assert.equal(second?.decision.reason, 'cooldown');
  assert.equal(adapter.actions.filter((x) => x.kind === 'rebuild').length, 1);
});

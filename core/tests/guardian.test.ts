import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers';

test('renderer crash becomes an error incident with a tab identity', async () => {
  const { core, clock } = makeHarness();
  const incident = core.guardian.handle({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 133,
  });
  assert.ok(incident);
  assert.equal(incident.kind, 'renderer-crash');
  assert.equal(incident.tabId, 'a');
  assert.equal(incident.severity, 'error');
  assert.equal(incident.detail?.['exitCode'], 133);
  assert.equal(core.incidents(10).length, 1);
});

test('the same death reported twice is one incident', async () => {
  const { core, clock } = makeHarness();
  const event = {
    type: 'tab-crashed' as const,
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'crashed',
    exitCode: 133,
  };
  assert.ok(core.guardian.handle(event));
  clock.advance(1000);
  assert.equal(core.guardian.handle({ ...event, at: clock.now() }), null);
  clock.advance(5000);
  assert.ok(core.guardian.handle({ ...event, at: clock.now() }));
  assert.equal(core.incidents(10).length, 2);
});

test('OOM is classified separately from a plain crash', () => {
  const { core, clock } = makeHarness();
  const incident = core.guardian.handle({
    type: 'tab-crashed',
    at: clock.now(),
    tabId: 'a',
    url: 'https://alpha.test/',
    reason: 'oom',
    exitCode: 137,
  });
  assert.equal(incident?.kind, 'renderer-oom');
});

test('gpu failure is critical and has no tab', () => {
  const { core, clock } = makeHarness();
  const incident = core.guardian.handle({
    type: 'gpu-crashed',
    at: clock.now(),
    reason: 'crashed',
  });
  assert.equal(incident?.kind, 'gpu-process-crash');
  assert.equal(incident?.severity, 'critical');
  assert.equal(incident?.tabId, null);
});

test('non-failure events are not incidents', () => {
  const { core, clock } = makeHarness();
  assert.equal(core.guardian.handle({ type: 'tab-responsive', at: clock.now(), tabId: 'a' }), null);
  assert.equal(core.guardian.handle({ type: 'tabs-changed', at: clock.now(), tabs: [] }), null);
  assert.equal(core.incidents(10).length, 0);
});

test('stats count incidents by kind', () => {
  const { core, clock } = makeHarness();
  core.guardian.handle({ type: 'tab-crashed', at: clock.now(), tabId: 'a', url: 'https://a.test/', reason: 'crashed', exitCode: 1 });
  clock.advance(10_000);
  core.guardian.handle({ type: 'tab-unresponsive', at: clock.now(), tabId: 'b', url: 'https://b.test/' });
  const stats = core.guardian.stats();
  assert.equal(stats.total, 2);
  assert.equal(stats.byKind['renderer-crash'], 1);
  assert.equal(stats.byKind['tab-unresponsive'], 1);
  assert.equal(stats.lastAt, clock.now());
});

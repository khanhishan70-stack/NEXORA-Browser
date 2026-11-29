import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHarness } from './helpers';
import type { MetricsSnapshot } from '../src/adapters/browser-adapter';

function metrics(clock: { now(): number }, memUsedMB: number, cpuPct = 10): MetricsSnapshot {
  return {
    at: clock.now(),
    cpuPct,
    memUsedMB,
    memTotalMB: 1000,
    gpuMemMB: null,
    rendererCount: 1,
    gpuProcessAlive: true,
    thermal: 'nominal',
    processes: [],
  };
}

test('a single memory spike is ignored, not reported', () => {
  const { core, clock } = makeHarness();
  const raised = core.sentinel.onSample(metrics(clock, 960));
  assert.equal(raised.length, 0);
  assert.equal(core.sentinel.warnings().length, 0);
  // The spike is only recognised as a spike once the next sample is normal again.
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 400));
  assert.equal(core.sentinel.warnings().length, 0);
  assert.equal(core.sentinel.spikes(), 1);
});

test('sustained memory pressure raises one critical warning', () => {
  const { core, clock } = makeHarness();
  core.sentinel.onSample(metrics(clock, 960));
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 950));
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 970));
  const warnings = core.sentinel.warnings();
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.kind, 'memory-pressure');
  assert.equal(warnings[0]?.severity, 'critical');
});

test('a warning clears only after the configured quiet ticks', () => {
  const { core, clock } = makeHarness();
  for (let i = 0; i < 3; i += 1) {
    core.sentinel.onSample(metrics(clock, 950));
    clock.advance(1000);
  }
  assert.equal(core.sentinel.warnings().length, 1);
  core.sentinel.onSample(metrics(clock, 400));
  assert.equal(core.sentinel.warnings().length, 1, 'one quiet tick is not enough');
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 400));
  assert.equal(core.sentinel.warnings().length, 0);
});

test('cpu saturation needs consecutive samples too', () => {
  const { core, clock } = makeHarness();
  core.sentinel.onSample(metrics(clock, 400, 99));
  assert.equal(core.sentinel.warnings().length, 0);
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 400, 99));
  clock.advance(1000);
  core.sentinel.onSample(metrics(clock, 400, 99));
  const w = core.sentinel.warnings();
  assert.equal(w.length, 1);
  assert.equal(w[0]?.kind, 'cpu-pressure');
});

test('repeated unresponsiveness in one tab raises a warning', async () => {
  const { core, clock } = makeHarness([
    { id: 'a', url: 'https://alpha.test/', active: true },
    { id: 'b', url: 'https://beta.test/' },
  ]);
  await core.handleEvent({ type: 'tab-unresponsive', at: clock.now(), tabId: 'a', url: 'https://alpha.test/' });
  clock.advance(5000);
  await core.handleEvent({ type: 'tab-unresponsive', at: clock.now(), tabId: 'a', url: 'https://alpha.test/' });
  const w = core.sentinel.warnings().filter((x) => x.kind === 'repeated-unresponsiveness');
  assert.equal(w.length, 1);
  assert.equal(w[0]?.evidence['tabId'], 'a');
});

test('repeated navigation failures to the same origin raise one warning', async () => {
  const { core, clock } = makeHarness();
  for (let i = 0; i < 3; i += 1) {
    await core.handleEvent({
      type: 'navigation-failed',
      at: clock.now(),
      tabId: 'a',
      url: 'https://down.test/page',
      code: -105,
      description: 'ERR_NAME_NOT_RESOLVED',
    });
    clock.advance(2000);
  }
  const w = core.sentinel.warnings().filter((x) => x.kind === 'navigation-failures');
  assert.equal(w.length, 1);
  assert.equal(w[0]?.evidence['origin'], 'https://down.test');
});

test('a gpu crash is surfaced immediately', async () => {
  const { core, clock } = makeHarness();
  await core.handleEvent({ type: 'gpu-crashed', at: clock.now(), reason: 'crashed' });
  const w = core.sentinel.warnings().filter((x) => x.kind === 'gpu-unstable');
  assert.equal(w.length, 1);
  assert.equal(w[0]?.severity, 'error');
});

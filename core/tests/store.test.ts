import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SqliteStore } from '../src/store/sqlite-store';

const sample = (at: number) => ({
  at,
  cpuPct: 12,
  memUsedMB: 2048,
  memTotalMB: 8192,
  gpuMemMB: null,
  rendererCount: 2,
  thermal: 'nominal',
});

test('incidents survive a reopen of the database file', () => {
  const file = path.join(os.tmpdir(), `nexora-core-test-${process.pid}-${Date.now()}.db`);
  try {
    const first = new SqliteStore({ path: file });
    first.insertIncident({
      at: 1000,
      kind: 'renderer-crash',
      tabId: 'a',
      url: 'https://alpha.test/',
      reason: 'crashed',
      severity: 'error',
      detail: { exitCode: 133 },
    });
    first.close();

    const second = new SqliteStore({ path: file });
    const rows = second.incidents(10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.kind, 'renderer-crash');
    assert.equal(rows[0]?.detail?.['exitCode'], 133);
    second.close();
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      const p = file + suffix;
      if (existsSync(p)) rmSync(p);
    }
  }
});

test('old samples are pruned, recent ones are kept', () => {
  const store = new SqliteStore({ path: ':memory:', sampleRetentionMs: 60_000 });
  store.insertSample(sample(0));
  store.insertSample(sample(120_000));
  store.prune(120_000);
  const rows = store.samples(0);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.at, 120_000);
  store.close();
});

test('incident count is capped', () => {
  const store = new SqliteStore({ path: ':memory:', maxIncidents: 3 });
  for (let i = 0; i < 6; i += 1) {
    store.insertIncident({
      at: i,
      kind: 'renderer-crash',
      tabId: 'a',
      url: 'https://a.test/',
      reason: 'crashed',
      severity: 'error',
      detail: null,
    });
  }
  store.prune(1000);
  assert.equal(store.incidents(10).length, 3);
  assert.equal(store.incidents(10)[0]?.at, 5, 'newest kept');
  store.close();
});

test('recovery statistics separate attempts, successes and failures', () => {
  const store = new SqliteStore({ path: ':memory:' });
  const base = {
    incidentId: 1,
    tabId: 'a',
    url: 'https://a.test/',
    action: 'rebuild' as const,
    attempt: 1,
    reason: 'attempt-1',
  };
  store.insertRecovery({ ...base, at: 1, ok: true });
  store.insertRecovery({ ...base, at: 2, attempt: 2, ok: true });
  store.insertRecovery({ ...base, at: 3, attempt: 3, ok: false });
  assert.deepEqual(store.recoveryStats(0), { attempts: 3, succeeded: 2, failed: 1 });
  assert.deepEqual(store.recoveryStats(2), { attempts: 2, succeeded: 1, failed: 1 });
  assert.equal(store.recentRecoveries(2).length, 2);
  store.close();
});

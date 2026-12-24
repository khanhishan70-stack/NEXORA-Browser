import { DatabaseSync } from 'node:sqlite';
import type {
  IncidentRecord,
  RecoveryRecord,
  RecoveryStats,
  SampleRecord,
} from './records';

export interface StoreOptions {
  /** ':memory:' in tests; a real file in the browser profile. */
  path: string;
  /** Sample rows older than this are pruned. Default 24h. */
  sampleRetentionMs?: number;
  /** Incident rows are capped so diagnostics can never grow without bound. */
  maxIncidents?: number;
  maxRecoveries?: number;
}

const SCHEMA_VERSION = 1;

/**
 * The only writer of resilience data. Opened by the browser process, never by a renderer,
 * so writes are serialised by construction. WAL keeps the diagnostics cheap next to
 * Chromium's own profile files.
 */
export class SqliteStore {
  private readonly db: DatabaseSync;
  private readonly sampleRetentionMs: number;
  private readonly maxIncidents: number;
  private readonly maxRecoveries: number;

  constructor(options: StoreOptions) {
    this.sampleRetentionMs = options.sampleRetentionMs ?? 24 * 60 * 60 * 1000;
    this.maxIncidents = options.maxIncidents ?? 500;
    this.maxRecoveries = options.maxRecoveries ?? 1000;
    this.db = new DatabaseSync(options.path);
    if (options.path !== ':memory:') {
      try {
        this.db.exec('PRAGMA journal_mode = WAL');
      } catch {
        // WAL is an optimisation, not a requirement; keep going on read-only media.
      }
    }
    this.db.exec('PRAGMA foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)');
    const row = this.db.prepare('SELECT MAX(version) AS v FROM schema_version').get() as { v: number | null } | undefined;
    const current = row?.v ?? 0;
    if (current >= SCHEMA_VERSION) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS incidents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        tab_id TEXT,
        url TEXT,
        reason TEXT NOT NULL,
        severity TEXT NOT NULL,
        detail TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_at ON incidents(at DESC);
      CREATE TABLE IF NOT EXISTS recoveries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        incident_id INTEGER,
        tab_id TEXT NOT NULL,
        url TEXT NOT NULL,
        action TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        reason TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_recoveries_at ON recoveries(at DESC);
      CREATE TABLE IF NOT EXISTS samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        cpu_pct REAL NOT NULL,
        mem_used_mb INTEGER NOT NULL,
        mem_total_mb INTEGER NOT NULL,
        gpu_mem_mb INTEGER,
        renderer_count INTEGER NOT NULL,
        thermal TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_samples_at ON samples(at DESC);
    `);
    this.db.prepare('INSERT INTO schema_version (version, applied_at) VALUES (?, ?)').run(
      SCHEMA_VERSION,
      Date.now(),
    );
  }

  insertIncident(incident: IncidentRecord): number {
    const info = this.db
      .prepare(
        'INSERT INTO incidents (at, kind, tab_id, url, reason, severity, detail) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        incident.at,
        incident.kind,
        incident.tabId,
        incident.url,
        incident.reason,
        incident.severity,
        incident.detail ? JSON.stringify(incident.detail) : null,
      );
    return Number(info.lastInsertRowid);
  }

  insertRecovery(record: RecoveryRecord): void {
    this.db
      .prepare(
        'INSERT INTO recoveries (at, incident_id, tab_id, url, action, attempt, ok, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        record.at,
        record.incidentId,
        record.tabId,
        record.url,
        record.action,
        record.attempt,
        record.ok ? 1 : 0,
        record.reason,
      );
  }

  insertSample(sample: SampleRecord): void {
    this.db
      .prepare(
        'INSERT INTO samples (at, cpu_pct, mem_used_mb, mem_total_mb, gpu_mem_mb, renderer_count, thermal) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        sample.at,
        sample.cpuPct,
        sample.memUsedMB,
        sample.memTotalMB,
        sample.gpuMemMB,
        sample.rendererCount,
        sample.thermal,
      );
  }

  incidents(limit = 50): IncidentRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM incidents ORDER BY at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: Number(r['id']),
      at: Number(r['at']),
      kind: String(r['kind']),
      tabId: r['tab_id'] === null ? null : String(r['tab_id']),
      url: r['url'] === null ? null : String(r['url']),
      reason: String(r['reason']),
      severity: String(r['severity']) as IncidentRecord['severity'],
      detail: r['detail'] ? (JSON.parse(String(r['detail'])) as Record<string, unknown>) : null,
    }));
  }

  recentRecoveries(limit = 50): RecoveryRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM recoveries ORDER BY at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      at: Number(r['at']),
      incidentId: r['incident_id'] === null ? null : Number(r['incident_id']),
      tabId: String(r['tab_id']),
      url: String(r['url']),
      action: String(r['action']) as RecoveryRecord['action'],
      attempt: Number(r['attempt']),
      ok: Number(r['ok']) === 1,
      reason: String(r['reason']),
    }));
  }

  recoveryStats(since = 0): RecoveryStats {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS attempts,
                SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END) AS ok_count,
                SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS fail_count
         FROM recoveries WHERE at >= ?`,
      )
      .get(since) as { attempts: number | null; ok_count: number | null; fail_count: number | null } | undefined;
    return {
      attempts: Number(row?.attempts ?? 0),
      succeeded: Number(row?.ok_count ?? 0),
      failed: Number(row?.fail_count ?? 0),
    };
  }

  samples(since: number): SampleRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM samples WHERE at >= ? ORDER BY at ASC')
      .all(since) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      at: Number(r['at']),
      cpuPct: Number(r['cpu_pct']),
      memUsedMB: Number(r['mem_used_mb']),
      memTotalMB: Number(r['mem_total_mb']),
      gpuMemMB: r['gpu_mem_mb'] === null ? null : Number(r['gpu_mem_mb']),
      rendererCount: Number(r['renderer_count']),
      thermal: String(r['thermal']),
    }));
  }

  /** Bounded retention: no unbounded growth, no manual cleanup required. */
  prune(now: number): void {
    this.db.prepare('DELETE FROM samples WHERE at < ?').run(now - this.sampleRetentionMs);
    this.db
      .prepare(
        'DELETE FROM incidents WHERE id NOT IN (SELECT id FROM incidents ORDER BY at DESC LIMIT ?)',
      )
      .run(this.maxIncidents);
    this.db
      .prepare(
        'DELETE FROM recoveries WHERE id NOT IN (SELECT id FROM recoveries ORDER BY at DESC LIMIT ?)',
      )
      .run(this.maxRecoveries);
  }

  close(): void {
    this.db.close();
  }
}

export type Severity = 'info' | 'warning' | 'error' | 'critical';

export interface IncidentRecord {
  id?: number;
  at: number;
  kind: string;
  tabId: string | null;
  url: string | null;
  reason: string;
  severity: Severity;
  detail: Record<string, unknown> | null;
}

export interface RecoveryRecord {
  at: number;
  incidentId: number | null;
  tabId: string;
  url: string;
  action: 'rebuild' | 'reload' | 'none';
  attempt: number;
  ok: boolean;
  reason: string;
}

export interface SampleRecord {
  at: number;
  cpuPct: number;
  memUsedMB: number;
  memTotalMB: number;
  gpuMemMB: number | null;
  rendererCount: number;
  thermal: string;
}

export interface RecoveryStats {
  attempts: number;
  succeeded: number;
  failed: number;
}

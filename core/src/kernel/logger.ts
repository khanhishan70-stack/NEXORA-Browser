export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  at: number;
  level: LogLevel;
  msg: string;
  data?: Record<string, unknown>;
}

export type LogSink = (entry: LogEntry) => void;

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  /** Everything logged so far, newest last. Bounded ring so diagnostics cannot grow without limit. */
  history(): readonly LogEntry[];
}

export const silentSink: LogSink = () => {
  /* tests opt out of output */
};

/**
 * Structured logger with a bounded in-memory ring. A crash report is only useful if
 * it can carry the last few hundred lines of context, so the ring is part of the API
 * rather than something each module re-implements.
 */
export function createLogger(now: () => number, sink: LogSink, capacity = 300): Logger {
  const ring: LogEntry[] = [];
  const write = (level: LogLevel, msg: string, data?: Record<string, unknown>): void => {
    const entry: LogEntry = { at: now(), level, msg };
    if (data) entry.data = data;
    ring.push(entry);
    if (ring.length > capacity) ring.shift();
    try {
      sink(entry);
    } catch {
      // A broken sink must never take the core down with it.
    }
  };
  return {
    debug: (m, d) => write('debug', m, d),
    info: (m, d) => write('info', m, d),
    warn: (m, d) => write('warn', m, d),
    error: (m, d) => write('error', m, d),
    history: () => ring,
  };
}

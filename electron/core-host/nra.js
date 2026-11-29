/**
 * Electron side of the NEXORA Resilience Core (NRA).
 *
 * This file is the ONLY place that knows both Electron and the core. It translates real
 * browser events into the core's adapter contract and translates core decisions back into
 * browser actions. The core itself (../../core) has no Electron imports — enforced by
 * core/tests/no-electron-imports.test.ts.
 *
 * Recovery policy note: the core runs with autoRecover:false here. Tab rebuilds are still
 * executed by the tested renderer path in ai-browser.html, which owns stable tab identity.
 * The core records every crash, warns early and measures the browser; the recovery engine in
 * the core is complete and tested, and takes over once tab keys are plumbed (see
 * docs/architecture/04-resilience-core.md).
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const CORE_ENTRY = path.join(__dirname, '..', '..', 'core', 'dist', 'src', 'index.js');

function safe(fn, fallback) {
  try {
    const v = fn();
    return v === undefined || v === null ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function createElectronAdapter(ctx) {
  const listeners = new Set();
  let cpuPrev = null;
  let gpuHealthy = true;

  function cpuPercent() {
    try {
      const cpus = os.cpus();
      let idle = 0;
      let total = 0;
      for (const c of cpus) {
        idle += c.times.idle;
        total += c.times.idle + c.times.user + c.times.nice + c.times.sys + c.times.irq;
      }
      const now = { idle, total };
      const prev = cpuPrev;
      cpuPrev = now;
      if (!prev || now.total <= prev.total) return 0;
      const dIdle = now.idle - prev.idle;
      const dTotal = now.total - prev.total;
      if (dTotal <= 0) return 0;
      return Math.max(0, Math.min(100, Math.round(100 * (1 - dIdle / dTotal))));
    } catch (e) {
      return 0;
    }
  }

  return {
    engine() {
      return {
        engine: 'electron',
        engineVersion: safe(() => process.versions.electron, 'unknown'),
        chromiumVersion: safe(() => process.versions.chrome, 'unknown'),
      };
    },

    async listTabs() {
      const out = [];
      let all = [];
      try {
        all = ctx.webContents.getAllWebContents();
      } catch (e) {
        return out;
      }
      for (const wc of all) {
        if (!wc || wc.isDestroyed()) continue;
        if (safe(() => wc.getType(), '') !== 'webview') continue;
        out.push({
          id: String(wc.id),
          url: safe(() => wc.getURL(), ''),
          title: safe(() => wc.getTitle(), ''),
          active: wc.id === ctx.activeWcId(),
          alive: wc.__nraDead !== true,
          unresponsive: wc.__nraUnresponsive === true,
          audible: safe(() => wc.isCurrentlyAudible(), false),
          downloading: false,
          inCall: false,
        });
      }
      return out;
    },

    async rebuildTab(id, url) {
      // The renderer owns webview recreation; it reuses the same tested path as its own
      // recovery. Not used while autoRecover is false.
      ctx.send('nra:recover-tab', { wcId: Number(id), url: url || '' });
      return true;
    },

    async reloadTab(id) {
      const wc = ctx.findWebContents(Number(id));
      if (!wc) return false;
      try {
        wc.reload();
        return true;
      } catch (e) {
        return false;
      }
    },

    async setTabThrottled(id, throttled) {
      const wc = ctx.findWebContents(Number(id));
      if (!wc) return false;
      try {
        wc.setBackgroundThrottling(!throttled);
        return true;
      } catch (e) {
        return false;
      }
    },

    async metrics() {
      const cpuPct = cpuPercent();
      let processes = [];
      let rendererCount = 0;
      let gpuAlive = false;
      try {
        processes = ctx.app.getAppMetrics().map((m) => ({
          pid: m.pid,
          type: m.type,
          cpuPct: Math.round(((m.cpu && m.cpu.percentCPUUsage) || 0) * 10) / 10,
          memMB: Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024),
        }));
        for (const p of processes) {
          if (p.type === 'Renderer' || p.type === 'Tab') rendererCount += 1;
          if (p.type === 'GPU') gpuAlive = true;
        }
      } catch (e) {
        // Metrics are best-effort; a failure must not throw into the core.
      }
      if (gpuAlive) gpuHealthy = true;
      let thermal = 'nominal';
      try {
        thermal = ctx.powerMonitor.getCurrentThermalState() || 'nominal';
      } catch (e) {}
      const totalMB = Math.round(os.totalmem() / 1048576);
      const freeMB = Math.round(os.freemem() / 1048576);
      return {
        at: Date.now(),
        cpuPct,
        memUsedMB: Math.max(0, totalMB - freeMB),
        memTotalMB: totalMB,
        // Chromium exposes no dedicated VRAM figure; null is honest, 0 would be a lie.
        gpuMemMB: null,
        rendererCount,
        gpuProcessAlive: gpuAlive || !gpuHealthy,
        thermal,
        processes,
      };
    },

    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Internal: fan out one observed browser event to the core.
    _emit(event) {
      if (event && event.type === 'gpu-crashed') gpuHealthy = false;
      for (const fn of listeners) {
        try {
          fn(event);
        } catch (e) {}
      }
    },
  };
}

/**
 * Start the core. Returns null (never throws) when the core has not been built, so a missing
 * build degrades to the browser's existing crash handling instead of breaking startup.
 */
function startResilienceCore(options) {
  if (!fs.existsSync(CORE_ENTRY)) {
    console.warn('[NRA] core build not found at ' + CORE_ENTRY + ' — running without it');
    return null;
  }
  const core = require(CORE_ENTRY);

  const findWebContents = (id) => {
    try {
      const all = options.webContents.getAllWebContents();
      for (const wc of all) {
        if (!wc.isDestroyed() && wc.id === id) return wc;
      }
    } catch (e) {}
    return null;
  };

  const ctx = {
    app: options.app,
    webContents: options.webContents,
    powerMonitor: options.powerMonitor,
    activeWcId: options.activeWcId || (() => 0),
    send: options.send || (() => {}),
    findWebContents,
  };
  const adapter = createElectronAdapter(ctx);

  const dataDir = path.join(options.userDataDir, 'neo-data');
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (e) {}

  const instance = core.createResilienceCore({
    adapter,
    dbPath: path.join(dataDir, 'resilience.db'),
    autoRecover: options.autoRecover === true,
    config: options.config || {},
    logSink: (entry) => {
      if (entry.level === 'debug') return;
      try {
        const extra = entry.data ? ' ' + JSON.stringify(entry.data) : '';
        console.log('[NRA] ' + entry.level + ' ' + entry.msg + extra);
      } catch (e) {}
    },
  });

  instance.start().catch((err) => {
    console.warn('[NRA] start failed:', err && err.message);
  });

  return {
    core: instance,
    /** Report one browser event. Fire-and-forget: the browser never waits on diagnostics. */
    report(event) {
      try {
        adapter._emit(event);
      } catch (e) {}
    },
    stop() {
      try {
        instance.stop();
      } catch (e) {}
    },
  };
}

module.exports = { startResilienceCore };

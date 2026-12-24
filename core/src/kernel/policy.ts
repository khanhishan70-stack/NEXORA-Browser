/** Tunable policies. Every threshold here is a decision the browser can explain. */
export interface SentinelThresholds {
  /** Used-RAM percentage that starts a warning, and the level that is treated as critical. */
  memoryUsedPctWarn: number;
  memoryUsedPctCritical: number;
  cpuPctWarn: number;
  cpuPctCritical: number;
  /** Consecutive breaches required before a warning: this is what separates a spike from a problem. */
  sustainedTicks: number;
  /** Consecutive normal readings required before a warning clears (hysteresis). */
  clearTicks: number;
  unresponsivePerTabWarn: number;
  unresponsiveWindowMs: number;
  navFailuresWarn: number;
  navFailureWindowMs: number;
  crashRateWarn: number;
  crashWindowMs: number;
}

export interface RecoveryPolicy {
  maxAttemptsPerTab: number;
  windowMs: number;
  /** After a recovery, the same tab may not be recovered again for this long. */
  cooldownMs: number;
  /** Delay before each attempt; index = attempt number - 1. Backoff prevents a tight reload loop. */
  backoffMs: readonly number[];
  /** Tabs on these origins are never auto-recovered (checkout, banking, one-time links). */
  sensitiveUrlPatterns: readonly string[];
}

export interface ApexPolicy {
  enabled: boolean;
  /**
   * When true (the default) background throttling only engages while Sentinel reports
   * memory/CPU pressure. NEXORA deliberately keeps background tabs warm so tab switches are
   * instant; giving that up permanently to save a few percent CPU would be a regression.
   */
  pressureOnly: boolean;
  /** Background tabs are throttled so hidden pages stop competing with the visible one. */
  throttleBackgroundTabs: boolean;
  /** A tab matching one of these is never throttled, whatever else says. */
  protectedUrlPatterns: readonly string[];
}

export interface CoreConfig {
  tickMs: number;
  sampleEveryMs: number;
  sentinel: SentinelThresholds;
  recovery: RecoveryPolicy;
  apex: ApexPolicy;
}

export const DEFAULT_CONFIG: CoreConfig = {
  tickMs: 1000,
  sampleEveryMs: 1000,
  sentinel: {
    memoryUsedPctWarn: 85,
    memoryUsedPctCritical: 93,
    cpuPctWarn: 85,
    cpuPctCritical: 95,
    sustainedTicks: 3,
    clearTicks: 2,
    unresponsivePerTabWarn: 2,
    unresponsiveWindowMs: 10 * 60 * 1000,
    navFailuresWarn: 3,
    navFailureWindowMs: 2 * 60 * 1000,
    crashRateWarn: 2,
    crashWindowMs: 5 * 60 * 1000,
  },
  recovery: {
    maxAttemptsPerTab: 3,
    windowMs: 10 * 60 * 1000,
    cooldownMs: 30 * 1000,
    backoffMs: [0, 2000, 5000],
    sensitiveUrlPatterns: [
      'checkout',
      'cart',
      'payment',
      'pay.',
      'bank',
      'wallet',
      '/login',
      '/signin',
      '/oauth',
      '/authorize',
      'onetime',
      'one-time',
    ],
  },
  apex: {
    enabled: true,
    pressureOnly: true,
    throttleBackgroundTabs: true,
    protectedUrlPatterns: ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'discord.com/voice'],
  },
};

export interface PartialConfig {
  tickMs?: number;
  sampleEveryMs?: number;
  sentinel?: Partial<SentinelThresholds>;
  recovery?: Partial<RecoveryPolicy>;
  apex?: Partial<ApexPolicy>;
}

function pickNumbers<T extends object>(base: T, override: Partial<T> | undefined): T {
  if (!override) return base;
  const out: T = { ...base };
  for (const key of Object.keys(override) as Array<keyof T>) {
    const value = override[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Merge user/overlay config over defaults without dropping fields the override omits. */
export function mergeConfig(partial?: PartialConfig): CoreConfig {
  const base = DEFAULT_CONFIG;
  if (!partial) return base;
  return {
    tickMs: partial.tickMs ?? base.tickMs,
    sampleEveryMs: partial.sampleEveryMs ?? base.sampleEveryMs,
    sentinel: pickNumbers(base.sentinel, partial.sentinel),
    recovery: pickNumbers(base.recovery, partial.recovery),
    apex: pickNumbers(base.apex, partial.apex),
  };
}

/** Sensitive pages are never auto-reloaded: a reload can repeat a payment or a login step. */
export function isSensitiveUrl(url: string, policy: RecoveryPolicy): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return policy.sensitiveUrlPatterns.some((p) => p.length > 0 && lower.includes(p.toLowerCase()));
}

// config-cache must survive transient DB errors (e.g. P2024 pool exhaustion):
//  - never leave a permanently-rejected `pendingFetch`
//  - never throw from getConfig / getConfigBool / getConfigInt
//  - serve stale cache on error; fall back to defaults

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { prismaMock } = vi.hoisted(() => ({ prismaMock: { config: { findMany: vi.fn() } } }));
vi.mock('../lib/prisma.js', () => ({ default: prismaMock }));

import {
  getConfig,
  getConfigBool,
  getConfigInt,
  invalidateConfigCache,
} from '../lib/config-cache.js';

beforeEach(() => {
  vi.clearAllMocks();
  invalidateConfigCache();
});

describe('config-cache resilience', () => {
  it('returns undefined (not throw) when DB read fails', async () => {
    prismaMock.config.findMany.mockRejectedValueOnce(new Error('P2024 pool exhausted'));
    await expect(getConfig('spin_enabled')).resolves.toBeUndefined();
  });

  it('getConfigBool falls back to defaultValue on DB error', async () => {
    prismaMock.config.findMany.mockRejectedValueOnce(new Error('P2024'));
    await expect(getConfigBool('cartela_bonus_enabled', true)).resolves.toBe(true);

    prismaMock.config.findMany.mockRejectedValueOnce(new Error('P2024'));
    await expect(getConfigBool('spin_enabled', true)).resolves.toBe(true);
  });

  it('getConfigInt falls back to defaultValue on DB error', async () => {
    prismaMock.config.findMany.mockRejectedValueOnce(new Error('P2024'));
    await expect(getConfigInt('call_interval_ms', 4000)).resolves.toBe(4000);
  });

  it('does NOT stay stuck on a rejected pendingFetch — retries next call', async () => {
    // First call fails...
    prismaMock.config.findMany.mockRejectedValueOnce(new Error('transient'));
    await expect(getConfig('spin_enabled')).resolves.toBeUndefined();

    // ...next call retries the DB and succeeds.
    prismaMock.config.findMany.mockResolvedValueOnce([{ key: 'spin_enabled', value: 'false' }]);
    await expect(getConfigBool('spin_enabled', true)).resolves.toBe(false);
    expect(prismaMock.config.findMany).toHaveBeenCalledTimes(2);
  });

  it('serves stale cache when a refresh fails', async () => {
    vi.useFakeTimers();
    try {
      // Populate cache.
      prismaMock.config.findMany.mockResolvedValueOnce([{ key: 'spin_enabled', value: 'false' }]);
      await expect(getConfigBool('spin_enabled', true)).resolves.toBe(false);

      // Advance past TTL so a refresh is attempted; refresh fails -> serve stale.
      vi.advanceTimersByTime(31_000);
      prismaMock.config.findMany.mockRejectedValueOnce(new Error('P2024'));
      await expect(getConfigBool('spin_enabled', true)).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

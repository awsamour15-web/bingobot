// Feature: indexdb-cartela-sound, Properties 7–10 (kept in sync with src/lib/api.ts)
//
// Current cache contract (see getCartelaGridCached / getMyCartelas in src/lib/api.ts):
//   - IDB store 'cartelas'
//   - key = `cartela:${cartelaNumber}` (cartelaNumber-only, no roundId)
//   - cached value = { cartela_number, grid, cachedAt } ; cache hit requires cachedAt && < 1h TTL
//   - on miss: apiRequest -> idbPut('cartelas', key, { ...result, cachedAt }) (fire-and-forget)
//   - API failure: no idbPut; 4xx throws immediately; 5xx retried with backoff

import { describe, it, vi, beforeEach, afterEach, expect, type MockInstance } from 'vitest';
import * as fc from 'fast-check';
import * as idb from '../lib/idb';
import * as api from '../lib/api';

function setupLocalStorage() {
  if (typeof globalThis.localStorage === 'undefined' || typeof globalThis.localStorage.getItem !== 'function') {
    const store: Record<string, string> = {};
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (key: string) => store[key] ?? null,
        setItem: (key: string, value: string) => {
          store[key] = value;
        },
        removeItem: (key: string) => {
          delete store[key];
        },
        clear: () => {
          Object.keys(store).forEach((k) => delete store[k]);
        },
        key: (i: number) => Object.keys(store)[i] ?? null,
        get length() {
          return Object.keys(store).length;
        },
      },
      writable: true,
      configurable: true,
    });
  }
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

// ─── Property 7: Cartela cache hit avoids API call ──────────────────────────

describe('Property 7: Cartela cache hit avoids API call', () => {
  let fetchSpy: MockInstance<typeof globalThis.fetch>;
  let idbGetSpy: MockInstance<typeof idb.idbGet>;
  let idbPutSpy: MockInstance<typeof idb.idbPut>;

  beforeEach(() => {
    setupLocalStorage();
    vi.clearAllMocks();
    fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({}) } as Response);
    idbGetSpy = vi.spyOn(idb, 'idbGet');
    idbPutSpy = vi.spyOn(idb, 'idbPut').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns cached value without calling apiRequest when cartela is in IDB', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: 1, max: 800 }),
        fc.array(fc.integer({ min: 1, max: 75 }), { minLength: 25, maxLength: 25 }),
        async (roundId, cartelaNumber, grid) => {
          fetchSpy.mockClear();
          idbGetSpy.mockClear();

          const cachedValue = { cartela_number: cartelaNumber, grid, cachedAt: Date.now() };
          idbGetSpy.mockResolvedValue(cachedValue);

          const result = await api.getCartelaGridCached(roundId, cartelaNumber);

          const key = `cartela:${cartelaNumber}`;
          const idbGetCalled = idbGetSpy.mock.calls.some((call) => call[0] === 'cartelas' && call[1] === key);
          const fetchCalled = fetchSpy.mock.calls.length > 0;
          const resultCorrect =
            result.cartela_number === cachedValue.cartela_number &&
            result.grid.length === cachedValue.grid.length &&
            result.grid.every((v, i) => v === cachedValue.grid[i]);

          return idbGetCalled && !fetchCalled && resultCorrect;
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── Property 8: Cartela cache miss fetches and writes ─────────────────────

describe('Property 8: Cartela cache miss fetches and writes', () => {
  let idbGetSpy: MockInstance<typeof idb.idbGet>;
  let idbPutSpy: MockInstance<typeof idb.idbPut>;
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    setupLocalStorage();
    vi.clearAllMocks();
    idbGetSpy = vi.spyOn(idb, 'idbGet').mockResolvedValue(undefined);
    idbPutSpy = vi.spyOn(idb, 'idbPut').mockResolvedValue(undefined);
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls apiRequest and idbPut when cartela is not in IDB', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.integer({ min: 1, max: 800 }),
        fc.array(fc.integer({ min: 1, max: 75 }), { minLength: 25, maxLength: 25 }),
        async (roundId, cartelaNumber, grid) => {
          idbGetSpy.mockClear();
          idbPutSpy.mockClear();
          fetchSpy.mockClear();

          const apiValue = { cartela_number: cartelaNumber, grid };
          fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => apiValue } as Response);

          const result = await api.getCartelaGridCached(roundId, cartelaNumber);
          await flush();

          const key = `cartela:${cartelaNumber}`;
          const expectedPath = `/api/rounds/${roundId}/cartelas/${cartelaNumber}/grid`;

          const idbGetCalled = idbGetSpy.mock.calls.some((call) => call[0] === 'cartelas' && call[1] === key);
          const fetchCalled = fetchSpy.mock.calls.some((call) => String(call[0]).endsWith(expectedPath));
          const idbPutCalled = idbPutSpy.mock.calls.some((call) => {
            const v = call[2] as { cartela_number?: number; grid?: number[]; cachedAt?: number } | undefined;
            return (
              call[0] === 'cartelas' &&
              call[1] === key &&
              !!v &&
              v.cartela_number === apiValue.cartela_number &&
              JSON.stringify(v.grid) === JSON.stringify(apiValue.grid) &&
              typeof v.cachedAt === 'number'
            );
          });
          const resultCorrect =
            result.cartela_number === apiValue.cartela_number &&
            result.grid.length === apiValue.grid.length &&
            result.grid.every((v, i) => v === apiValue.grid[i]);

          return idbGetCalled && fetchCalled && idbPutCalled && resultCorrect;
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ─── Property 9: Cartela API failure produces no store write ──────────────

describe('Property 9: Cartela API failure produces no store write', () => {
  let idbPutSpy: MockInstance<typeof idb.idbPut>;
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    setupLocalStorage();
    vi.clearAllMocks();
    vi.spyOn(idb, 'idbGet').mockResolvedValue(undefined);
    idbPutSpy = vi.spyOn(idb, 'idbPut').mockResolvedValue(undefined);
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('propagates error and does not call idbPut when API request fails', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uuid(), fc.integer({ min: 1, max: 800 }), async (roundId, cartelaNumber) => {
        idbPutSpy.mockClear();
        fetchSpy.mockClear();
        // 4xx => apiRequest throws immediately (no 5xx retry/backoff)
        fetchSpy.mockResolvedValue({
          ok: false,
          status: 400,
          json: async () => ({ message: 'Bad request' }),
        } as Response);

        let errorThrown = false;
        try {
          await api.getCartelaGridCached(roundId, cartelaNumber);
        } catch {
          errorThrown = true;
        }
        await flush();

        return errorThrown && idbPutSpy.mock.calls.length === 0;
      }),
      { numRuns: 100 },
    );
  });
});

// ─── Property 10: getMyCartelas write-through ─────────────────────────────

describe('Property 10: getMyCartelas write-through', () => {
  let idbPutSpy: MockInstance<typeof idb.idbPut>;
  let fetchSpy: MockInstance<typeof globalThis.fetch>;

  beforeEach(() => {
    setupLocalStorage();
    vi.clearAllMocks();
    idbPutSpy = vi.spyOn(idb, 'idbPut').mockResolvedValue(undefined);
    fetchSpy = vi.spyOn(globalThis, 'fetch');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calls idbPut exactly k times with correct keys and value shapes for k cartelas', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uuid(),
        fc.uniqueArray(
          fc.record({
            cartelaNumber: fc.integer({ min: 1, max: 800 }),
            cartelaGrid: fc.array(fc.integer(), { minLength: 25, maxLength: 25 }),
          }),
          { minLength: 0, maxLength: 20, selector: (c) => c.cartelaNumber },
        ),
        async (roundId, cartelas) => {
          idbPutSpy.mockClear();
          fetchSpy.mockClear();
          const k = cartelas.length;
          fetchSpy.mockResolvedValue({ ok: true, status: 200, json: async () => ({ cartelas }) } as Response);

          const result = await api.getMyCartelas(roundId);
          await flush();

          if (idbPutSpy.mock.calls.length !== k) return false;

          for (const c of cartelas) {
            const key = `cartela:${c.cartelaNumber}`;
            const matchingCall = idbPutSpy.mock.calls.find((call) => call[0] === 'cartelas' && call[1] === key);
            if (!matchingCall) return false;
            const v = matchingCall[2] as { cartela_number: number; grid: number[]; cachedAt?: number } | undefined;
            if (!v || typeof v.cartela_number !== 'number' || !Array.isArray(v.grid)) return false;
            if (v.cartela_number !== c.cartelaNumber) return false;
            if (v.grid.length !== c.cartelaGrid.length) return false;
            if (!v.grid.every((num, i) => num === c.cartelaGrid[i])) return false;
          }

          return result.cartelas.length === k;
        },
      ),
      { numRuns: 100 },
    );
  });
});

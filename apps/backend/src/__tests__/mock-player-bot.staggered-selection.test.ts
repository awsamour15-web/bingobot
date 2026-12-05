// Mock player cartela selection must look like real users, not one bulk shot:
//   - NOT everything inserted in one `createMany` at a single instant
//   - each mock player picks a small batch of 2–3 cartelas at once
//   - selection events are applied sequentially with a tiny microsecond gap
//   - each event is broadcast on its own CARTELA_TAKEN, sequentially
//   - stake is charged per cartela (stake × cartelas held)

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Hoisted mocks ────────────────────────────────────────────────────────────

const h = vi.hoisted(() => {
  const createdBatches: Array<{ tsNs: bigint; data: Array<{ player_id: string; cartela_number: number }> }> = [];
  const debitCalls: Array<{ playerId: string; amount: number }> = [];
  const cartelaTakenCalls: Array<{ tsNs: bigint; cartelaNumbers: number[]; playerCount: number }> = [];

  const mockPlayers = [
    { id: 'mock-1', username: 'mock_player_1' },
    { id: 'mock-2', username: 'mock_player_2' },
    { id: 'mock-3', username: 'mock_player_3' },
  ];

  const configRows = [
    { key: 'mock_bot_enabled', value: 'true' },
    { key: 'mock_bot_win_enabled', value: 'false' },
    { key: 'mock_bot_count', value: '3' },
    { key: 'mock_bot_stakes', value: '10,20,50' },
    { key: 'mock_bot_balance', value: '0' },
    { key: 'active_cartela_count', value: '800' },
  ];

  return { createdBatches, debitCalls, cartelaTakenCalls, mockPlayers, configRows };
});

vi.mock('../lib/prisma.js', () => ({
  default: {
    config: { findMany: vi.fn(async () => h.configRows) },
    gameRound: {
      findUnique: vi.fn(async () => ({
        id: 'round-1',
        status: 'pending',
        stake: '10',
        winning_pattern: 'any_line',
        start_time: new Date(),
        commission_pct: 20,
      })),
      update: vi.fn(async () => ({})),
    },
    $queryRaw: vi.fn(async () => h.mockPlayers),
    roundEntry: {
      findMany: vi.fn(async () => []),
      createMany: vi.fn(async (args: { data: Array<{ player_id: string; cartela_number: number }> }) => {
        h.createdBatches.push({ tsNs: process.hrtime.bigint(), data: args.data });
        return { count: args.data.length };
      }),
      count: vi.fn(async () => 0),
    },
    wallet: {
      findMany: vi.fn(async () => [{ type: 'play', balance: '100000' }]),
    },
  },
}));

vi.mock('../services/wallet.service.js', () => ({
  WalletService: {
    credit: vi.fn(async () => {}),
    debit: vi.fn(async (playerId: string, _wt: unknown, amount: number) => {
      h.debitCalls.push({ playerId, amount });
    }),
  },
}));

vi.mock('../services/nce.service.js', () => ({
  nce: { setPreGeneratedSequence: vi.fn(), stop: vi.fn(), start: vi.fn() },
}));

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('MockPlayerBotService — real-user-style staggered 2-3 cartela selection', () => {
  beforeEach(() => {
    h.createdBatches.length = 0;
    h.debitCalls.length = 0;
    h.cartelaTakenCalls.length = 0;
    // Deterministic: always pick max bot count (3), max batch size (3), max jitter.
    vi.spyOn(Math, 'random').mockReturnValue(0.999999);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function runOnce() {
    const { MockPlayerBotService } = await import('../services/mock-player-bot.service.js');
    const { GameRoundService } = await import('../services/game-round.service.js');
    GameRoundService._onCartelaTaken = (_roundId, cartelaNumbers, playerCount) => {
      h.cartelaTakenCalls.push({
        tsNs: process.hrtime.bigint(),
        cartelaNumbers: [...cartelaNumbers],
        playerCount,
      });
    };
    await MockPlayerBotService.onRoundPending('round-1');
  }

  it('does NOT insert everything in one bulk shot at one instant', async () => {
    await runOnce();

    expect(h.createdBatches.length).toBeGreaterThan(0);

    // One selection event per mock player, NOT a single createMany with everything.
    const totalInserted = h.createdBatches.reduce((n, b) => n + b.data.length, 0);
    const singleGiantBulk = h.createdBatches.length === 1 && totalInserted > 3;
    expect(singleGiantBulk).toBe(false);

    // Events are applied sequentially, each at a distinct moment (microsecond
    // difference — nothing lands at the exact same instant).
    for (let i = 1; i < h.createdBatches.length; i++) {
      expect(h.createdBatches[i]!.tsNs).toBeGreaterThan(h.createdBatches[i - 1]!.tsNs);
    }
  });

  it('each mock player picks 2-3 cartelas at once in its own event', async () => {
    await runOnce();

    const playersSeen = new Set<string>();
    const cartelasSeen = new Set<number>();

    for (const batch of h.createdBatches) {
      // 2–3 cartelas per selection event
      expect(batch.data.length).toBeGreaterThanOrEqual(2);
      expect(batch.data.length).toBeLessThanOrEqual(3);

      // one player per event
      const playersInEvent = new Set(batch.data.map((d) => d.player_id));
      expect(playersInEvent.size).toBe(1);

      const player = batch.data[0]!.player_id;
      expect(playersSeen.has(player)).toBe(false); // no player twice
      playersSeen.add(player);

      for (const d of batch.data) {
        expect(cartelasSeen.has(d.cartela_number)).toBe(false); // no cartela reused
        cartelasSeen.add(d.cartela_number);
      }
    }
  });

  it('emits a separate CARTELA_TAKEN per event, sequentially, with 2-3 cartelas + running count', async () => {
    await runOnce();

    expect(h.cartelaTakenCalls.length).toBe(h.createdBatches.length);
    expect(h.cartelaTakenCalls.length).toBeGreaterThan(0);

    // NOT one giant broadcast with everything at once
    const everythingAtOnce = h.cartelaTakenCalls.length === 1;
    expect(everythingAtOnce).toBe(false);

    let running = 0;
    for (let i = 0; i < h.cartelaTakenCalls.length; i++) {
      const call = h.cartelaTakenCalls[i]!;
      expect(call.cartelaNumbers.length).toBeGreaterThanOrEqual(2);
      expect(call.cartelaNumbers.length).toBeLessThanOrEqual(3);
      running += call.cartelaNumbers.length;
      expect(call.playerCount).toBe(running); // accurate running total
      if (i > 0) {
        // sequential + tiny microsecond gap
        expect(call.tsNs).toBeGreaterThan(h.cartelaTakenCalls[i - 1]!.tsNs);
      }
    }
  });

  it('charges stake per cartela (stake × cartelas held by the player)', async () => {
    await runOnce();

    const stake = 10;
    const batchSizeByPlayer = new Map<string, number>();
    for (const batch of h.createdBatches) {
      const p = batch.data[0]!.player_id;
      batchSizeByPlayer.set(p, batch.data.length);
    }

    // first wallet op per player is game_entry debit of stake × cartelas
    const debitsByPlayer = new Map<string, number>();
    for (const d of h.debitCalls) {
      if (!debitsByPlayer.has(d.playerId)) debitsByPlayer.set(d.playerId, d.amount);
    }

    for (const [player, n] of batchSizeByPlayer) {
      expect(debitsByPlayer.get(player)).toBe(stake * n);
    }
  });
});

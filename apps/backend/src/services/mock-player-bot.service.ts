// Mock Player Bot Service
// Auto-joins mock players into pending rounds like real users do: nothing is
// selected in one bulk shot at a single instant. Each mock player picks a small
// batch of 2–3 cartelas at once, selection events are applied sequentially with
// a tiny randomized time difference (microseconds) between them, and each event
// is broadcast on its own.
// Controlled by config keys:
//   mock_bot_enabled        — "true" / "false"  (default: false)
//   mock_bot_count          — how many mock players per round  (default: 3)
//   mock_bot_balance        — balance credited to each before joining (default: 0 = auto-cover stake)
//   mock_bot_win_enabled    — "true" / "false"  (default: false)
//     When true, the system pre-simulates the full 75-number draw sequence against
//     all cartela definitions BEFORE the round starts. It finds which cartela wins
//     first under the round's winning_pattern, assigns that cartela to the designated
//     mock player, then stores the pre-generated sequence so NCE uses it verbatim.
//     No grid injection is needed — the real cartela wins naturally.

import prisma from '../lib/prisma.js';
import { Prisma } from '@prisma/client';
import { WalletService } from './wallet.service.js';
import { GameRoundService } from './game-round.service.js';
import { nce } from './nce.service.js';
import { TxType, WalletType } from '@mada/shared';
import { shuffle } from '../lib/shuffle.js';
import { getConfigBool, getConfigInt, getConfigFloat, getConfigOrDefault } from '../lib/config-cache.js';
import { checkWin } from './win-detection.service.js';

// ─── Types ────────────────────────────────────────────────────────────────────

interface MockPlayerRow {
  id: string;
  username: string;
}

interface ProcessedCartela {
  cartela_number: number;
  grid: number[];
}

/** One real-user-style selection event: a mock player + its 2–3 cartelas at once. */
interface MockSelectionEvent {
  player: MockPlayerRow;
  /** Cartelas selected together in this event (2–3). */
  cartelas: number[];
  /** Running total of non-watching entries in the round after this event's insert. */
  countAfter: number;
}

// ─── Cartela definition cache ─────────────────────────────────────────────────
// Cartela definitions are immutable after creation, so we cache them in memory
// keyed by poolSize to avoid a full DB load on every pending round.

const cartelaDefsCache = new Map<number, { defs: ProcessedCartela[]; loadedAt: number }>();
const CARTELA_CACHE_TTL_MS = 5 * 60_000; // 5 minutes
const CARTELA_CACHE_MAX_ENTRIES = 3; // Only keep last 3 pool sizes to cap memory

async function getProcessedCartelas(poolSize: number): Promise<ProcessedCartela[]> {
  const cached = cartelaDefsCache.get(poolSize);
  if (cached && Date.now() - cached.loadedAt < CARTELA_CACHE_TTL_MS) {
    return cached.defs;
  }
  const rows = await prisma.cartelaDefinition.findMany({
    where: { cartela_number: { lte: poolSize } },
    select: { cartela_number: true, grid: true },
  });
  // Pre-process: replace free space (index 12) with 0 once, not on every simulation tick
  const defs: ProcessedCartela[] = rows.map((c) => {
    const g = c.grid.slice();
    g[12] = 0;
    return { cartela_number: c.cartela_number, grid: g };
  });
  // Evict oldest entry if at capacity
  if (cartelaDefsCache.size >= CARTELA_CACHE_MAX_ENTRIES) {
    const oldestKey = cartelaDefsCache.keys().next().value;
    if (oldestKey !== undefined) cartelaDefsCache.delete(oldestKey);
  }
  cartelaDefsCache.set(poolSize, { defs, loadedAt: Date.now() });
  return defs;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function isEnabled(): Promise<boolean> {
  return getConfigBool('mock_bot_enabled', false);
}

async function isWinEnabled(): Promise<boolean> {
  return getConfigBool('mock_bot_win_enabled', false);
}

async function getBotCount(): Promise<number> {
  const n = await getConfigInt('mock_bot_count', 3);
  return Number.isFinite(n) && n >= 1 ? n : 3;
}

// ─── Dynamic bot count ────────────────────────────────────────────────────────
// Always picks a random count in the range [max-4, max] (inclusive).
// This keeps bot count high and realistic — never drops to 1 or 3.

let _lastBotCount: number | null = null;

function computeDynamicBotCount(max: number): number {
  const min = Math.max(1, max - 4);
  const next = min + Math.floor(Math.random() * (max - min + 1));
  _lastBotCount = next;
  return next;
}

// ─── Real-user-style staggered cartela selection ──────────────────────────────
// Mock players must not grab every cartela in one bulk insert at one instant.
// Like a real user, each mock player selects its cartelas in one small batch of
// 2–3 at once, selection events are applied sequentially (not simultaneously),
// and consecutive events are separated by a tiny randomized time difference in
// microseconds.

/** Smallest number of cartelas one mock player picks in a single selection event. */
const MOCK_MIN_CARTELAS_PER_PLAYER = 2;
/** Largest number of cartelas one mock player picks in a single selection event. */
const MOCK_MAX_CARTELAS_PER_PLAYER = 3;
/** Minimum randomized gap between two consecutive selection events, in microseconds. */
const MOCK_MIN_EVENT_GAP_US = 1;
/** Maximum randomized gap between two consecutive selection events, in microseconds. */
const MOCK_MAX_EVENT_GAP_US = 500;

/** Random integer in [min, max] inclusive. */
function randomIntInclusive(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

/** How many cartelas one mock player picks at once in a selection event (2–3). */
function randomCartelasPerPlayer(): number {
  return randomIntInclusive(MOCK_MIN_CARTELAS_PER_PLAYER, MOCK_MAX_CARTELAS_PER_PLAYER);
}

/**
 * Sleep for a tiny randomized number of microseconds.
 * Node timer granularity is ~1ms, so instead of setTimeout we yield with
 * setImmediate until a process.hrtime deadline; pending I/O still runs while
 * the gap stays in the microsecond range.
 */
async function sleepRandomMicroseconds(minUs: number, maxUs: number): Promise<void> {
  const targetUs = randomIntInclusive(minUs, maxUs);
  if (targetUs <= 0) return;
  const deadlineNs = process.hrtime.bigint() + BigInt(targetUs * 1000);
  while (process.hrtime.bigint() < deadlineNs) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function getBotBalance(): Promise<number> {
  const n = await getConfigFloat('mock_bot_balance', 0);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function getBotStakes(): Promise<Set<number>> {
  const raw = await getConfigOrDefault('mock_bot_stakes', '10,20,50');
  const stakes = raw
    .split(',')
    .map((s) => parseInt(s.trim(), 10))
    .filter(Boolean);
  return new Set(stakes.length ? stakes : [10, 20, 50]);
}

async function getCartelaPoolSize(): Promise<number> {
  const n = await getConfigInt('active_cartela_count', 800);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 800) : 800;
}

// ─── Pre-simulation ───────────────────────────────────────────────────────────

interface SimulationResult {
  /** The pre-generated 1–75 draw sequence */
  sequence: number[];
  /** The cartela number that wins at call 16–20 (the designated mock winner) */
  winningCartelaNumber: number;
  /** How many numbers are called before that cartela wins */
  numbersUntilWin: number;
  /**
   * Cartelas that win BEFORE call WIN_TIMING_MIN on this sequence.
   * These must be held by mock players so real players can't accidentally
   * claim an early win.
   */
  earlyWinCartelas: number[];
}

// ─── Win timing config ────────────────────────────────────────────────────────
// The mock winner cartela is required to win within this called-number window.
// This prevents wins that happen too early (uncomfortable for real players).
const WIN_TIMING_MIN = 16; // earliest acceptable win (inclusive)
const WIN_TIMING_MAX = 20; // latest acceptable win (inclusive)
const WIN_TIMING_MAX_ATTEMPTS = 30; // max shuffle attempts before giving up

/**
 * Pre-generate a full 75-number shuffle and simulate the game against all
 * cartela definitions up to `poolSize`. Returns:
 *   - The designated mock winner cartela (wins at call WIN_TIMING_MIN–WIN_TIMING_MAX)
 *   - All cartelas that win BEFORE the window (must be held by mock players)
 *   - The sequence NCE should use so the result is guaranteed
 *
 * Uses the round's `winning_pattern` for accurate win detection.
 */
async function preSimulateRound(poolSize: number, winningPattern: string): Promise<SimulationResult | null> {
  const processedCartelas = await getProcessedCartelas(poolSize);
  if (!processedCartelas.length) return null;

  // Parse the pattern (may be JSON array or single string)
  let patterns: string[];
  if (winningPattern.trimStart().startsWith('[')) {
    try {
      const parsed = JSON.parse(winningPattern) as unknown;
      patterns = Array.isArray(parsed) && parsed.length > 0 ? (parsed as string[]) : ['any_line'];
    } catch {
      patterns = ['any_line'];
    }
  } else {
    patterns = [winningPattern || 'any_line'];
  }

  /** Returns the call-step at which this cartela wins, or null if it never wins. */
  function simulateOne(seq: number[], cartela: ProcessedCartela): number | null {
    const calledSet = new Set<number>();
    for (let i = 0; i < seq.length; i++) {
      calledSet.add(seq[i]!);
      const { won } = checkWin(cartela.grid, calledSet, patterns);
      if (won) return i + 1;
    }
    return null;
  }

  /**
   * Analyse one sequence and return:
   *  - earlyWinCartelas: cartela numbers that win BEFORE WIN_TIMING_MIN
   *  - windowWinCartelas: cartelas that win within [WIN_TIMING_MIN, WIN_TIMING_MAX]
   */
  function analyseSequence(seq: number[]): {
    earlyWinCartelas: number[];
    windowCandidates: Array<{ cartela: ProcessedCartela; numbersUntilWin: number }>;
  } {
    const earlyWinCartelas: number[] = [];
    const windowCandidates: Array<{ cartela: ProcessedCartela; numbersUntilWin: number }> = [];
    for (const cartela of processedCartelas) {
      const step = simulateOne(seq, cartela);
      if (step === null) continue;
      if (step < WIN_TIMING_MIN) {
        earlyWinCartelas.push(cartela.cartela_number);
      } else if (step <= WIN_TIMING_MAX) {
        windowCandidates.push({ cartela, numbersUntilWin: step });
      }
    }
    return { earlyWinCartelas, windowCandidates };
  }

  // Try up to WIN_TIMING_MAX_ATTEMPTS shuffles looking for at least one
  // cartela that wins in the [MIN, MAX] window.
  for (let attempt = 0; attempt < WIN_TIMING_MAX_ATTEMPTS; attempt++) {
    const sequence = shuffle(Array.from({ length: 75 }, (_, i) => i + 1));
    const { earlyWinCartelas, windowCandidates } = analyseSequence(sequence);

    if (windowCandidates.length > 0) {
      // Pick a random candidate from those that hit the window
      const picked = windowCandidates[Math.floor(Math.random() * windowCandidates.length)]!;
      console.log(
        `[MockBot] Pre-sim attempt ${attempt + 1}: cartela #${picked.cartela.cartela_number} ` +
          `wins at call ${picked.numbersUntilWin} ✓ ` +
          `(${windowCandidates.length} window candidates, ${earlyWinCartelas.length} early-win cartelas to reserve)`,
      );
      return {
        sequence,
        winningCartelaNumber: picked.cartela.cartela_number,
        numbersUntilWin: picked.numbersUntilWin,
        earlyWinCartelas,
      };
    }

    console.log(
      `[MockBot] Pre-sim attempt ${attempt + 1}: no cartela wins in [${WIN_TIMING_MIN},${WIN_TIMING_MAX}], retrying...`,
    );
  }

  // All attempts exhausted — fall back: use the sequence with fewest early-win cartelas
  console.log(
    `[MockBot] Could not find win in [${WIN_TIMING_MIN},${WIN_TIMING_MAX}] after ${WIN_TIMING_MAX_ATTEMPTS} attempts — using best available`,
  );
  const fallbackSeq = shuffle(Array.from({ length: 75 }, (_, i) => i + 1));
  const { earlyWinCartelas: fbEarly } = analyseSequence(fallbackSeq);
  // Find the earliest winning cartela on the fallback sequence as the winner
  let fallbackWinner: { cartelaNumber: number; numbersUntilWin: number } | null = null;
  for (const cartela of processedCartelas) {
    const step = simulateOne(fallbackSeq, cartela);
    if (step !== null && (fallbackWinner === null || step < fallbackWinner.numbersUntilWin)) {
      fallbackWinner = { cartelaNumber: cartela.cartela_number, numbersUntilWin: step };
    }
  }
  if (!fallbackWinner) return null;

  return {
    sequence: fallbackSeq,
    winningCartelaNumber: fallbackWinner.cartelaNumber,
    numbersUntilWin: fallbackWinner.numbersUntilWin,
    earlyWinCartelas: fbEarly,
  };
}

// ─── Service ──────────────────────────────────────────────────────────────────

export const MockPlayerBotService = {
  /**
   * Called whenever a new pending round is created (from RoundScheduler or admin).
   * Picks a random subset of mock players and joins them like real users:
   * each mock player selects 2–3 cartelas at once in its own selection event,
   * events are applied sequentially with a tiny randomized microsecond gap
   * between them (never one bulk insert at a single instant).
   *
   * When win mode is enabled:
   *  1. Pre-simulates the full 75-number draw to find the naturally winning cartela.
   *  2. Assigns that cartela number to the designated mock player.
   *  3. Registers the sequence with NCE so it plays out exactly as simulated.
   */
  async onRoundPending(roundId: string): Promise<void> {
    try {
      if (!(await isEnabled())) return;

      const round = await prisma.gameRound.findUnique({
        where: { id: roundId },
        select: { id: true, status: true, stake: true, winning_pattern: true },
      });
      if (!round || round.status !== 'pending') return;

      const stake = parseFloat(round.stake.toString());
      const winningPattern = round.winning_pattern ?? 'any_line';

      const allowedStakes = await getBotStakes();
      if (!allowedStakes.has(stake)) {
        console.log(
          `[MockBot] Skipping round ${roundId} — stake ${stake} not in allowed set [${[...allowedStakes].join(',')}] (enable it in Admin → Mock Players → Active on stakes)`,
        );
        return;
      }

      const [botCountMax, botBalance, winEnabled, poolSize, allMockPlayers] = await Promise.all([
        getBotCount(),
        getBotBalance(),
        isWinEnabled(),
        getCartelaPoolSize(),
        prisma.$queryRaw<MockPlayerRow[]>`
          SELECT id, username FROM players WHERE is_mock = true AND is_suspended = false
        `,
      ]);

      if (!allMockPlayers.length) return;

      // Pick a dynamic count that drifts ±1–6 from the previous round, capped at max
      const botCount = Math.min(computeDynamicBotCount(botCountMax), allMockPlayers.length);
      console.log(`[MockBot] Dynamic bot count: ${botCount} / ${botCountMax} (max)`);

      const selected = shuffle(allMockPlayers).slice(0, botCount);

      // Get already-taken cartelas
      const taken = await prisma.roundEntry.findMany({
        where: { round_id: roundId },
        select: { cartela_number: true },
      });
      const takenSet = new Set(taken.map((e) => e.cartela_number));

      // ── Pre-simulate to find the winning cartela number ───────────────────
      let predeterminedWinnerCartelaNumber: number | null = null;
      let preGeneratedSequence: number[] | null = null;
      let earlyWinCartelas: number[] = [];

      if (winEnabled) {
        const sim = await preSimulateRound(poolSize, winningPattern);
        if (sim && !takenSet.has(sim.winningCartelaNumber)) {
          predeterminedWinnerCartelaNumber = sim.winningCartelaNumber;
          preGeneratedSequence = sim.sequence;
          // Collect early-win cartelas that are still available (not already taken)
          earlyWinCartelas = sim.earlyWinCartelas.filter((n) => !takenSet.has(n));
          // Register the sequence with NCE now — before the round goes active
          nce.setPreGeneratedSequence(roundId, sim.sequence);
          console.log(
            `[MockBot] Pre-simulated round ${roundId}: cartela #${sim.winningCartelaNumber} wins ` +
              `after ${sim.numbersUntilWin} numbers (pattern: ${winningPattern}), ` +
              `${earlyWinCartelas.length} early-win cartelas to reserve for mock players`,
          );
        } else {
          console.log(
            `[MockBot] Pre-simulation found no usable winner for round ${roundId} — win mode disabled for this round`,
          );
        }
      }

      // Build the available cartela pool:
      //  - early-win cartelas (win before call 16) are placed first so mock players absorb them
      //  - the predetermined winner cartela is placed at index 0 (assigned to mock player[0])
      //  - remaining slots are filled with shuffled other cartelas
      let available = shuffle(
        Array.from({ length: poolSize }, (_, i) => i + 1).filter(
          (n) => !takenSet.has(n) && n !== predeterminedWinnerCartelaNumber && !earlyWinCartelas.includes(n),
        ),
      );

      if (predeterminedWinnerCartelaNumber !== null) {
        // Winner cartela at front (→ mock player[0])
        // Early-win cartelas right after (→ mock player[1], [2], …)
        // Remaining random cartelas fill the rest
        available = [predeterminedWinnerCartelaNumber, ...shuffle(earlyWinCartelas), ...available];
      } else if (earlyWinCartelas.length > 0) {
        // Win mode off but still push early-win cartelas to mock players if possible
        available = [...shuffle(earlyWinCartelas), ...available];
      }

      // Decide each mock player's cartela count FIRST (real users pick 2–3 at
      // once in one selection event), then verify the pool can cover everyone.
      const requestedCounts = selected.map(() => randomCartelasPerPlayer());
      const totalCartelasNeeded = requestedCounts.reduce((a, b) => a + b, 0);

      if (available.length < totalCartelasNeeded) {
        console.log(
          `[MockBot] Not enough cartelas for round ${roundId} (need ${totalCartelasNeeded}, have ${available.length})`,
        );
        return;
      }

      console.log(
        `[MockBot] Auto-joining ${selected.length} mock players into round ${roundId} ` +
          `(${totalCartelasNeeded} cartelas, 2–3 per player in separate staggered events)` +
          (predeterminedWinnerCartelaNumber !== null
            ? ` (pre-sim win: cartela #${predeterminedWinnerCartelaNumber})`
            : ''),
      );

      // Verify round is still pending before joining
      const current = await prisma.gameRound.findUnique({
        where: { id: roundId },
        select: { status: true, start_time: true },
      });
      if (!current || current.status !== 'pending') {
        console.log(`[MockBot] Round ${roundId} no longer pending — aborting`);
        return;
      }

      const joinStartedAt = Date.now();

      // Push start_time far forward to buy a safe window. Joining N players means
      // N wallet credit/debit transactions; with 100+ mock players this can take
      // longer than the normal 40s countdown, so we hold the round open and only
      // reset the countdown once everyone is in.
      await prisma.gameRound.update({
        where: { id: roundId },
        data: { start_time: new Date(Date.now() + 180 * 1000) },
      });

      // ── Selection events (real-user style, NOT one bulk insert at one instant) ──
      // Each mock player picks a small batch of 2–3 cartelas at once, exactly
      // like a real user selecting several cards and confirming together.
      // Events are applied SEQUENTIALLY (not simultaneously) and separated by a
      // tiny randomized time difference (microseconds) — nothing lands at the
      // same moment. `available` order is preserved, so pre-simulated winners /
      // early-win reservations still land on mock players.
      const events: MockSelectionEvent[] = [];
      {
        let cursor = 0;
        for (let i = 0; i < selected.length; i++) {
          const count = requestedCounts[i]!;
          const cartelas = available.slice(cursor, cursor + count);
          cursor += count;
          events.push({ player: selected[i]!, cartelas, countAfter: 0 });
        }
      }

      // Insert round entries FIRST — this makes the round non-empty immediately so
      // the scheduler can't void it as "0 players" while the wallet ops are running.
      // Previously entries were inserted AFTER the slow sequential wallet loop, so
      // rounds were voided before mock players ever appeared (they "never selected
      // a cartela" because their entries landed in an already-voided round).
      const entryOffset = await prisma.roundEntry.count({ where: { round_id: roundId, is_watching: false } });
      let runningCount = entryOffset;
      for (const event of events) {
        // One event = one player + its 2–3 cartelas at once (single call).
        await prisma.roundEntry.createMany({
          data: event.cartelas.map((cartelaNumber) => ({
            round_id: roundId,
            player_id: event.player.id,
            cartela_number: cartelaNumber,
            is_watching: false,
          })),
          skipDuplicates: true,
        });
        runningCount += event.cartelas.length;
        event.countAfter = runningCount; // accurate running total for this event's broadcast
        // Tiny randomized microsecond gap so no two events land at the same instant.
        await sleepRandomMicroseconds(MOCK_MIN_EVENT_GAP_US, MOCK_MAX_EVENT_GAP_US);
      }

      // Credit + debit each mock player's stake. Run with bounded concurrency —
      // the old sequential loop took ~2.5 minutes for ~100 players, which let the
      // scheduler void the round before the join completed.
      // Stake is per cartela (like real users paying stake × cartela count):
      // a mock player holding 2–3 cartelas pays for each one.
      const WALLET_CONCURRENCY = 20;
      const preparePlayer = async (event: MockSelectionEvent, i: number): Promise<void> => {
        const player = event.player;
        const totalStakeForPlayer = stake * event.cartelas.length;

        if (botBalance > 0) {
          await WalletService.credit(
            player.id,
            WalletType.play,
            botBalance,
            TxType.admin_credit,
            `mock_bot_${roundId}_${i}`,
            'Mock bot auto-credit',
          );
        }

        // Cover the player's total stake (stake × cartelas) across play + main wallets.
        const wallets = await prisma.wallet.findMany({
          where: { player_id: player.id, type: { in: ['play', 'main'] as any } },
          select: { type: true, balance: true },
        });
        const totalBal = wallets.reduce((s, w) => s + Number(w.balance), 0);
        if (totalBal < totalStakeForPlayer) {
          await WalletService.credit(
            player.id,
            WalletType.play,
            totalStakeForPlayer - totalBal,
            TxType.admin_credit,
            `mock_bot_stake_${roundId}_${i}`,
            'Mock bot auto stake cover',
          );
        }

        // Deduct stake × cartelas from each mock player so game_entry transactions exist.
        // This ensures derash is correctly calculated from actual payments.
        try {
          await WalletService.debit(
            player.id,
            WalletType.play,
            totalStakeForPlayer,
            TxType.game_entry,
            roundId,
            'Mock bot game entry',
          );
        } catch {
          // If insufficient funds, try main wallet
          try {
            await WalletService.debit(
              player.id,
              WalletType.main,
              totalStakeForPlayer,
              TxType.game_entry,
              roundId,
              'Mock bot game entry',
            );
          } catch {
            /* ignore — mock player may have zero balance */
          }
        }
      };

      let walletFailures = 0;
      for (let start = 0; start < events.length; start += WALLET_CONCURRENCY) {
        const chunk = events.slice(start, start + WALLET_CONCURRENCY);
        const results = await Promise.allSettled(chunk.map((e, j) => preparePlayer(e, start + j)));
        walletFailures += results.filter((r) => r.status === 'rejected').length;
      }
      if (walletFailures > 0) {
        console.warn(`[MockBot] ${walletFailures} wallet op(s) failed while joining round ${roundId} — entries kept`);
      }

      // Final guard: the round may have been voided by another path meanwhile
      const afterJoin = await prisma.gameRound.findUnique({
        where: { id: roundId },
        select: { status: true },
      });
      if (!afterJoin || afterJoin.status !== 'pending') {
        console.log(`[MockBot] Round ${roundId} left pending state during join — aborting broadcast`);
        return;
      }

      // Recalculate derash and reset start_time to now+40s so the countdown
      // always shows ~40s from when mock players finish joining (not from round creation)
      const entryCount = await prisma.roundEntry.count({ where: { round_id: roundId, is_watching: false } });
      const roundForDerash = await prisma.gameRound.findUnique({
        where: { id: roundId },
        select: { stake: true, commission_pct: true },
      });
      if (roundForDerash) {
        const s = parseFloat(roundForDerash.stake.toString());
        await prisma.gameRound.update({
          where: { id: roundId },
          data: {
            derash: entryCount * s * (1 - roundForDerash.commission_pct / 100),
            start_time: new Date(Date.now() + 40 * 1000),
          },
        });
      }

      console.log(
        `[MockBot] Joined ${selected.length} mock players into round ${roundId} ` +
          `(${totalCartelasNeeded} cartelas in ${events.length} separate staggered events) ` +
          `in ${Date.now() - joinStartedAt}ms`,
      );
      if (predeterminedWinnerCartelaNumber !== null) {
        console.log(
          `[MockBot] Predetermined winner: cartela #${predeterminedWinnerCartelaNumber} → ${events[0]!.player.username}`,
        );
      }

      // ── Broadcast CARTELA_TAKEN per selection event ──────────────────────
      // NOT one giant broadcast. Like real users, each event emits its own
      // CARTELA_TAKEN with the 2–3 cartelas picked together, events are sent
      // sequentially with a tiny randomized microsecond gap, and the running
      // count reflects exactly which event is being applied.
      if (GameRoundService._onCartelaTaken) {
        for (const event of events) {
          if (GameRoundService._onCartelaTaken) {
            await GameRoundService._onCartelaTaken(roundId, event.cartelas, event.countAfter, undefined);
          }
          await sleepRandomMicroseconds(MOCK_MIN_EVENT_GAP_US, MOCK_MAX_EVENT_GAP_US);
        }
      }
    } catch (err) {
      console.error(`[MockBot] onRoundPending error for round ${roundId}:`, err);
    }
  },

  /** Clean up any pre-generated sequence state when a round ends (void/cancel/complete). */
  onRoundEnded(roundId: string): void {
    // NCE's stop() already clears preGeneratedSequences, but belt-and-suspenders:
    nce.stop(roundId);
  },
};

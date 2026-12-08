// Win Detection Service — multi-winner claim-window support
// Requirements: 1.1–1.5, 2.1–2.4, 3.1–3.5, 4.1–4.4, 5.1–5.3, 9.1–9.4

import { GameStatus, TxType } from '@mada/shared';
import { Prisma } from '@prisma/client';
import prisma from '../lib/prisma.js';
import { CashbackService } from './cashback.service.js';
import { getConfigInt } from '../lib/config-cache.js';
import { RoundBonusService } from './round-bonus.service.js';

type WinPattern = string;
import { nce } from './nce.service.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CheckWinResult {
  won: boolean;
  winningLine?: number[];
}

// ─── ClaimWindowState (in-memory, one entry per active claim window) ─────────

interface ClaimWindowState {
  timer: ReturnType<typeof setTimeout>;
  winners: Map<string, { cartelaNumber: number }>; // playerId → winning cartela
  closing: boolean; // true once distribution transaction has started
}

const claimWindows = new Map<string, ClaimWindowState>();

// ─── Callback registered by WebSocket layer ───────────────────────────────────

type OnRoundWonCb = (
  roundId: string,
  payload: {
    winners: Array<{ playerId: string; username: string; cartelaNumber: number; amount: number }>;
    totalDerash: number;
    winnerCount: number;
    calledNumbers?: number[];
  },
) => void | Promise<void>;

let onRoundWonCb: OnRoundWonCb | undefined;

// ─── Pattern → line indices ──────────────────────────────────────────────────

const ROWS: number[][] = [
  [0, 1, 2, 3, 4],
  [5, 6, 7, 8, 9],
  [10, 11, 12, 13, 14],
  [15, 16, 17, 18, 19],
  [20, 21, 22, 23, 24],
];
const COLUMNS: number[][] = [
  [0, 5, 10, 15, 20],
  [1, 6, 11, 16, 21],
  [2, 7, 12, 17, 22],
  [3, 8, 13, 18, 23],
  [4, 9, 14, 19, 24],
];
const DIAGONALS: number[][] = [
  [0, 6, 12, 18, 24],
  [4, 8, 12, 16, 20],
];
const CORNERS: number[][] = [[0, 4, 20, 24]];
const FULL_HOUSE: number[][] = [Array.from({ length: 25 }, (_, i) => i)];

function getLinesForPattern(pattern: WinPattern): number[][] {
  switch (pattern) {
    case 'row':
      return ROWS;
    case 'column':
      return COLUMNS;
    case 'diagonal_tl_br':
      return [[0, 6, 12, 18, 24]];
    case 'diagonal_tr_bl':
      return [[4, 8, 12, 16, 20]];
    case 'corners':
      return CORNERS;
    case 'full_house':
      return FULL_HOUSE;
    case 'any_line':
    default:
      return [...ROWS, ...COLUMNS, ...DIAGONALS];
  }
}

// ─── Parse winning pattern field (single string or JSON array) ───────────────

export function parseWinPatterns(raw: string): WinPattern[] {
  // Try JSON array first: ["row","corners"]
  if (raw.trimStart().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed as WinPattern[];
      }
    } catch {
      // fall through to single-value
    }
  }
  return [raw];
}

// ─── Pure win check ───────────────────────────────────────────────────────────
// When multiple patterns are given, the cartela wins if ANY one pattern is satisfied.

export function checkWin(
  grid: number[],
  calledNums: Set<number>,
  pattern: WinPattern | WinPattern[] = 'any_line',
): CheckWinResult {
  const patterns = Array.isArray(pattern) ? pattern : [pattern];

  for (const p of patterns) {
    const lines = getLinesForPattern(p);
    for (const lineIndices of lines) {
      const lineValues = lineIndices.map((i) => grid[i] ?? 0);
      const isComplete = lineValues.every((v, pos) => {
        const idx = lineIndices[pos]!;
        if (idx === 12) return true; // free space — always marked
        return v !== 0 && calledNums.has(v);
      });
      if (isComplete) return { won: true, winningLine: lineValues };
    }
  }

  return { won: false };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getClaimWindowMs(): Promise<number> {
  return getConfigInt('claim_window_ms', 5000);
}

// ─── distributeWinnings ───────────────────────────────────────────────────────

async function distributeWinnings(roundId: string, winners: Map<string, { cartelaNumber: number }>): Promise<void> {
  // Snapshot the winners map immediately so the timer callback always has a
  // consistent view even if the in-memory state is mutated after this point.
  const winnersSnapshot = new Map(winners);

  // Mark closing early so any concurrent calls in this process bail out
  const state = claimWindows.get(roundId);
  if (state) state.closing = true;

  try {
    // All credits + round update inside a single transaction.
    // The FOR UPDATE lock on the round row acts as a distributed mutex —
    // only one instance can proceed past it; others will see status !== active
    // and return early, making this safe in multi-instance deployments.
    await prisma.$transaction(
      async (tx) => {
        // 1. Atomically claim active → completed. PostgreSQL serializes
        // concurrent claims; losers re-evaluate status and return. This is a
        // distributed mutex across all instances. If later work fails, the
        // whole transaction rolls back.
        const { count: claimCount } = await tx.gameRound.updateMany({
          where: { id: roundId, status: GameStatus.active },
          data: { status: GameStatus.completed },
        });
        if (claimCount === 0) return;

        const round = await tx.gameRound.findUnique({ where: { id: roundId }, select: { derash: true } });
        if (!round) return;

        const derash = Math.round(Number(round.derash)); // work in integer birr units
        const winnerCount = winnersSnapshot.size;
        const splitAmount = Math.floor(derash / winnerCount);
        const remainder = derash - splitAmount * winnerCount;

        // Lexicographically smallest player ID receives the remainder
        const sortedIds = [...winnersSnapshot.keys()].sort();
        const smallestId = sortedIds[0]!;

        // 2. Insert RoundWinner rows
        const winnerRows = [...winnersSnapshot.entries()].map(([playerId, { cartelaNumber }]) => ({
          round_id: roundId,
          player_id: playerId,
          cartela_number: cartelaNumber,
          split_amount: playerId === smallestId ? splitAmount + remainder : splitAmount,
        }));

        await tx.roundWinner.createMany({ data: winnerRows });

        // 3. Credit each winner's main wallet (wins go to main so they can be withdrawn)
        for (const [playerId] of winnersSnapshot.entries()) {
          const amount = playerId === smallestId ? splitAmount + remainder : splitAmount;
          if (amount <= 0) continue;

          const walletRows = await tx.wallet.findMany({
            where: { player_id: playerId, type: 'main' as any },
            select: { id: true },
            take: 1,
          });
          const walletId = walletRows[0]?.id;
          if (!walletId) continue;

          await tx.wallet.update({
            where: { id: walletId },
            data: { balance: { increment: amount } },
          });
          await tx.transaction.create({
            data: { wallet_id: walletId, type: TxType.game_win, amount, reference_id: roundId },
          });
        }

        // 4. Complete metadata for the already-atomically-claimed round.
        const smallestWinner = winnersSnapshot.get(smallestId)!;
        await tx.gameRound.update({
          where: { id: roundId },
          data: {
            winner_player_id: smallestId,
            winner_cartela_number: smallestWinner.cartelaNumber,
            ended_at: new Date(),
          },
        });
      },
      { timeout: 30_000 },
    );

    // ── After commit: stop number calling, emit ROUND_WON, notify ────────────
    nce.stop(roundId);

    // ── Cashback for non-winners (non-blocking) ───────────────────────────────
    {
      const entries = await prisma.roundEntry.findMany({
        where: { round_id: roundId, is_watching: false },
        select: { player_id: true },
      });
      const roundData = await prisma.gameRound.findUnique({
        where: { id: roundId },
        select: { stake: true },
      });
      const stake = roundData ? Number(roundData.stake) : 0;
      const winnerIds = new Set(winnersSnapshot.keys());
      for (const entry of entries) {
        if (!winnerIds.has(entry.player_id)) {
          void CashbackService.maybeCreditCashback(entry.player_id, 'bingo', stake, stake, roundId);
        }
      }
    }

    // Build payload — need usernames
    const playerIds = [...winnersSnapshot.keys()];
    const players = await prisma.player.findMany({
      where: { id: { in: playerIds } },
      select: { id: true, username: true },
    });
    const usernameMap = new Map(players.map((p) => [p.id, p.username]));

    const round = await prisma.gameRound.findUnique({ where: { id: roundId } });
    const totalDerash = round ? Number(round.derash) : 0;
    const winnerCount = winnersSnapshot.size;

    const sortedIds = [...winnersSnapshot.keys()].sort();
    const smallestId = sortedIds[0]!;
    const splitAmount = Math.floor(totalDerash / winnerCount);
    const remainder = totalDerash - splitAmount * winnerCount;

    const winnersPayload = [...winnersSnapshot.entries()].map(([playerId, { cartelaNumber }]) => ({
      playerId,
      username: usernameMap.get(playerId) ?? 'Unknown',
      cartelaNumber,
      amount: playerId === smallestId ? splitAmount + remainder : splitAmount,
    }));

    if (onRoundWonCb) {
      await onRoundWonCb(roundId, { winners: winnersPayload, totalDerash, winnerCount });
    }

    // Telegram notifications (non-blocking)
    import('../bot/notifications.js')
      .then(async ({ notifyWin, announceWinnerPublicly }) => {
        for (const w of winnersPayload) {
          void notifyWin(w.playerId, w.amount, winnerCount);
        }
        // Public channel winner announcement
        const calledCount =
          nce.calledSets.get(roundId)?.size ?? (await prisma.calledNumber.count({ where: { round_id: roundId } }));
        void announceWinnerPublicly(
          winnersPayload.map((w) => ({
            username: w.username,
            amount: w.amount,
            cartelaNumber: w.cartelaNumber,
          })),
          round ? Number((round as any).stake) : 0,
          totalDerash,
          calledCount,
        );
      })
      .catch(() => {});

    // ── Round bonus — refund one random cartela's stake (non-blocking) ────────
    void RoundBonusService.awardRoundBonus(roundId);

    // Auto-rejoin prompt — notify each player of the next pending round (non-blocking)
    setTimeout(() => {
      import('../bot/notifications.js')
        .then(async ({ notifyAutoRejoinPrompt }) => {
          try {
            const pendingRound = await prisma.gameRound.findFirst({
              where: { status: 'pending' as any },
              orderBy: { start_time: 'asc' },
              select: { id: true },
            });
            if (!pendingRound) return;
            for (const [playerId, { cartelaNumber }] of winnersSnapshot) {
              void notifyAutoRejoinPrompt(playerId, cartelaNumber, pendingRound.id);
            }
            // Also prompt non-winners who played
            const allEntries = await prisma.roundEntry.findMany({
              where: { round_id: roundId, is_watching: false },
              select: { player_id: true, cartela_number: true },
            });
            const alreadyNotified = new Set(winnersSnapshot.keys());
            for (const entry of allEntries) {
              if (!alreadyNotified.has(entry.player_id)) {
                void notifyAutoRejoinPrompt(entry.player_id, entry.cartela_number, pendingRound.id);
                alreadyNotified.add(entry.player_id);
              }
            }
          } catch {
            /* non-fatal */
          }
        })
        .catch(() => {});
    }, 6_000);

    // Replenish pending rounds — wait 5s so clients can see the winner screen first
    setTimeout(() => {
      import('./round-scheduler.service.js')
        .then(({ RoundScheduler, recordStakeEnded }) => {
          // Record that this stake's round just ended so the cooldown kicks in
          import('../lib/prisma.js')
            .then(async ({ default: p }) => {
              const r = await p.gameRound.findUnique({ where: { id: roundId }, select: { stake: true } });
              if (r) recordStakeEnded(Number(r.stake));
            })
            .catch(() => {});
          void RoundScheduler.ensureRoundsExist();
        })
        .catch(() => {});
    }, 5_000);
  } catch (err) {
    console.error('[WinDetectionService] distribution error:', err);
    throw err;
  } finally {
    claimWindows.delete(roundId);
  }
}

// ─── Direct export for NCE server-side win detection ─────────────────────────
// Bypasses the claim window — used when NCE detects a winner authoritatively.
export { distributeWinnings as distributeWinningsDirectly };

// ─── Service ─────────────────────────────────────────────────────────────────

export const WinDetectionService = {
  setOnRoundWon(cb: OnRoundWonCb): void {
    onRoundWonCb = cb;
  },

  async validateClaim(playerId: string, roundId: string): Promise<{ valid: boolean; reason?: string }> {
    // ── Check existing claim window ──────────────────────────────────────────
    const existing = claimWindows.get(roundId);

    if (existing) {
      if (existing.closing) return { valid: false, reason: 'CLAIM_WINDOW_CLOSED' };
      if (existing.winners.has(playerId)) return { valid: false, reason: 'DUPLICATE_CLAIM' };
    }

    // ── Validate the claim ───────────────────────────────────────────────────

    // 1. Fetch all non-watching entries for this player
    const entries = await prisma.roundEntry.findMany({
      where: { round_id: roundId, player_id: playerId, is_watching: false },
    });
    if (!entries.length) {
      console.log(`[WinDetection] ENTRY_NOT_FOUND player=${playerId} round=${roundId}`);
      return { valid: false, reason: 'ENTRY_NOT_FOUND' };
    }

    // 2. Round must be active
    const round = await prisma.gameRound.findUnique({ where: { id: roundId } });
    if (!round || round.status !== GameStatus.active) {
      console.log(`[WinDetection] ROUND_NOT_ACTIVE player=${playerId} round=${roundId} status=${round?.status}`);
      return { valid: false, reason: 'ROUND_NOT_ACTIVE' };
    }

    // 3. Fetch cartela definitions
    const cartelaNumbers = entries.map((e) => e.cartela_number);
    const cartelas = await prisma.cartelaDefinition.findMany({
      where: { cartela_number: { in: cartelaNumbers } },
    });
    if (!cartelas.length) {
      console.log(`[WinDetection] CARTELA_NOT_FOUND player=${playerId} cartelaNumbers=${cartelaNumbers}`);
      return { valid: false, reason: 'CARTELA_NOT_FOUND' };
    }

    // 4. Fetch called numbers — prefer NCE's in-memory set to avoid a race where
    //    the client receives a number via WebSocket and immediately claims before
    //    the DB write for that number has been seen by a subsequent query.
    const nceCalledSet = nce.calledSets.get(roundId);
    let calledSet: Set<number>;
    if (nceCalledSet && nceCalledSet.size > 0) {
      calledSet = nceCalledSet;
    } else {
      const calledRows = await prisma.calledNumber.findMany({
        where: { round_id: roundId },
        orderBy: { sequence_index: 'asc' },
      });
      calledSet = new Set(calledRows.map((c) => c.number));
    }
    console.log(
      `[WinDetection] Checking player=${playerId} round=${roundId} cartelas=${cartelaNumbers} calledCount=${calledSet.size} source=${nceCalledSet ? 'nce-memory' : 'db'}`,
    );

    // 5. Check win using the round's actual winning_pattern
    const patterns = parseWinPatterns(round.winning_pattern ?? 'any_line');

    const findWinningCartela = (called: Set<number>): number | null => {
      for (const cartela of cartelas) {
        const grid = (cartela.grid as unknown[]).map((v, i) => (i === 12 ? 0 : typeof v === 'number' ? v : 0));
        const result = checkWin(grid, called, patterns);
        console.log(
          `[WinDetection] cartela=${cartela.cartela_number} patterns=${JSON.stringify(patterns)} won=${result.won} winLine=${JSON.stringify(result.winningLine)}`,
        );
        if (result.won) return cartela.cartela_number;
      }
      return null;
    };

    let winningCartelaNumber = findWinningCartela(calledSet);

    // Retry once with a fresh DB fetch if initial check failed and we used the in-memory set.
    // Guards against a narrow window where NCE stopped (cleared its cache) between the
    // claim arriving and this validation running.
    if (!winningCartelaNumber && nceCalledSet) {
      const calledRows = await prisma.calledNumber.findMany({
        where: { round_id: roundId },
        orderBy: { sequence_index: 'asc' },
      });
      const dbCalledSet = new Set(calledRows.map((c) => c.number));
      console.log(`[WinDetection] Retrying with DB calledCount=${dbCalledSet.size} player=${playerId}`);
      winningCartelaNumber = findWinningCartela(dbCalledSet);
    }

    if (!winningCartelaNumber) {
      return { valid: false, reason: 'NO_WINNING_LINE' };
    }

    // ── Accept the claim ─────────────────────────────────────────────────────

    if (existing) {
      // Window already open — add to winners set
      existing.winners.set(playerId, { cartelaNumber: winningCartelaNumber });
    } else {
      // Stop NCE immediately on first valid claim — no more numbers after a winner is found
      nce.stop(roundId);

      // Open a new claim window
      const windowMs = await getClaimWindowMs();
      const newState: ClaimWindowState = {
        winners: new Map([[playerId, { cartelaNumber: winningCartelaNumber }]]),
        closing: false,
        timer: setTimeout(() => {
          // distributeWinnings logs + rethrows; swallow here to avoid unhandled rejections
          // (distribution failures must not crash the process or reject the open claim window).
          void distributeWinnings(
            roundId,
            claimWindows.get(roundId)?.winners ?? new Map([[playerId, { cartelaNumber: winningCartelaNumber }]]),
          ).catch(() => {});
        }, windowMs),
      };
      claimWindows.set(roundId, newState);
    }

    return { valid: true };
  },
};

// Round Bonus Service
// After every completed round, one random registered cartela is selected as the bonus winner.
// That player receives their stake back (1 cartela price) credited to their main wallet.

import { TxType } from '@mada/shared';
import prisma from '../lib/prisma.js';
import { Prisma } from '@prisma/client';
import { getConfigBool } from '../lib/config-cache.js';

type OnRoundBonusCb = (
  roundId: string,
  payload: { playerId: string; username: string; cartelaNumber: number; bonusAmount: number },
) => void | Promise<void>;

let onRoundBonusCb: OnRoundBonusCb | undefined;

export const RoundBonusService = {
  setOnRoundBonus(cb: OnRoundBonusCb): void {
    onRoundBonusCb = cb;
  },
  /**
   * Award a bonus to a randomly selected cartela holder in the completed round.
   * The bonus amount equals the round stake (1 cartela price returned).
   * Idempotent — if a bonus winner already exists for this round, does nothing.
   *
   * @param roundId  The completed round ID
   */
  async awardRoundBonus(roundId: string): Promise<void> {
    try {
      await awardRoundBonusInternal(roundId);
    } catch (err) {
      // Never produce an unhandled rejection — this is called non-blocking.
      console.error(`[RoundBonus] Failed to award bonus for round ${roundId}:`, err);
    }
  },
};

async function awardRoundBonusInternal(roundId: string): Promise<void> {
    // Feature flag (admin-controlled): stop awarding when cartela bonus is disabled
    if (!(await getConfigBool('cartela_bonus_enabled', true))) return;

    // Guard: skip if bonus already awarded for this round
    const existing = await prisma.roundBonusWinner.findUnique({
      where: { round_id: roundId },
    });
    if (existing) return;

    // Fetch round stake and all non-watching entries in one query
    const round = await prisma.gameRound.findUnique({
      where: { id: roundId },
      select: {
        stake: true,
        round_entries: {
          where: { is_watching: false },
          select: { player_id: true, cartela_number: true },
        },
      },
    });

    if (!round || round.round_entries.length === 0) return;

    const stake = Math.round(Number(round.stake)); // integer birr
    if (stake <= 0) return;

    // Free cartela bonus is only awarded on stake-10 rounds with more than 10 players
    if (stake !== 10) return;

    const entries = round.round_entries;
    if (entries.length <= 10) return;
    const winnerEntry = entries[Math.floor(Math.random() * entries.length)]!;

    // Credit bonus and record winner atomically
    await prisma.$transaction(async (tx) => {
      // Double-check no concurrent winner was inserted
      const existing = await tx.roundBonusWinner.findUnique({ where: { round_id: roundId } });
      if (existing) return;

      // Find player's main wallet
      const walletRow = await tx.wallet.findFirst({
        where: { player_id: winnerEntry.player_id, type: 'main' as any },
        select: { id: true },
      });
      const walletId = walletRow?.id;
      if (!walletId) return;

      // Credit stake to main wallet
      await tx.wallet.update({
        where: { id: walletId },
        data: { balance: { increment: stake } },
      });

      await tx.transaction.create({
        data: {
          wallet_id: walletId,
          type: TxType.bonus,
          amount: stake,
          reference_id: roundId,
          note: `Round bonus — cartela #${winnerEntry.cartela_number}`,
        },
      });

      // Record the winner
      await tx.roundBonusWinner.create({
        data: {
          round_id: roundId,
          player_id: winnerEntry.player_id,
          cartela_number: winnerEntry.cartela_number,
          bonus_amount: stake,
        },
      });
    }, { timeout: 30_000 });

    console.log(
      `[RoundBonus] Round ${roundId}: bonus of ${stake} ETB awarded to player ${winnerEntry.player_id} (cartela #${winnerEntry.cartela_number})`,
    );

    // Broadcast bonus winner via WebSocket callback (non-blocking)
    if (onRoundBonusCb) {
      const player = await prisma.player.findUnique({
        where: { id: winnerEntry.player_id },
        select: { username: true },
      });
      void onRoundBonusCb(roundId, {
        playerId: winnerEntry.player_id,
        username: player?.username ?? 'Unknown',
        cartelaNumber: winnerEntry.cartela_number,
        bonusAmount: stake,
      });
    }
}

import { TxType, WalletType } from '@mada/shared';
import prisma from '../lib/prisma.js';

export interface RoundEntryForRefund {
  player_id: string;
  cartela_number: number;
}

export interface RoundRefundCredit {
  playerId: string;
  walletType: WalletType;
  amount: number;
  referenceId: string;
  note: string;
}

interface PaidComponents {
  play: number;
  main: number;
}

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Reconstruct play/main source amounts for refunds from immutable game_entry
 * ledger records. No stake is invented for unpaid entries. Refund amounts are
 * allocated per player across that player's cartelas, preserving total paid.
 */
export async function buildRoundRefundCredits(
  roundId: string,
  entries: RoundEntryForRefund[],
  stake: number,
  note: string,
): Promise<RoundRefundCredit[]> {
  if (entries.length === 0 || stake <= 0) return [];

  const paidRows = await prisma.transaction.findMany({
    where: { reference_id: roundId, type: TxType.game_entry },
    include: { wallet: { select: { player_id: true, type: true } } },
  });

  const paidByPlayer = new Map<string, PaidComponents>();
  for (const row of paidRows) {
    const playerId = row.wallet.player_id;
    const paid = paidByPlayer.get(playerId) ?? { play: 0, main: 0 };
    const amount = Number(row.amount);
    if (row.wallet.type === WalletType.play) paid.play += amount;
    if (row.wallet.type === WalletType.main) paid.main += amount;
    paidByPlayer.set(playerId, paid);
  }

  const entriesByPlayer = new Map<string, RoundEntryForRefund[]>();
  for (const entry of entries) {
    const list = entriesByPlayer.get(entry.player_id) ?? [];
    list.push(entry);
    entriesByPlayer.set(entry.player_id, list);
  }

  const refunds: RoundRefundCredit[] = [];
  for (const [playerId, playerEntries] of entriesByPlayer) {
    const paid = paidByPlayer.get(playerId) ?? { play: 0, main: 0 };
    let playRemaining = paid.play;
    let mainRemaining = paid.main;

    playerEntries.sort((a, b) => a.cartela_number - b.cartela_number);

    for (const _entry of playerEntries) {
      void _entry;
      let playAmount = Math.min(stake, playRemaining);
      playRemaining -= playAmount;
      const remaining = stake - playAmount;
      let mainAmount = Math.min(remaining, mainRemaining);
      mainRemaining -= mainAmount;

      // Only amounts actually debited from a wallet are restored. Rounding is
      // applied at output; no `remaining` stake is invented.
      playAmount = roundCents(playAmount);
      mainAmount = roundCents(mainAmount);

      if (playAmount > 0) {
        refunds.push({ playerId, walletType: WalletType.play, amount: playAmount, referenceId: roundId, note });
      }
      if (mainAmount > 0) {
        refunds.push({ playerId, walletType: WalletType.main, amount: mainAmount, referenceId: roundId, note });
      }
    }
  }

  return refunds;
}

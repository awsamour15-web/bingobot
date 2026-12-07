import type { PrismaClient } from '@prisma/client';

export const WELCOME_BONUS_ETB = 15;
export const WELCOME_BONUS_NOTE = 'Welcome bonus';

export type WelcomeBonusTx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

export function welcomeBonusReference(playerId: string): string {
  return `welcome_bonus_${playerId}`;
}

export function welcomeBonusPhoneReference(playerId: string): string {
  return `welcome_bonus_phone_${playerId}`;
}

/**
 * Check whether a wallet has already received the one-time newcomer bonus.
 * Both registration paths and legacy welcome-bonus records are recognized.
 */
export async function hasReceivedWelcomeBonus(
  tx: WelcomeBonusTx,
  playerId: string,
  playWalletId: string,
): Promise<boolean> {
  const existing = await tx.transaction.findFirst({
    where: {
      wallet_id: playWalletId,
      type: 'admin_credit',
      OR: [
        {
          reference_id: {
            in: [welcomeBonusReference(playerId), welcomeBonusPhoneReference(playerId)],
          },
        },
        { note: WELCOME_BONUS_NOTE },
        // Welcome credits recorded by the API registration path before markers were added.
        { amount: WELCOME_BONUS_ETB, reference_id: null, note: null },
      ],
    },
    select: { id: true },
  });

  return existing !== null;
}

/**
 * Credit the one-time newcomer bonus if no registration path has paid it yet.
 * Returns whether this call added the bonus.
 */
export async function creditWelcomeBonusOnce(
  tx: WelcomeBonusTx,
  playerId: string,
  playWalletId: string,
): Promise<boolean> {
  if (await hasReceivedWelcomeBonus(tx, playerId, playWalletId)) return false;

  await tx.wallet.update({
    where: { id: playWalletId },
    data: { balance: { increment: WELCOME_BONUS_ETB } },
  });
  await tx.transaction.create({
    data: {
      wallet_id: playWalletId,
      type: 'admin_credit',
      amount: WELCOME_BONUS_ETB,
      reference_id: welcomeBonusPhoneReference(playerId),
      note: WELCOME_BONUS_NOTE,
    },
  });

  return true;
}

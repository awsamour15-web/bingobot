import { TxType, WalletType } from '@mada/shared';
import prisma from '../lib/prisma.js';

export class InsufficientFundsError extends Error {
  constructor(
    public readonly walletId: string,
    public readonly balance: number,
    public readonly requested: number,
  ) {
    super(`Insufficient Funds! Need ${requested} Birr - you have ${balance} Birr.`);
    this.name = 'InsufficientFundsError';
  }
}

function assertValidAmount(amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Amount must be a positive finite number');
}

export const WalletService = {
  async debit(
    playerId: string,
    walletType: WalletType,
    amount: number,
    type: TxType,
    referenceId?: string,
    note?: string,
  ): Promise<void> {
    assertValidAmount(amount);
    await prisma.$transaction(
      async (tx) => {
        const wallet = await tx.wallet.findUniqueOrThrow({
          where: { player_id_type: { player_id: playerId, type: walletType } },
        });

        // Conditional UPDATE checks and decrements against the current DB value
        // atomically, preventing concurrent requests from overdrawing.
        const { count } = await tx.wallet.updateMany({
          where: { id: wallet.id, balance: { gte: amount } },
          data: { balance: { decrement: amount } },
        });
        if (count === 0) {
          const current = await tx.wallet.findUnique({ where: { id: wallet.id }, select: { balance: true } });
          const currentBalance = current ? parseFloat(current.balance.toString()) : 0;
          throw new InsufficientFundsError(wallet.id, currentBalance, amount);
        }

        await tx.transaction.create({
          data: {
            wallet_id: wallet.id,
            type,
            amount,
            reference_id: referenceId ?? null,
            note: note ?? null,
          },
        });
      },
      { timeout: 30_000 },
    );
  },

  async debitDual(playerId: string, amount: number, type: TxType, referenceId?: string, note?: string): Promise<void> {
    assertValidAmount(amount);
    await prisma.$transaction(
      async (tx) => {
        // Lock both wallet rows in stable order. Concurrent spenders cannot
        // observe the same balances and allocate the same funds twice.
        const wallets = await tx.$queryRaw<Array<{ id: string; type: string; balance: { toString(): string } }>>`
          SELECT id, type, balance
          FROM wallets
          WHERE player_id = ${playerId}
          ORDER BY id
          FOR UPDATE
        `;

        const playWallet = wallets.find((w) => w.type === 'play');
        const mainWallet = wallets.find((w) => w.type === 'main');
        if (!mainWallet) throw new Error('Main wallet not found');

        const playBalance = playWallet ? Number(playWallet.balance.toString()) : 0;
        const mainBalance = Number(mainWallet.balance.toString());

        if (playBalance + mainBalance < amount) {
          throw new InsufficientFundsError(mainWallet.id, playBalance + mainBalance, amount);
        }

        let remaining = amount;

        if (playWallet && playBalance > 0) {
          const fromPlay = Math.min(playBalance, remaining);
          await tx.wallet.update({
            where: { id: playWallet.id },
            data: { balance: { decrement: fromPlay } },
          });
          await tx.transaction.create({
            data: {
              wallet_id: playWallet.id,
              type,
              amount: fromPlay,
              reference_id: referenceId ?? null,
              note: note ? `${note} (play)` : null,
            },
          });
          remaining -= fromPlay;
        }

        if (remaining > 0) {
          await tx.wallet.update({
            where: { id: mainWallet.id },
            data: { balance: { decrement: remaining } },
          });
          await tx.transaction.create({
            data: {
              wallet_id: mainWallet.id,
              type,
              amount: remaining,
              reference_id: referenceId ?? null,
              note: note ? `${note} (main)` : null,
            },
          });
        }
      },
      { timeout: 30_000 },
    );
  },

  async credit(
    playerId: string,
    walletType: WalletType,
    amount: number,
    type: TxType,
    referenceId?: string,
    note?: string,
  ): Promise<void> {
    assertValidAmount(amount);
    await prisma.$transaction(
      async (tx) => {
        const wallet = await tx.wallet.findUniqueOrThrow({
          where: { player_id_type: { player_id: playerId, type: walletType } },
        });

        await tx.wallet.update({
          where: { id: wallet.id },
          data: { balance: { increment: amount } },
        });

        await tx.transaction.create({
          data: {
            wallet_id: wallet.id,
            type,
            amount,
            reference_id: referenceId ?? null,
            note: note ?? null,
          },
        });
        // The transaction ledger is append-only; never trim historical records.
      },
      { timeout: 30_000 },
    );
  },

  assertWithdrawable(walletType: WalletType): void {
    if (walletType === 'play') {
      throw new Error('Play wallet credits cannot be withdrawn');
    }
  },
};

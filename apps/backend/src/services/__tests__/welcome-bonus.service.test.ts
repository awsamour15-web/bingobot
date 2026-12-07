import { describe, expect, it, vi } from 'vitest';
import {
  WELCOME_BONUS_ETB,
  WELCOME_BONUS_NOTE,
  creditWelcomeBonusOnce,
  welcomeBonusPhoneReference,
  welcomeBonusReference,
  type WelcomeBonusTx,
} from '../welcome-bonus.service.js';

function mockTx(existingWelcomeBonus: { id: string } | null = null) {
  const findFirst = vi.fn().mockResolvedValue(existingWelcomeBonus);
  const walletUpdate = vi.fn().mockResolvedValue({});
  const transactionCreate = vi.fn().mockResolvedValue({});

  const tx = {
    transaction: { findFirst, create: transactionCreate },
    wallet: { update: walletUpdate },
  } as unknown as WelcomeBonusTx;

  return { tx, findFirst, walletUpdate, transactionCreate };
}

describe('welcome bonus', () => {
  it('credits a newcomer exactly 15 ETB once', async () => {
    const { tx, walletUpdate, transactionCreate } = mockTx();

    await expect(creditWelcomeBonusOnce(tx, 'player-1', 'wallet-1')).resolves.toBe(true);

    expect(WELCOME_BONUS_ETB).toBe(15);
    expect(walletUpdate).toHaveBeenCalledWith({
      where: { id: 'wallet-1' },
      data: { balance: { increment: 15 } },
    });
    expect(transactionCreate).toHaveBeenCalledWith({
      data: {
        wallet_id: 'wallet-1',
        type: 'admin_credit',
        amount: 15,
        reference_id: 'welcome_bonus_phone_player-1',
        note: WELCOME_BONUS_NOTE,
      },
    });
  });

  it('does not add another 15 ETB when API registration already paid the welcome bonus', async () => {
    const { tx, walletUpdate, transactionCreate } = mockTx({ id: 'existing-welcome' });

    await expect(creditWelcomeBonusOnce(tx, 'player-1', 'wallet-1')).resolves.toBe(false);

    expect(walletUpdate).not.toHaveBeenCalled();
    expect(transactionCreate).not.toHaveBeenCalled();
  });

  it('checks both API and phone registration markers plus legacy welcome records', async () => {
    const { tx, findFirst } = mockTx();

    await creditWelcomeBonusOnce(tx, 'player-1', 'wallet-1');

    const query = findFirst.mock.calls[0]?.[0] as {
      where: { OR: Array<Record<string, unknown>>; type: string; wallet_id: string };
    };
    expect(query.where.wallet_id).toBe('wallet-1');
    expect(query.where.type).toBe('admin_credit');
    expect(query.where.OR).toEqual(
      expect.arrayContaining([
        {
          reference_id: {
            in: [welcomeBonusReference('player-1'), welcomeBonusPhoneReference('player-1')],
          },
        },
        { note: WELCOME_BONUS_NOTE },
        { amount: WELCOME_BONUS_ETB, reference_id: null, note: null },
      ]),
    );
  });
});

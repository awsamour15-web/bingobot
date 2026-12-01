// Free cartela (round) bonus — admin feature flag `cartela_bonus_enabled`
// When disabled from the admin panel, no free-cartela bonus is awarded.

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const { getConfigBoolMock, prismaMock } = vi.hoisted(() => {
  const tx = {
    roundBonusWinner: { findUnique: vi.fn(), create: vi.fn() },
    wallet: { findFirst: vi.fn(), update: vi.fn() },
    transaction: { create: vi.fn() },
  };
  return {
    getConfigBoolMock: vi.fn(),
    prismaMock: {
      roundBonusWinner: { findUnique: vi.fn(), create: vi.fn() },
      gameRound: { findUnique: vi.fn() },
      wallet: { findFirst: vi.fn(), update: vi.fn() },
      transaction: { create: vi.fn() },
      player: { findUnique: vi.fn() },
      $transaction: vi.fn(async (cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
      __tx: tx,
    },
  };
});

vi.mock('../lib/config-cache.js', () => ({ getConfigBool: getConfigBoolMock }));
vi.mock('../lib/prisma.js', () => ({ default: prismaMock }));

import { RoundBonusService } from '../services/round-bonus.service.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeEntries(n: number) {
  return Array.from({ length: n }, (_, i) => ({ player_id: `p${i}`, cartela_number: i + 1 }));
}

function setupEligibleRound() {
  prismaMock.roundBonusWinner.findUnique.mockResolvedValue(null);
  prismaMock.gameRound.findUnique.mockResolvedValue({ stake: 10, round_entries: makeEntries(11) });
  const tx = (prismaMock as unknown as { __tx: any }).__tx;
  tx.roundBonusWinner.findUnique.mockResolvedValue(null);
  tx.wallet.findFirst.mockResolvedValue({ id: 'wallet-1' });
  tx.wallet.update.mockResolvedValue({});
  tx.transaction.create.mockResolvedValue({});
  tx.roundBonusWinner.create.mockResolvedValue({});
  prismaMock.player.findUnique.mockResolvedValue({ username: 'winner' });
}

beforeEach(() => {
  vi.clearAllMocks();
  setupEligibleRound();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('RoundBonusService — free cartela bonus admin toggle', () => {
  it('does NOT award a free cartela bonus when cartela_bonus_enabled is false', async () => {
    getConfigBoolMock.mockResolvedValue(false);

    await RoundBonusService.awardRoundBonus('round-1');

    expect(getConfigBoolMock).toHaveBeenCalledWith('cartela_bonus_enabled', true);
    expect(prismaMock.roundBonusWinner.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.gameRound.findUnique).not.toHaveBeenCalled();
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    const tx = (prismaMock as unknown as { __tx: any }).__tx;
    expect(tx.wallet.update).not.toHaveBeenCalled();
    expect(tx.roundBonusWinner.create).not.toHaveBeenCalled();
  });

  it('awards a free cartela bonus (stake returned) when cartela_bonus_enabled is true', async () => {
    getConfigBoolMock.mockResolvedValue(true);

    await RoundBonusService.awardRoundBonus('round-1');

    expect(getConfigBoolMock).toHaveBeenCalledWith('cartela_bonus_enabled', true);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    const tx = (prismaMock as unknown as { __tx: any }).__tx;
    expect(tx.wallet.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'wallet-1' }, data: { balance: { increment: 10 } } }),
    );
    expect(tx.transaction.create).toHaveBeenCalledTimes(1);
    expect(tx.roundBonusWinner.create).toHaveBeenCalledTimes(1);
  });

  it('re-checks the flag on every round (toggle takes effect immediately)', async () => {
    getConfigBoolMock.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await RoundBonusService.awardRoundBonus('round-1');
    await RoundBonusService.awardRoundBonus('round-2');

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1); // only first round awarded
  });
});

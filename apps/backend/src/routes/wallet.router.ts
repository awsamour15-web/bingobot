// Wallet endpoints — transaction history, deposit, withdraw
// Requirements: 6.2, 6.3, 6.4, 6.5, 6.6, 8.3

function hasCouponNote(note: string | null, code: string): boolean {
  if (!note) return false;
  const marker = `COUPON:${code}`;
  if (note === marker) return true;
  const suffix = note.slice(marker.length, marker.length + 1);
  return note.startsWith(marker) && (suffix === ' ' || suffix === '—' || suffix === '-' || suffix === ':');
}

import { Router, type Request, type Response, type Router as RouterType } from 'express';
import rateLimit from 'express-rate-limit';
import { TxType, WalletType } from '@mada/shared';
import prisma from '../lib/prisma.js';
import { jwtAuthMiddleware } from '../middleware/jwt-auth.middleware.js';
import { getPaymentGateway } from '../services/payment.service.js';
import { WalletService, InsufficientFundsError } from '../services/wallet.service.js';
import { getConfigOrDefault, getConfigBool } from '../lib/config-cache.js';
import { processDepositClaim, validateDepositReceipt } from '../bot/index.js';
import type { TransactionListItem, PaginatedResponse } from '@mada/shared';

const router: RouterType = Router();

router.use(jwtAuthMiddleware);

// ─── Rate limiter — 3 req/min per player for deposit ─────────────────────────

const depositRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 3,
  keyGenerator: (req: Request) => req.player?.playerId ?? req.ip ?? 'unknown',
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many deposit requests. Please try again in a minute.',
    });
  },
});

// ─── Rate limiter — 3 req/10min per player for withdrawals ───────────────────

const withdrawRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 3,
  keyGenerator: (req: Request) => req.player?.playerId ?? req.ip ?? 'unknown',
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many withdrawal requests. Please try again later.',
    });
  },
});

// ─── Rate limiter — 5 attempts/15min per player for coupon redemption ────────

const couponRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: (req: Request) => req.player?.playerId ?? req.ip ?? 'unknown',
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req: Request, res: Response) => {
    res.status(429).json({
      error: 'TOO_MANY_REQUESTS',
      message: 'Too many coupon attempts. Please try again later.',
    });
  },
});

// ─── GET /api/wallet/deposit-total ───────────────────────────────────────────
// Returns the sum of all confirmed deposits for the player.

router.get('/deposit-total', async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const wallets = await prisma.wallet.findMany({
    where: { player_id: playerId },
    select: { id: true },
  });
  const walletIds = wallets.map((w) => w.id);
  const agg = await prisma.transaction.aggregate({
    where: { wallet_id: { in: walletIds }, type: TxType.deposit },
    _sum: { amount: true },
  });
  res.json({ total: Number(agg._sum.amount ?? 0) });
});

// ─── GET /api/wallet/transactions ────────────────────────────────────────────

router.get('/transactions', async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const query = req.query as Record<string, string | undefined>;

  const page = Math.max(1, parseInt(query['page'] ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(query['pageSize'] ?? '20', 10) || 20));
  const skip = (page - 1) * pageSize;

  // Fetch both wallets for the player
  const wallets = await prisma.wallet.findMany({
    where: { player_id: playerId },
    select: { id: true, type: true },
  });

  const walletIds = wallets.map((w) => w.id);
  const walletTypeMap = new Map(wallets.map((w) => [w.id, w.type]));

  const [transactions, total] = await Promise.all([
    prisma.transaction.findMany({
      where: { wallet_id: { in: walletIds } },
      orderBy: { created_at: 'desc' },
      skip,
      take: pageSize,
    }),
    prisma.transaction.count({ where: { wallet_id: { in: walletIds } } }),
  ]);

  const items: TransactionListItem[] = transactions
    .filter((tx) => walletTypeMap.has(tx.wallet_id))
    .map((tx) => ({
      id: tx.id,
      type: tx.type,
      amount: Number(tx.amount ?? 0),
      walletType: walletTypeMap.get(tx.wallet_id)!,
      note: tx.note ?? undefined,
      reference_id: tx.reference_id ?? undefined,
      created_at: tx.created_at.toISOString(),
    }));

  const response: PaginatedResponse<TransactionListItem> = {
    items,
    total,
    page,
    pageSize,
  };

  res.status(200).json(response);
});

// ─── POST /api/wallet/deposit ─────────────────────────────────────────────────

router.post('/deposit', depositRateLimit, async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const { amount } = req.body as { amount?: number };

  if (typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({
      error: 'INVALID_AMOUNT',
      message: 'amount must be a positive number',
    });
    return;
  }

  try {
    const gateway = getPaymentGateway();
    const { checkoutUrl } = await gateway.initiateDeposit(playerId, amount);
    res.status(200).json({ checkoutUrl });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Payment gateway error';
    res.status(502).json({ error: 'PAYMENT_GATEWAY_ERROR', message });
  }
});

router.get('/deposit/accounts', async (_req: Request, res: Response): Promise<void> => {
  const accounts = await prisma.depositAccount.findMany({
    where: { is_active: true },
    orderBy: { created_at: 'desc' },
  });

  if (accounts.length > 0) {
    res.json({
      accounts: accounts.map((a) => ({ phone: a.phone, name: a.name, bank: (a as any).bank ?? 'telebirr' })),
    });
    return;
  }

  const [telebirrNumber, receiverName] = await Promise.all([
    getConfigOrDefault('deposit_telebirr_number', ''),
    getConfigOrDefault('deposit_receiver_name', 'Telebirr'),
  ]);

  res.json({
    accounts: telebirrNumber ? [{ phone: telebirrNumber, name: receiverName }] : [],
  });
});

router.post('/deposit/manual', async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const { amount, receipt } = req.body as { amount?: number; receipt?: string };

  if (typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({ error: 'INVALID_AMOUNT', message: 'amount must be a positive number' });
    return;
  }

  if (amount < 50) {
    res.status(422).json({ error: 'BELOW_MINIMUM', message: 'Minimum deposit amount is ETB 50' });
    return;
  }

  if (typeof receipt !== 'string' || receipt.trim() === '') {
    res.status(400).json({ error: 'RECEIPT_REQUIRED', message: 'receipt message is required' });
    return;
  }

  const accounts = await prisma.depositAccount.findMany({
    where: { is_active: true },
    orderBy: { created_at: 'desc' },
  });

  const selectedAccount = accounts.length > 0 ? accounts[Math.floor(Math.random() * accounts.length)] : null;

  const validation = validateDepositReceipt({
    receipt,
    expectedAmount: amount,
    accountPhone: selectedAccount?.phone ?? null,
    accountName: selectedAccount?.name ?? null,
  });

  if (!validation.ok) {
    const messageMap = {
      NO_RECEIPT:
        'We could not read a valid transaction receipt from your message. Please paste the full SMS from Telebirr or CBE Birr.',
      PHONE_MISMATCH:
        'The receipt does not match the configured deposit account. Please paste the correct transfer SMS.',
      NAME_MISMATCH: 'The receiver name does not match the configured account. Please paste the correct transfer SMS.',
      AMOUNT_MISMATCH: `The receipt amount does not match your entered amount (${amount} ETB).`,
    } as const;

    res.status(422).json({
      error: validation.reason,
      message: messageMap[validation.reason],
    });
    return;
  }

  // ── Ensure a PendingDeposit record exists for this tx ───────────────────
  // Primary path: the SMS webhook (httpSMS) will auto-claim this deposit when
  // Telebirr delivers the "you received" SMS to the settlement phone.
  // Fallback: if the webhook never fires, admin can approve manually from the panel.
  let existing = await prisma.pendingDeposit.findUnique({ where: { tx_number: validation.txNumber } });

  if (!existing) {
    try {
      existing = await prisma.pendingDeposit.create({
        data: {
          tx_number: validation.txNumber,
          amount,
          status: 'pending',
          player_id: playerId,
        },
      });
    } catch {
      // Race condition — already created, fetch it
      existing = await prisma.pendingDeposit.findUnique({ where: { tx_number: validation.txNumber } });
    }
  }

  if (existing?.status === 'claimed') {
    res.status(409).json({ error: 'CLAIMED', message: 'This transaction has already been claimed.' });
    return;
  }

  if (existing?.status === 'cancelled') {
    res.status(409).json({ error: 'CANCELLED', message: 'This transaction was cancelled. Please contact support.' });
    return;
  }

  // Link this player to the deposit if admin pre-created it without one
  if (existing && !existing.player_id) {
    await prisma.pendingDeposit.update({
      where: { id: existing.id },
      data: { player_id: playerId },
    });
  }

  // ── Try to auto-claim immediately ─────────────────────────────────────────
  // Works when the SMS webhook has already fired and credited the deposit,
  // or for deposits where immediate auto-approval is safe (≤50 ETB).
  // For larger deposits the webhook will pick it up asynchronously.
  const result = await processDepositClaim(playerId, validation.txNumber, {
    rawSms: receipt,
    amountParsed: validation.amount,
    source: 'bot',
  });

  if (result.success) {
    const bonusMsg = result.bonusAmount ? ` +${result.bonusAmount} ETB deposit bonus added!` : '';
    res.status(200).json({
      success: true,
      amount: result.amount,
      bonusAmount: result.bonusAmount ?? 0,
      txNumber: validation.txNumber,
      message: `✅ Your deposit of ${result.amount} ETB is approved.${bonusMsg}`,
    });
    return;
  }

  // CLAIMED / CANCELLED — terminal states
  if (result.reason === 'CLAIMED') {
    res.status(409).json({ error: 'CLAIMED', message: 'This transaction has already been claimed.' });
    return;
  }
  if (result.reason === 'CANCELLED') {
    res.status(409).json({ error: 'CANCELLED', message: 'This transaction was cancelled. Please contact support.' });
    return;
  }

  // NOT_FOUND means the deposit is pending but processDepositClaim couldn't resolve it yet
  // (e.g. status just became pending from a concurrent request). The SMS webhook will
  // auto-claim it when the Telebirr SMS arrives. Admin approval is the backup.
  res.status(202).json({
    success: true,
    pending_approval: true,
    amount,
    txNumber: validation.txNumber,
    message: `⏳ Processing your deposit of ${amount} ETB. It will be confirmed automatically once your SMS is received. If not credited within a few minutes, admin will approve it shortly.`,
  });
});

// ─── POST /api/wallet/deposit/webhook ────────────────────────────────────────
// Placeholder webhook — called by the payment gateway after a successful deposit.
// Protected by PAYMENT_WEBHOOK_SECRET header check.

router.post('/deposit/webhook', async (req: Request, res: Response): Promise<void> => {
  const webhookSecret = process.env['PAYMENT_WEBHOOK_SECRET'];
  const providedSecret = req.headers['x-webhook-secret'] as string | undefined;

  // Secret must always be configured — reject if missing to prevent open endpoint
  if (!webhookSecret) {
    res.status(503).json({ error: 'NOT_CONFIGURED', message: 'Webhook endpoint not configured' });
    return;
  }

  if (providedSecret !== webhookSecret) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid webhook secret' });
    return;
  }

  // Expected body shape: { playerId, amount, txRef }
  const { playerId, amount, txRef } = req.body as {
    playerId?: string;
    amount?: number;
    txRef?: string;
  };

  if (!playerId || typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({ error: 'INVALID_PAYLOAD', message: 'playerId and positive amount are required' });
    return;
  }

  try {
    await WalletService.credit(
      playerId,
      WalletType.play,
      amount,
      TxType.deposit,
      txRef ?? undefined,
      'Deposit via payment gateway',
    );
    res.status(200).json({ success: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Credit failed';
    res.status(500).json({ error: 'CREDIT_FAILED', message });
  }
});

// ─── GET /api/wallet/pending ─────────────────────────────────────────────────
// Returns the player's own pending (and recent) deposits and withdrawals

router.get('/pending', async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;

  const [deposits, withdrawals] = await Promise.all([
    prisma.pendingDeposit.findMany({
      where: { player_id: playerId },
      orderBy: { created_at: 'desc' },
      take: 20,
      select: { id: true, amount: true, status: true, created_at: true, tx_number: true },
    }),
    prisma.pendingWithdrawal.findMany({
      where: { player_id: playerId },
      orderBy: { created_at: 'desc' },
      take: 20,
      select: { id: true, amount: true, status: true, created_at: true, phone: true },
    }),
  ]);

  res.json({
    deposits: deposits.map((d) => ({
      id: d.id,
      type: 'deposit' as const,
      amount: Number(d.amount),
      status: d.status,
      tx_number: d.tx_number,
      created_at: d.created_at.toISOString(),
    })),
    withdrawals: withdrawals.map((w) => ({
      id: w.id,
      type: 'withdrawal' as const,
      amount: Number(w.amount),
      status: w.status,
      phone: w.phone,
      created_at: w.created_at.toISOString(),
    })),
  });
});

// ─── POST /api/wallet/withdraw ────────────────────────────────────────────────

router.post('/withdraw', withdrawRateLimit, async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const { amount, phone } = req.body as { amount?: number; phone?: string };

  if (typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({
      error: 'INVALID_AMOUNT',
      message: 'amount must be a positive number',
    });
    return;
  }

  if (amount < 200) {
    res.status(422).json({
      error: 'BELOW_MINIMUM',
      message: 'Minimum withdrawal amount is ETB 200',
    });
    return;
  }

  if (!phone || typeof phone !== 'string' || phone.trim() === '') {
    res.status(400).json({
      error: 'PHONE_REQUIRED',
      message: 'Phone number is required for withdrawal',
    });
    return;
  }

  // Validate Ethiopian phone number format: 09xxxxxxxx or 07xxxxxxxx (10 digits)
  const normalizedPhone = phone.trim();
  if (!/^(09|07)\d{8}$/.test(normalizedPhone)) {
    res.status(400).json({
      error: 'INVALID_PHONE',
      message: 'Phone number must be a valid Ethiopian number (e.g. 09xxxxxxxx or 07xxxxxxxx)',
    });
    return;
  }

  // ── Require at least one real deposit before allowing withdrawal ─────────
  const playerWallets = await prisma.wallet.findMany({
    where: { player_id: playerId },
    select: { id: true },
  });
  const walletIds = playerWallets.map((w) => w.id);
  const firstDeposit = await prisma.transaction.findFirst({
    where: { wallet_id: { in: walletIds }, type: TxType.deposit },
    select: { id: true },
  });
  if (!firstDeposit) {
    res.status(403).json({
      error: 'NO_DEPOSIT',
      message: 'ገንዘብ ለማውጣት አስቀድመው ቢያንስ አንድ ዲፖዚት ማድረግ አለብዎ። / You must make at least one deposit before withdrawing.',
    });
    return;
  }

  // Require a minimum of 100 ETB in total deposits before allowing withdrawal
  const totalDepositAgg = await prisma.transaction.aggregate({
    where: { wallet_id: { in: walletIds }, type: TxType.deposit },
    _sum: { amount: true },
  });
  const totalDeposited = Number(totalDepositAgg._sum.amount ?? 0);
  if (totalDeposited < 100) {
    res.status(403).json({
      error: 'INSUFFICIENT_DEPOSIT',
      message: `ገንዘብ ለማውጣት ቢያንስ 100 ብር ዲፖዚት ማድረግ አለብዎ። / You need a minimum total deposit of ETB 100 to withdraw. You have deposited ETB ${totalDeposited.toFixed(0)} so far.`,
    });
    return;
  }

  try {
    // Debit atomically at request time — prevents double-spend across concurrent requests
    await WalletService.debit(
      playerId,
      WalletType.main,
      amount,
      TxType.withdrawal,
      undefined,
      `PENDING: Awaiting admin approval — phone: ${normalizedPhone}`,
    );

    // Create a pendingWithdrawal record so the admin panel can see and process it
    await prisma.pendingWithdrawal.create({
      data: {
        player_id: playerId,
        amount,
        phone: normalizedPhone,
        status: 'pending',
      },
    });

    res.status(200).json({
      success: true,
      message: 'Withdrawal request submitted for approval',
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'InsufficientFundsError') {
      res.status(422).json({ error: 'INSUFFICIENT_BALANCE', message: err.message });
      return;
    }
    const message = err instanceof Error ? err.message : 'Withdrawal request failed';
    res.status(500).json({ error: 'WITHDRAW_FAILED', message });
  }
});

// ─── POST /api/wallet/redeem-coupon ──────────────────────────────────────────
// Simple promo code redemption. Codes are stored as system settings in DB or
// env-defined. Currently supports env-defined codes for a fast rollout.

router.post('/redeem-coupon', couponRateLimit, async (req: Request, res: Response): Promise<void> => {
  const playerId = req.player!.playerId;
  const { code } = req.body as { code?: string };

  if (!code || typeof code !== 'string' || code.trim() === '') {
    res.status(400).json({ error: 'INVALID_CODE', message: 'Coupon code is required' });
    return;
  }

  const normalizedCode = code.trim().toUpperCase();

  // Load active coupon definitions from DB (SystemSetting table)
  let coupons: Array<{ code: string; amount: number; maxUses: number | null }> = [];
  try {
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'active_coupons' } });
    if (setting?.value) {
      coupons = JSON.parse(setting.value) as typeof coupons;
    }
  } catch {
    // ignore parse errors — no coupons available
  }

  const coupon = coupons.find((c: any) => c.code === normalizedCode);
  if (!coupon) {
    res.status(404).json({ error: 'COUPON_NOT_FOUND', message: 'Invalid or expired coupon code' });
    return;
  }

  // Check if the coupon is scheduled to activate in the future
  const activeFrom = (coupon as any).active_from as string | undefined;
  if (activeFrom && new Date(activeFrom) > new Date()) {
    res.status(404).json({ error: 'COUPON_NOT_FOUND', message: 'Invalid or expired coupon code' });
    return;
  }

  // Check if player already redeemed this code
  const wallets = await prisma.wallet.findMany({ where: { player_id: playerId }, select: { id: true } });
  const walletIds = wallets.map((w) => w.id);

  const alreadyUsedCandidates = await prisma.transaction.findMany({
    where: {
      wallet_id: { in: walletIds },
      type: TxType.bonus,
      note: { contains: `COUPON:${normalizedCode}` },
    },
    select: { note: true },
  });
  if (alreadyUsedCandidates.some((tx) => hasCouponNote(tx.note, normalizedCode))) {
    res.status(409).json({ error: 'ALREADY_REDEEMED', message: 'You have already used this coupon' });
    return;
  }

  // Check global usage count if maxUses is set
  if (coupon.maxUses !== null) {
    const globalUseCandidates = await prisma.transaction.findMany({
      where: {
        type: TxType.bonus,
        note: { contains: `COUPON:${normalizedCode}` },
      },
      select: { note: true },
    });
    const globalUses = globalUseCandidates.filter((tx) => hasCouponNote(tx.note, normalizedCode)).length;
    if (globalUses >= coupon.maxUses) {
      res.status(410).json({ error: 'COUPON_EXHAUSTED', message: 'This coupon has reached its maximum uses' });
      return;
    }
  }

  // ── Claim requirements check ─────────────────────────────────────────────
  // If this coupon has claimRequirements, the player must satisfy them before redeeming.
  type CouponFull = typeof coupon & {
    claimRequirements?: {
      minDepositToday?: number;
      minTotalDeposit?: number;
      minGamesToday?: number;
      minInvitations?: number;
    };
  };
  const reqs = (coupon as CouponFull).claimRequirements;
  if (reqs && Object.keys(reqs).length > 0) {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    // minDepositToday
    if (reqs.minDepositToday && reqs.minDepositToday > 0) {
      const todayDepAgg = await prisma.transaction.aggregate({
        where: { wallet_id: { in: walletIds }, type: TxType.deposit, created_at: { gte: todayStart } },
        _sum: { amount: true },
      });
      const depositedToday = Number(todayDepAgg._sum.amount ?? 0);
      if (depositedToday < reqs.minDepositToday) {
        res.status(403).json({
          error: 'CLAIM_REQUIREMENT_NOT_MET',
          message: `You must deposit at least ETB ${reqs.minDepositToday} today to claim this coupon. You have deposited ETB ${depositedToday.toFixed(0)} today.`,
        });
        return;
      }
    }

    // minTotalDeposit
    if (reqs.minTotalDeposit && reqs.minTotalDeposit > 0) {
      const totalDepAgg = await prisma.transaction.aggregate({
        where: { wallet_id: { in: walletIds }, type: TxType.deposit },
        _sum: { amount: true },
      });
      const totalDeposited = Number(totalDepAgg._sum.amount ?? 0);
      if (totalDeposited < reqs.minTotalDeposit) {
        res.status(403).json({
          error: 'CLAIM_REQUIREMENT_NOT_MET',
          message: `You must have deposited a total of at least ETB ${reqs.minTotalDeposit} to claim this coupon. You have deposited ETB ${totalDeposited.toFixed(0)} so far.`,
        });
        return;
      }
    }

    // minGamesToday
    if (reqs.minGamesToday && reqs.minGamesToday > 0) {
      const bingoToday = await prisma.roundEntry.count({
        where: { player_id: playerId, joined_at: { gte: todayStart } },
      });
      const gamesToday = bingoToday;
      if (gamesToday < reqs.minGamesToday) {
        res.status(403).json({
          error: 'CLAIM_REQUIREMENT_NOT_MET',
          message: `You must play at least ${reqs.minGamesToday} game${reqs.minGamesToday !== 1 ? 's' : ''} today to claim this coupon. You have played ${gamesToday} today.`,
        });
        return;
      }
    }

    // minInvitations
    if (reqs.minInvitations && reqs.minInvitations > 0) {
      const inviteCount = await prisma.player.count({ where: { referrer_id: playerId } });
      if (inviteCount < reqs.minInvitations) {
        res.status(403).json({
          error: 'CLAIM_REQUIREMENT_NOT_MET',
          message: `You must invite at least ${reqs.minInvitations} friend${reqs.minInvitations !== 1 ? 's' : ''} to claim this coupon. You have invited ${inviteCount} so far.`,
        });
        return;
      }
    }
  }

  const targetWallet = (coupon as any).wallet === 'main' ? WalletType.main : WalletType.play;
  const walletLabel = targetWallet === WalletType.main ? 'main' : 'play';

  try {
    await WalletService.credit(
      playerId,
      targetWallet,
      coupon.amount,
      TxType.bonus,
      undefined,
      `COUPON:${normalizedCode} — promo credit`,
    );
    res.status(200).json({
      success: true,
      amount: coupon.amount,
      message: `🎁 ${coupon.amount} ETB bonus added to your ${walletLabel} wallet!`,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Redemption failed';
    res.status(500).json({ error: 'REDEEM_FAILED', message });
  }
});

// ─── GET /api/wallet/available-coupons ───────────────────────────────────────
// Returns coupons the current player has NOT yet redeemed and that aren't exhausted.

router.get('/available-coupons', async (req: Request, res: Response): Promise<void> => {
  try {
    const playerId = req.player!.playerId;
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'active_coupons' } });
    if (!setting?.value) {
      res.json([]);
      return;
    }

    type CouponDef = { code: string; amount: number; wallet: string; maxUses: number | null; description: string };
    const coupons: CouponDef[] = JSON.parse(setting.value);

    // Get player's wallets to check personal redemption history
    const wallets = await prisma.wallet.findMany({ where: { player_id: playerId }, select: { id: true } });
    const walletIds = wallets.map((w) => w.id);

    const results = await Promise.all(
      coupons.map(async (c) => {
        // Check if this player already redeemed it
        const alreadyUsedCandidates =
          walletIds.length > 0
            ? await prisma.transaction.findMany({
                where: { wallet_id: { in: walletIds }, type: TxType.bonus, note: { contains: `COUPON:${c.code}` } },
                select: { note: true },
              })
            : [];
        const alreadyUsed = alreadyUsedCandidates.some((tx) => hasCouponNote(tx.note, c.code));
        if (alreadyUsed) return null;

        if (c.maxUses === null) return { ...c, usedCount: 0, exhausted: false };
        const globalUseCandidates = await prisma.transaction.findMany({
          where: { type: TxType.bonus, note: { contains: `COUPON:${c.code}` } },
          select: { note: true },
        });
        const usedCount = globalUseCandidates.filter((tx) => hasCouponNote(tx.note, c.code)).length;
        return { ...c, usedCount, exhausted: usedCount >= c.maxUses };
      }),
    );

    res.json(
      results
        .filter((c): c is NonNullable<typeof c> => c !== null && !c.exhausted)
        .map(({ code, amount, wallet, description, maxUses, usedCount }) => ({
          code,
          amount,
          wallet,
          description,
          remaining: maxUses === null ? null : maxUses - usedCount,
        })),
    );
  } catch {
    res.json([]);
  }
});

// ─── Daily Spin ───────────────────────────────────────────────────────────────
// RTP-based prize wheel. Target RTP ≈ 80%.
// 80% of spins land on 5 or 10 ETB; remaining 20% hit higher prizes.
// Prize is determined server-side to prevent manipulation.
// One spin per calendar day (UTC+3). Claims tracked in SystemSetting "daily_spin_claims".

// Prize table: always 5 ETB
const SPIN_PRIZE_TABLE = [
  { amount: 5, weight: 100 }, // 100% chance
] as const;

// Total weight must equal 100
const TOTAL_WEIGHT = SPIN_PRIZE_TABLE.reduce((s, p) => s + p.weight, 0); // 100

function pickSpinPrize(): number {
  const rand = Math.random() * TOTAL_WEIGHT;
  let cumulative = 0;
  for (const p of SPIN_PRIZE_TABLE) {
    cumulative += p.weight;
    if (rand < cumulative) return p.amount;
  }
  return SPIN_PRIZE_TABLE[0].amount; // fallback
}

function getTodayUtc3(): string {
  return new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// GET /api/wallet/daily-spin/status — can the player spin today?
router.get('/daily-spin/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const playerId = req.player!.playerId;
    const today = getTodayUtc3();

    const spinEnabled = await getConfigBool('spin_enabled', true);
    const setting = await prisma.systemSetting.findUnique({ where: { key: 'daily_spin_claims' } });

    let claims: Record<string, string> = {};
    try {
      claims = setting?.value ? JSON.parse(setting.value) : {};
    } catch {
      /* empty */
    }

    // Return the prize table so the frontend can display all possible prizes on the wheel
    const canSpin = spinEnabled && claims[playerId] !== today;
    res.json({
      canSpin,
      spinEnabled,
      lastSpinDate: claims[playerId] ?? null,
      // Dummy prize for status — actual prize is decided at claim time
      prize: { label: '?', amount: 0 },
      prizeTable: SPIN_PRIZE_TABLE.map((p) => ({ amount: p.amount, weight: p.weight })),
    });
  } catch (err) {
    console.error('[DailySpin] status error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Could not load spin status' });
  }
});

// POST /api/wallet/daily-spin/claim — pick prize via RTP, credit, and record claim
router.post('/daily-spin/claim', async (req: Request, res: Response): Promise<void> => {
  try {
    await claimDailySpin(req, res);
  } catch (err) {
    console.error('[DailySpin] claim error:', err);
    if (!res.headersSent) res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Spin failed. Try again.' });
  }
});

async function claimDailySpin(req: Request, res: Response): Promise<void> {
  const playerId = req.player!.playerId;
  const today = getTodayUtc3();

  const spinEnabled = await getConfigBool('spin_enabled', true);
  if (!spinEnabled) {
    res.status(403).json({ error: 'FEATURE_DISABLED', message: 'Daily spin is disabled by the admin.' });
    return;
  }

  const setting = await prisma.systemSetting.findUnique({ where: { key: 'daily_spin_claims' } });

  let claims: Record<string, string> = {};
  try {
    claims = setting?.value ? JSON.parse(setting.value) : {};
  } catch {
    /* empty */
  }

  if (claims[playerId] === today) {
    res.status(409).json({ error: 'ALREADY_CLAIMED', message: 'You already spun today. Come back tomorrow!' });
    return;
  }

  // Server-side RTP prize selection
  const amount = pickSpinPrize();

  try {
    await WalletService.credit(
      playerId,
      WalletType.play,
      amount,
      TxType.bonus,
      undefined,
      `DAILY_SPIN — ${today} — ${amount} ETB`,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Credit failed';
    res.status(500).json({ error: 'CREDIT_FAILED', message });
    return;
  }

  // Persist claim — keep map lean (max 5000 entries)
  claims[playerId] = today;
  const keys = Object.keys(claims);
  if (keys.length > 5000) {
    for (const k of keys.slice(0, 500)) delete claims[k];
  }

  await prisma.systemSetting.upsert({
    where: { key: 'daily_spin_claims' },
    update: { value: JSON.stringify(claims) },
    create: { key: 'daily_spin_claims', value: JSON.stringify(claims) },
  });

  res.json({ success: true, prize: { label: `${amount} ETB`, amount } });
}

export default router;

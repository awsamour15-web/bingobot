// Coupon Scheduler Service
// Reads coupon_schedules from SystemSetting and broadcasts coupon announcements
// to Telegram groups/channels at the scheduled time.

import prisma from '../lib/prisma.js';
import { bot } from '../bot/index.js';

export interface CouponSchedule {
  id: string;
  coupon_code: string;
  coupon_amount: number;
  coupon_description: string;
  target_ids: string[]; // Telegram channel/group IDs or '__bot_broadcast__'
  send_at: string; // ISO string
  sent: boolean;
  auto_activate?: boolean; // if true, activate the coupon in active_coupons when the schedule fires
}

const SETTING_KEY = 'coupon_schedules';
const CHECK_INTERVAL_MS = 30_000;

async function loadSchedules(): Promise<CouponSchedule[]> {
  const row = await prisma.systemSetting.findUnique({ where: { key: SETTING_KEY } });
  if (!row?.value) return [];
  try {
    return JSON.parse(row.value) as CouponSchedule[];
  } catch {
    return [];
  }
}

async function saveSchedules(schedules: CouponSchedule[]): Promise<void> {
  await prisma.systemSetting.upsert({
    where: { key: SETTING_KEY },
    update: { value: JSON.stringify(schedules) },
    create: { key: SETTING_KEY, value: JSON.stringify(schedules) },
  });
}

async function sendCouponAnnouncement(schedule: CouponSchedule): Promise<void> {
  if (!bot) return;

  const botUsername = process.env['BOT_USERNAME'] ?? 'MadaBingoBot';
  const playLink = `https://t.me/${botUsername}`;

  const text =
    `🎁 *SPECIAL BONUS ALERT!* 🎁\n\n` +
    `💰 Get *${schedule.coupon_amount} ETB* FREE!\n\n` +
    `🎟️ Coupon Code: \`${schedule.coupon_code}\`${schedule.coupon_description ? `\n\n📝 ${schedule.coupon_description}` : ''}\n\n` +
    `⚡ Open Mada Bingo and enter this code in the game lobby to claim your bonus!\n\n` +
    `🎮 ${playLink}\n\nGood luck and have fun playing!`;

  // Resolve targets — if __bot_broadcast__ send to all players
  const chatIds: string[] = [];
  for (const t of schedule.target_ids) {
    if (t === '__bot_broadcast__') {
      let cursor: string | undefined;
      while (true) {
        const players = await prisma.player.findMany({
          where: { is_suspended: false },
          select: { telegram_id: true, id: true },
          take: 500,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          orderBy: { id: 'asc' },
        });
        if (players.length === 0) break;
        for (const p of players) {
          if (p.telegram_id != null) chatIds.push(String(p.telegram_id));
        }
        if (players.length < 500) break;
        cursor = players[players.length - 1]!.id;
      }
    } else {
      chatIds.push(t);
    }
  }

  for (const chatId of chatIds) {
    try {
      await bot.api.sendMessage(chatId, text, {
        parse_mode: 'Markdown',
      });
    } catch (err) {
      console.error(`[CouponScheduler] Failed to send to ${chatId}:`, (err as Error).message);
    }
  }
}

async function activateCouponNow(couponCode: string): Promise<void> {
  const ACTIVE_KEY = 'active_coupons';
  const row = await prisma.systemSetting.findUnique({ where: { key: ACTIVE_KEY } });
  let coupons: any[] = [];
  try {
    if (row?.value) coupons = JSON.parse(row.value) as any[];
  } catch {
    /* ignore */
  }

  const idx = coupons.findIndex((c: any) => c.code === couponCode);
  if (idx === -1) {
    console.warn(
      `[CouponScheduler] auto_activate: coupon "${couponCode}" not found in active_coupons, skipping activation`,
    );
    return;
  }

  // Remove active_from restriction so the coupon is now redeemable
  delete coupons[idx].active_from;

  await prisma.systemSetting.upsert({
    where: { key: ACTIVE_KEY },
    update: { value: JSON.stringify(coupons) },
    create: { key: ACTIVE_KEY, value: JSON.stringify(coupons) },
  });
  console.log(`[CouponScheduler] Coupon "${couponCode}" is now active`);
}

let couponTickRunning = false;

async function tick(): Promise<void> {
  if (couponTickRunning) return;
  couponTickRunning = true;
  try {
    const schedules = await loadSchedules();
    const now = new Date();

    for (const s of schedules) {
      if (!s.sent && new Date(s.send_at) <= now) {
        // Mark as sent FIRST before sending — prevents infinite resend if send or save fails
        s.sent = true;
        await saveSchedules(schedules);

        // Auto-activate the coupon if requested
        if (s.auto_activate) {
          try {
            await activateCouponNow(s.coupon_code);
          } catch (actErr) {
            console.error(`[CouponScheduler] Failed to activate coupon ${s.coupon_code}:`, (actErr as Error).message);
          }
        }

        // Now send announcement — if this fails, coupon is already marked sent so it won't retry
        try {
          await sendCouponAnnouncement(s);
          console.log(`[CouponScheduler] Sent announcement for coupon ${s.coupon_code}`);
        } catch (sendErr) {
          console.error(`[CouponScheduler] Failed to send coupon ${s.coupon_code}:`, (sendErr as Error).message);
        }
      }
    }
  } catch (err) {
    console.error('[CouponScheduler] tick error:', err);
  } finally {
    couponTickRunning = false;
  }
}

export const CouponScheduler = {
  _timer: undefined as ReturnType<typeof setInterval> | undefined,

  start(): void {
    console.log('[CouponScheduler] Starting');
    void tick();
    CouponScheduler._timer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  },

  stop(): void {
    if (CouponScheduler._timer !== undefined) {
      clearInterval(CouponScheduler._timer);
      CouponScheduler._timer = undefined;
    }
  },

  loadSchedules,
  saveSchedules,
};

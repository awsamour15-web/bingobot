// Promotion Scheduler Service
// Sends scheduled promotions to Telegram channels/users via the bot.
import prisma from '../lib/prisma.js';
import { bot } from '../bot/index.js';
import { PromotionService } from './promotion.service.js';
import { getConfigOrDefault } from '../lib/config-cache.js';

type TargetType = 'channel' | 'bot_broadcast';

export interface SendTarget {
  id: string;
  name: string;
  type: TargetType;
  channel_id?: string | null;
}

/** Build the promotion footer from config + env */
async function buildPromoFooter(): Promise<string> {
  const [supportContact, channelLink] = await Promise.all([
    getConfigOrDefault('support_contact', ''),
    getConfigOrDefault('channel_link', ''),
  ]);

  const botUsername = process.env['BOT_USERNAME'] ?? 'f_bingobot';
  const support = supportContact || `@${botUsername}_Support`;

  return (
    `\n\nለመጫወት🎮 @${botUsername}` +
    (channelLink ? `\n📢 Official Channel: ${channelLink}` : '') +
    `\n☎️ Contact to Support: ${support}` +
    `\n🚀 አሁኑኑ ይቀላቀሉ እና የመጀመሪያ BONUS ስጦታዎን ያግኙ!`
  );
}

/** Sleep for `ms` milliseconds */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampTelegramText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return value.slice(0, Math.max(0, maxLength - 1)).trimEnd() + '…';
}

/** Send a single message to one destination (channel ID or user telegram_id) */
async function sendToOne(
  promotion: {
    content_type: string;
    text_content: string | null;
    media_file_id: string | null;
    caption?: string | null;
  },
  chatId: string,
): Promise<void> {
  if (!bot) throw new Error('Bot not initialized');

  const botUsername = process.env['BOT_USERNAME'] ?? 'MadaBingoBot';
  const playLink = `https://t.me/${botUsername}`;

  const keyboard = {
    inline_keyboard: [[{ text: '🎮 Play Now', url: playLink }]],
  };

  const caption = promotion.caption ?? undefined;
  const footer = await buildPromoFooter();

  if (promotion.content_type === 'text' && promotion.text_content) {
    await bot.api.sendMessage(chatId, clampTelegramText(promotion.text_content + footer, 4096), {
      reply_markup: keyboard,
    });
  } else if (promotion.content_type === 'image' && promotion.media_file_id) {
    await bot.api.sendPhoto(chatId, promotion.media_file_id, {
      caption: clampTelegramText((caption ?? '') + footer, 1024),
      reply_markup: keyboard,
    });
  } else if (promotion.content_type === 'video' && promotion.media_file_id) {
    await bot.api.sendVideo(chatId, promotion.media_file_id, {
      caption: clampTelegramText((caption ?? '') + footer, 1024),
      reply_markup: keyboard,
    });
  } else if (promotion.content_type === 'gif' && promotion.media_file_id) {
    await bot.api.sendAnimation(chatId, promotion.media_file_id, {
      caption: clampTelegramText((caption ?? '') + footer, 1024),
      reply_markup: keyboard,
    });
  }
}

/** Resolve targets to a list of chat IDs to send to - uses cursor pagination to avoid loading all players into memory */
async function resolveTargets(targets: SendTarget[]): Promise<string[]> {
  const ids: string[] = [];
  for (const t of targets) {
    if (t.type === 'channel' && t.channel_id) {
      ids.push(t.channel_id);
    } else if (t.type === 'bot_broadcast') {
      // Stream players in batches to avoid OOM on large player bases
      let cursor: string | undefined;
      const BATCH_SIZE = 1000;

      while (true) {
        const players = await prisma.player.findMany({
          where: { is_suspended: false },
          select: { id: true, telegram_id: true },
          take: BATCH_SIZE,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          orderBy: { id: 'asc' },
        });

        if (players.length === 0) break;

        for (const p of players) {
          if (p.telegram_id != null) ids.push(String(p.telegram_id));
        }

        if (players.length < BATCH_SIZE) break;
        cursor = players[players.length - 1]!.id;
      }
    }
  }
  return ids;
}

const CHECK_INTERVAL_MS = 60_000; // check every 60 seconds

function advanceNextRunAt(frequency: string, from: Date, intervalMinutes?: number | null): Date | null {
  const d = new Date(from);
  switch (frequency) {
    case 'interval': {
      const mins = intervalMinutes ?? 0;
      if (mins < 1) return null;
      d.setMinutes(d.getMinutes() + mins);
      return d;
    }
    case 'daily':
      d.setDate(d.getDate() + 1);
      return d;
    case 'weekly':
      d.setDate(d.getDate() + 7);
      return d;
    case 'monthly':
      d.setMonth(d.getMonth() + 1);
      return d;
    default:
      return null; // 'once' — no next run
  }
}

/**
 * Send a promotion to a list of chat IDs (used by scheduler tick).
 */
export async function sendPromotion(
  promotion: {
    id: string;
    content_type: string;
    text_content: string | null;
    media_file_id: string | null;
    caption?: string | null;
  },
  schedule: { id: string; channel_ids: string[] },
): Promise<{ sent: number; failed: number }> {
  if (!bot) throw new Error('Bot not initialized');
  let sent = 0,
    failed = 0;
  const SEND_DELAY_MS = 50;

  // Admin scheduling stores __bot_broadcast__ for Bot → All Users. Expand it
  // to individual recipients just as immediate promotions do.
  const targets: SendTarget[] = schedule.channel_ids.map((id) =>
    id === '__bot_broadcast__'
      ? { id, name: id, type: 'bot_broadcast' }
      : { id, name: id, type: 'channel', channel_id: id },
  );
  const chatIds = await resolveTargets(targets);

  for (const channelId of chatIds) {
    try {
      await sendToOne(promotion, channelId);
      await PromotionService.logDelivery({
        promotion_id: promotion.id,
        schedule_id: schedule.id,
        channel_id: channelId,
        status: 'sent',
      });
      sent++;
    } catch (err) {
      const retryAfter = (err as { parameters?: { retry_after?: number } }).parameters?.retry_after;
      if (retryAfter) {
        console.warn(`[PromotionScheduler] Flood wait: ${retryAfter}s — pausing`);
        await sleep((retryAfter + 1) * 1000);
        try {
          await sendToOne(promotion, channelId);
          await PromotionService.logDelivery({
            promotion_id: promotion.id,
            schedule_id: schedule.id,
            channel_id: channelId,
            status: 'sent',
          });
          sent++;
          await sleep(SEND_DELAY_MS);
          continue;
        } catch (retryErr) {
          const retryMessage = retryErr instanceof Error ? retryErr.message : String(retryErr);
          await PromotionService.logDelivery({
            promotion_id: promotion.id,
            schedule_id: schedule.id,
            channel_id: channelId,
            status: 'failed',
            error_message: retryMessage,
          }).catch(() => {});
          failed++;
        }
      } else {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[PromotionScheduler] Failed to send to ${channelId}:`, message);
        await PromotionService.logDelivery({
          promotion_id: promotion.id,
          schedule_id: schedule.id,
          channel_id: channelId,
          status: 'failed',
          error_message: message,
        }).catch(() => {});
        failed++;
      }
    }
    await sleep(SEND_DELAY_MS);
  }
  return { sent, failed };
}

/**
 * Send a promotion immediately to selected targets.
 * targets: list of SavedTarget objects (channel or bot_broadcast)
 */
export async function sendPromotionNow(
  promotionId: string,
  targets: SendTarget[],
): Promise<{ sent: number; failed: number }> {
  if (!bot) throw new Error('Bot is not initialized');
  const promotion = await prisma.promotion.findUniqueOrThrow({ where: { id: promotionId } });
  if (promotion.status !== 'active') throw new Error('Promotion is not active');
  if (targets.length === 0) throw new Error('At least one target is required');

  const chatIds = await resolveTargets(targets);
  let sent = 0,
    failed = 0;

  // Telegram allows ~30 msgs/sec. We use a 50ms gap (~20/sec) to stay safely
  // under the limit. On a 429 flood-wait response we honor the retry_after.
  const SEND_DELAY_MS = 50;

  for (const chatId of chatIds) {
    try {
      await sendToOne(promotion, chatId);
      await PromotionService.logDelivery({ promotion_id: promotion.id, channel_id: chatId, status: 'sent' });
      sent++;
    } catch (err) {
      // Handle Telegram flood-wait (429) — pause then retry once
      const retryAfter = (err as { parameters?: { retry_after?: number } }).parameters?.retry_after;
      if (retryAfter) {
        console.warn(`[PromotionScheduler] Flood wait: ${retryAfter}s — pausing`);
        await sleep((retryAfter + 1) * 1000);
        try {
          await sendToOne(promotion, chatId);
          await PromotionService.logDelivery({ promotion_id: promotion.id, channel_id: chatId, status: 'sent' });
          sent++;
          await sleep(SEND_DELAY_MS);
          continue;
        } catch (retryErr) {
          const retryMessage = retryErr instanceof Error ? retryErr.message : String(retryErr);
          await PromotionService.logDelivery({
            promotion_id: promotion.id,
            channel_id: chatId,
            status: 'failed',
            error_message: retryMessage,
          }).catch(() => {});
          failed++;
        }
      } else {
        const message = err instanceof Error ? err.message : String(err);
        await PromotionService.logDelivery({
          promotion_id: promotion.id,
          channel_id: chatId,
          status: 'failed',
          error_message: message,
        }).catch(() => {});
        failed++;
      }
    }
    await sleep(SEND_DELAY_MS);
  }
  return { sent, failed };
}

/**
 * Retry all previously failed deliveries for a promotion.
 */
export async function retryFailedDeliveries(promotionId: string): Promise<{ sent: number; failed: number }> {
  if (!bot) throw new Error('Bot is not initialized');

  const failedLogs = await PromotionService.getFailedLogs(promotionId);
  if (failedLogs.length === 0) return { sent: 0, failed: 0 };

  const promotion = await prisma.promotion.findUniqueOrThrow({ where: { id: promotionId } });
  const uniqueChannelIds = [...new Set(failedLogs.map((l) => l.channel_id))];

  // Convert raw channel IDs back to SendTarget objects for reuse
  const targets: SendTarget[] = uniqueChannelIds.map((id) => ({
    id,
    name: id,
    type: 'channel' as const,
    channel_id: id,
  }));

  return sendPromotionNow(promotion.id, targets);
}

let promotionTickRunning = false;

async function tick(): Promise<void> {
  if (promotionTickRunning) return;
  if (!bot) return;
  promotionTickRunning = true;
  try {
    const dueSchedules = await prisma.promotionSchedule.findMany({
      where: {
        is_active: true,
        next_run_at: { lte: new Date() },
      },
      include: { promotion: true },
    });

    for (const schedule of dueSchedules) {
      if (schedule.promotion.status !== 'active') continue;

      await sendPromotion(schedule.promotion, schedule);

      const nextRunAt = advanceNextRunAt(
        schedule.frequency,
        schedule.next_run_at ?? new Date(),
        schedule.interval_minutes,
      );
      await prisma.promotionSchedule.update({
        where: { id: schedule.id },
        data: {
          next_run_at: nextRunAt,
          is_active: nextRunAt !== null, // deactivate 'once' schedules
        },
      });
    }
  } catch (err) {
    console.error('[PromotionScheduler] tick error:', err);
  } finally {
    promotionTickRunning = false;
  }
}

export const PromotionScheduler = {
  _timer: undefined as ReturnType<typeof setInterval> | undefined,

  start(): void {
    console.log('[PromotionScheduler] Starting');
    void tick();
    PromotionScheduler._timer = setInterval(() => void tick(), CHECK_INTERVAL_MS);
  },

  stop(): void {
    if (PromotionScheduler._timer !== undefined) {
      clearInterval(PromotionScheduler._timer);
      PromotionScheduler._timer = undefined;
    }
  },
};

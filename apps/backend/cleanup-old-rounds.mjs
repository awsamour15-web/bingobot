#!/usr/bin/env node
/**
 * Cleanup script - keeps only the last N records of each game history table
 * Run: node cleanup-old-rounds.mjs
 * Or with custom keep count: node cleanup-old-rounds.mjs 24
 */

import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';

config();

const prisma = new PrismaClient();
const KEEP = parseInt(process.argv[2]) || 24;

async function cleanupTable(label, findRecent, deleteOld) {
  const recent = await findRecent(KEEP);
  const keepIds = recent.map(r => r.id);

  if (keepIds.length === 0) {
    console.log(`  ${label}: nothing to delete (0 records)`);
    return 0;
  }

  const deleted = await deleteOld(keepIds);
  console.log(`  ✓ ${label}: deleted ${deleted}`);
  return deleted;
}

async function cleanup() {
  console.log(`\n🗑️  Keeping last ${KEEP} records per game history table\n`);

  try {
    // ── Bingo game rounds ──────────────────────────────────────────────────────
    const recentBingo = await prisma.gameRound.findMany({
      where:   { status: { in: ['completed', 'cancelled', 'void'] } },
      orderBy: { start_time: 'desc' },
      take:    KEEP,
      select:  { id: true },
    });
    const keepBingo = recentBingo.map(r => r.id);

    const oldBingo = await prisma.gameRound.findMany({
      where: {
        status: { in: ['completed', 'cancelled', 'void'] },
        ...(keepBingo.length > 0 ? { id: { notIn: keepBingo } } : {}),
      },
      select: { id: true },
    });
    const oldBingoIds = oldBingo.map(r => r.id);

    if (oldBingoIds.length > 0) {
      const cn  = await prisma.calledNumber.deleteMany({ where: { round_id: { in: oldBingoIds } } });
      const rbw = await prisma.roundBonusWinner.deleteMany({ where: { round_id: { in: oldBingoIds } } });
      const rw  = await prisma.roundWinner.deleteMany({ where: { round_id: { in: oldBingoIds } } });
      const re  = await prisma.roundEntry.deleteMany({ where: { round_id: { in: oldBingoIds } } });
      const cr  = await prisma.cartelaReservation.deleteMany({ where: { round_id: { in: oldBingoIds } } });
      const gr  = await prisma.gameRound.deleteMany({ where: { id: { in: oldBingoIds } } });
      console.log(`  ✓ Bingo rounds:       deleted ${gr.count} rounds, ${cn.count} called numbers, ${re.count} entries, ${rw.count} winners, ${rbw.count} bonus winners, ${cr.count} reservations`);
    } else {
      console.log(`  Bingo rounds: nothing to delete (≤${KEEP} completed rounds)`);
    }

    // ── Gregmorn transactions & sessions ─────────────────────────────────────
    const recentGregTx = await prisma.gregmornTransaction.findMany({
      orderBy: { created_at: 'desc' },
      take:    KEEP,
      select:  { id: true },
    });
    const keepGregTx = recentGregTx.map(r => r.id);
    const deletedGregTx = keepGregTx.length > 0
      ? await prisma.gregmornTransaction.deleteMany({ where: { id: { notIn: keepGregTx } } })
      : { count: 0 };
    console.log(`  ✓ Gregmorn tx:        deleted ${deletedGregTx.count}`);

    const recentGregSess = await prisma.gregmornSession.findMany({
      orderBy: { created_at: 'desc' },
      take:    KEEP,
      select:  { id: true },
    });
    const keepGregSess = recentGregSess.map(r => r.id);
    const deletedGregSess = keepGregSess.length > 0
      ? await prisma.gregmornSession.deleteMany({ where: { id: { notIn: keepGregSess } } })
      : { count: 0 };
    console.log(`  ✓ Gregmorn sessions:  deleted ${deletedGregSess.count}`);

    // ── Promotion logs ────────────────────────────────────────────────────────
    const recentPromoLogs = await prisma.promotionLog.findMany({
      orderBy: { sent_at: 'desc' },
      take:    KEEP,
      select:  { id: true },
    });
    const keepPromoLogs = recentPromoLogs.map(r => r.id);
    const deletedPromoLogs = keepPromoLogs.length > 0
      ? await prisma.promotionLog.deleteMany({ where: { id: { notIn: keepPromoLogs } } })
      : { count: 0 };
    console.log(`  ✓ Promotion logs:     deleted ${deletedPromoLogs.count}`);

    // ── Expired cartela reservations ──────────────────────────────────────────
    const deletedReservations = await prisma.cartelaReservation.deleteMany({
      where: { expires_at: { lt: new Date() } },
    });
    console.log(`  ✓ Expired reservations: deleted ${deletedReservations.count}`);

    console.log('\n✅ Cleanup completed successfully!\n');

  } catch (error) {
    console.error('\n❌ Cleanup failed:', error.message);
    console.error(error);
    process.exit(1);
  }
}

cleanup().finally(() => prisma.$disconnect());

/**
 * cleanup-database.mjs
 *
 * Safely deletes old data to free up storage on Neon free tier.
 * Run with: node cleanup-database.mjs
 *
 * What it deletes (older than DAYS_TO_KEEP):
 *  - completed/cancelled/void game rounds + their entries, called numbers, winners
 *  - gregmorn sessions + transactions
 *  - promotion logs
 *  - deposit attempts
 *  - cartela reservations (expired)
 *
 * What it NEVER touches:
 *  - players, wallets, transactions (financial records)
 *  - agents, admins, config
 *  - active/pending rounds
 *  - pending deposits/withdrawals
 */

import { PrismaClient } from '@prisma/client';
import * as dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '.env') });

const prisma = new PrismaClient();

// Keep data from the last N days — change this as needed
const DAYS_TO_KEEP = 30;
const cutoff = new Date(Date.now() - DAYS_TO_KEEP * 24 * 60 * 60 * 1000);

console.log(`\n🧹 Database Cleanup Script`);
console.log(`   Deleting records older than: ${cutoff.toISOString()}`);
console.log(`   (keeping last ${DAYS_TO_KEEP} days)\n`);

async function getTableSize(tableName) {
  try {
    const result = await prisma.$queryRawUnsafe(
      `SELECT pg_size_pretty(pg_total_relation_size($1)) AS size, 
              (SELECT count(*) FROM ${tableName}) AS row_count`,
      tableName
    );
    return result[0];
  } catch {
    return null;
  }
}

async function printSizes(label) {
  console.log(`\n📊 Table sizes ${label}:`);
  const tables = [
    'transactions', 'round_entries', 'called_numbers', 'game_rounds',
    'gregmorn_transactions', 'gregmorn_sessions',
    'promotion_logs', 'deposit_attempts', 'cartela_reservations', 'round_winners'
  ];
  for (const t of tables) {
    const info = await getTableSize(t);
    if (info) {
      console.log(`   ${t.padEnd(30)} ${String(info.row_count).padStart(8)} rows  ${info.size}`);
    }
  }
}

async function cleanup() {
  await printSizes('BEFORE cleanup');

  console.log('\n🗑️  Starting cleanup...\n');

  // 1. Expired cartela reservations
  const reservations = await prisma.cartelaReservation.deleteMany({
    where: { expires_at: { lt: new Date() } }
  });
  console.log(`✓ Cartela reservations (expired):     ${reservations.count} deleted`);

  // 2. Promotion logs
  const promoLogs = await prisma.promotionLog.deleteMany({
    where: { sent_at: { lt: cutoff } }
  });
  console.log(`✓ Promotion logs:                     ${promoLogs.count} deleted`);

  // 3. Deposit attempts
  const depositAttempts = await prisma.depositAttempt.deleteMany({
    where: { created_at: { lt: cutoff } }
  });
  console.log(`✓ Deposit attempts:                   ${depositAttempts.count} deleted`);

  // 4. Gregmorn sessions + transactions
  const gregTx = await prisma.gregmornTransaction.deleteMany({
    where: { created_at: { lt: cutoff } }
  });
  console.log(`✓ Gregmorn transactions:              ${gregTx.count} deleted`);

  const gregSessions = await prisma.gregmornSession.deleteMany({
    where: { created_at: { lt: cutoff } }
  });
  console.log(`✓ Gregmorn sessions:                  ${gregSessions.count} deleted`);

  // 5. Old bingo game rounds (completed/cancelled/void) + children
  const oldBingoRounds = await prisma.gameRound.findMany({
    where: {
      status: { in: ['completed', 'cancelled', 'void'] },
      start_time: { lt: cutoff }
    },
    select: { id: true }
  });

  if (oldBingoRounds.length > 0) {
    const roundIds = oldBingoRounds.map(r => r.id);

    const reserv2 = await prisma.cartelaReservation.deleteMany({
      where: { round_id: { in: roundIds } }
    });
    const entries = await prisma.roundEntry.deleteMany({
      where: { round_id: { in: roundIds } }
    });
    const calledNums = await prisma.calledNumber.deleteMany({
      where: { round_id: { in: roundIds } }
    });
    const roundWinners = await prisma.roundWinner.deleteMany({
      where: { round_id: { in: roundIds } }
    });
    const gameRounds = await prisma.gameRound.deleteMany({
      where: { id: { in: roundIds } }
    });

    console.log(`✓ Old bingo rounds:                   ${gameRounds.count} deleted`);
    console.log(`  ↳ Round entries:                    ${entries.count}`);
    console.log(`  ↳ Called numbers:                   ${calledNums.count}`);
    console.log(`  ↳ Round winners:                    ${roundWinners.count}`);
    console.log(`  ↳ Cartela reservations (linked):    ${reserv2.count}`);
  } else {
    console.log(`✓ Old bingo rounds:                   0 deleted`);
  }

  await printSizes('AFTER cleanup');

  // Run VACUUM to reclaim space
  console.log('\n🔧 Running VACUUM ANALYZE to reclaim space...');
  try {
    await prisma.$executeRawUnsafe('VACUUM ANALYZE');
    console.log('✓ VACUUM complete\n');
  } catch (e) {
    console.log('⚠️  VACUUM skipped (may not be supported on free tier pooled connections)\n');
  }

  console.log('✅ Cleanup complete!\n');
}

cleanup()
  .catch(e => {
    console.error('❌ Cleanup failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

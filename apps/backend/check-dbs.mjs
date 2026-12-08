import { PrismaClient } from '@prisma/client';

const RENDER_URL = process.env.RENDER_DATABASE_URL;
const NEON_URL = process.env.NEON_DATABASE_URL;

async function checkDB(name, url) {
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const [players, wallets, transactions, gameRounds, agents, pendingDeposits, pendingWithdrawals, admins] =
      await Promise.all([
        prisma.player.count(),
        prisma.wallet.count(),
        prisma.transaction.count(),
        prisma.gameRound.count(),
        prisma.agent.count(),
        prisma.pendingDeposit.count(),
        prisma.pendingWithdrawal.count(),
        prisma.admin.count(),
      ]);
    console.log(`\n✅ ${name}: CONNECTED`);
    console.log(`   players:          ${players}`);
    console.log(`   wallets:          ${wallets}`);
    console.log(`   transactions:     ${transactions}`);
    console.log(`   gameRounds:       ${gameRounds}`);
    console.log(`   agents:           ${agents}`);
    console.log(`   pendingDeposits:  ${pendingDeposits}`);
    console.log(`   pendingWithdrawals:${pendingWithdrawals}`);
    console.log(`   admins:           ${admins}`);
  } catch (e) {
    console.log(`\n❌ ${name}: FAILED`);
    console.log(`   ${e.message.split('\n')[0]}`);
  } finally {
    await prisma.$disconnect();
  }
}

console.log('Checking configured databases...');
if (RENDER_URL) await checkDB('RENDER DB', RENDER_URL);
else console.log('RENDER DB: skipped (RENDER_DATABASE_URL not set)');
if (NEON_URL) await checkDB('NEON DB  ', NEON_URL);
else console.log('NEON DB  : skipped (NEON_DATABASE_URL not set)');
console.log('\nDone.');

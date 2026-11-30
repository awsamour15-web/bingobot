#!/usr/bin/env node
/**
 * verify-bot-config.js
 *
 * Sanity-checks the backend Telegram bot environment before startup.
 * Run with: `pnpm --filter @mada/backend verify:bot`
 *
 * Never prints secret values — only which variables are present/missing.
 */
import 'dotenv/config';

const REQUIRED = ['BOT_TOKEN'];
const RECOMMENDED = [
  'BOT_USERNAME',
  'MINI_APP_URL',
  'DATABASE_URL',
  'JWT_SECRET',
];

const missing = [];
const missingRecommended = [];

for (const key of REQUIRED) {
  if (!process.env[key] || process.env[key].trim() === '') missing.push(key);
}
for (const key of RECOMMENDED) {
  if (!process.env[key] || process.env[key].trim() === '') missingRecommended.push(key);
}

if (missingRecommended.length > 0) {
  console.warn(`⚠️  Recommended env vars not set: ${missingRecommended.join(', ')}`);
}

if (missing.length > 0) {
  console.error(`❌ Missing required env vars: ${missing.join(', ')}`);
  console.error('   Set them in apps/backend/.env (see apps/backend/.env.example).');
  process.exit(1);
}

console.log('✅ Bot config OK — BOT_TOKEN is set.' + (process.env.BOT_USERNAME ? ` BOT_USERNAME=${process.env.BOT_USERNAME}` : ''));

// Singleton Prisma client instance
import { PrismaClient } from '@prisma/client';

// Cap Prisma's internal connection pool for Supabase's transaction-mode pooler.
// Supabase uses pgBouncer in transaction mode — use a modest pool that can handle
// concurrent scheduler ticks, WebSocket auth, and HTTP requests simultaneously.
//
// Under heavy load (many rounds + websocket traffic + mock players) a pool of 10
// with a 15s acquire timeout produces `P2024: Timed out fetching a new connection
// from the connection pool`. Defaults are raised and made env-tunable so prod can
// size the pool to its database plan without a code change.
function buildDatabaseUrl(): string {
  const url = process.env['DATABASE_URL'] ?? '';
  const connectionLimit = process.env['PRISMA_CONNECTION_LIMIT'] ?? '20';
  const poolTimeout = process.env['PRISMA_POOL_TIMEOUT'] ?? '30';
  try {
    const parsed = new URL(url);
    parsed.searchParams.set('connection_limit', connectionLimit);
    parsed.searchParams.set('pool_timeout', poolTimeout);
    return parsed.toString();
  } catch {
    return url;
  }
}

const prisma = new PrismaClient({
  log: process.env['NODE_ENV'] === 'development' ? ['error', 'warn'] : ['error'],
  datasources: {
    db: { url: buildDatabaseUrl() },
  },
});

export default prisma;

// Admin can enable/disable Daily Spin and Free Cartela bonus from the admin panel.
// PUT /api/admin/config/:key must accept the feature-toggle keys and persist true/false.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

// ─── Mocks ────────────────────────────────────────────────────────────────────

const { prismaMock, invalidateConfigCacheMock } = vi.hoisted(() => ({
  prismaMock: { config: { upsert: vi.fn(), findMany: vi.fn() } },
  invalidateConfigCacheMock: vi.fn(),
}));

vi.mock('../../../lib/prisma.js', () => ({ default: prismaMock }));
vi.mock('../../../lib/config-cache.js', () => ({ invalidateConfigCache: invalidateConfigCacheMock }));
vi.mock('../../../middleware/admin-auth.middleware.js', () => ({
  requireSuperAdmin: (_req: any, _res: any, next: any) => next(),
}));

import configAdminRouter from '../../../routes/admin/config.admin.router.js';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', configAdminRouter);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.config.upsert.mockImplementation(async ({ where, update, create }: any) => ({
    key: where.key,
    value: update?.value ?? create?.value,
  }));
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('Admin config — spin & free cartela feature toggles', () => {
  for (const key of ['spin_enabled', 'cartela_bonus_enabled'] as const) {
    it(`can DISABLE "${key}" from the admin panel`, async () => {
      const res = await request(makeApp()).put(`/api/admin/config/${key}`).send({ value: 'false' });

      expect(res.status).toBe(200);
      expect(prismaMock.config.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { key }, update: expect.objectContaining({ value: 'false' }) }),
      );
      expect(invalidateConfigCacheMock).toHaveBeenCalled();
      expect(res.body).toMatchObject({ key, value: 'false' });
    });

    it(`can ENABLE "${key}" from the admin panel`, async () => {
      const res = await request(makeApp()).put(`/api/admin/config/${key}`).send({ value: 'true' });

      expect(res.status).toBe(200);
      expect(prismaMock.config.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ where: { key }, update: expect.objectContaining({ value: 'true' }) }),
      );
      expect(res.body).toMatchObject({ key, value: 'true' });
    });

    it(`rejects non-boolean values for "${key}"`, async () => {
      const res = await request(makeApp()).put(`/api/admin/config/${key}`).send({ value: 'maybe' });

      expect(res.status).toBe(400);
      expect(prismaMock.config.upsert).not.toHaveBeenCalled();
    });
  }
});

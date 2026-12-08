// Admin cartela management endpoints — CRUD for CartelaDefinition

import { Router, type Request, type Response, type Router as RouterType } from 'express';
import prisma from '../../lib/prisma.js';

const router: RouterType = Router();

function isValidCartelaGrid(grid: unknown): grid is number[] {
  if (!Array.isArray(grid) || grid.length !== 25) return false;
  if (!grid.every((value) => Number.isInteger(value))) return false;
  if (grid[12] !== 0) return false;

  for (let col = 0; col < 5; col++) {
    const lo = col * 15 + 1;
    const hi = lo + 14;
    const values: number[] = [];
    for (let row = 0; row < 5; row++) {
      if (row === 2 && col === 2) continue; // center FREE space
      const value = grid[row * 5 + col] as number;
      if (value < lo || value > hi) return false;
      values.push(value);
    }

    const requiredCount = col === 2 ? 4 : 5;
    if (values.length !== requiredCount || new Set(values).size !== values.length) return false;
  }

  return true;
}

// GET /api/admin/cartelas?page=1&search=
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const page = Math.max(1, parseInt((req.query['page'] as string) ?? '1', 10));
  const search = (req.query['search'] as string) ?? '';
  const pageSize = 50;
  const skip = (page - 1) * pageSize;

  const parsedSearch = search ? parseInt(search, 10) : NaN;
  const where = !isNaN(parsedSearch) ? { cartela_number: parsedSearch } : {};

  const [items, total] = await Promise.all([
    prisma.cartelaDefinition.findMany({
      where,
      orderBy: { cartela_number: 'asc' },
      skip,
      take: pageSize,
    }),
    prisma.cartelaDefinition.count({ where }),
  ]);

  res.json({ items, total, page, pageSize });
});

// GET /api/admin/cartelas/:num
router.get('/:num', async (req: Request, res: Response): Promise<void> => {
  const num = parseInt(req.params['num'] as string, 10);
  if (isNaN(num)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Invalid cartela number' });
    return;
  }

  const cartela = await prisma.cartelaDefinition.findUnique({ where: { cartela_number: num } });
  if (!cartela) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Cartela not found' });
    return;
  }

  res.json(cartela);
});

// POST /api/admin/cartelas — create a new cartela definition
router.post('/', async (req: Request, res: Response): Promise<void> => {
  const { cartela_number, grid } = req.body as { cartela_number?: number; grid?: number[] };

  if (
    typeof cartela_number !== 'number' ||
    !Number.isInteger(cartela_number) ||
    cartela_number < 1 ||
    cartela_number > 800
  ) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'cartela_number must be an integer between 1 and 800' });
    return;
  }
  if (!isValidCartelaGrid(grid)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'grid must be a valid standard Bingo 5×5 card' });
    return;
  }

  const existing = await prisma.cartelaDefinition.findUnique({ where: { cartela_number } });
  if (existing) {
    res.status(409).json({ error: 'CONFLICT', message: `Cartela ${cartela_number} already exists` });
    return;
  }

  const cartela = await prisma.cartelaDefinition.create({ data: { cartela_number, grid } });
  res.status(201).json(cartela);
});

// PUT /api/admin/cartelas/:num — update grid
router.put('/:num', async (req: Request, res: Response): Promise<void> => {
  const num = parseInt(req.params['num'] as string, 10);
  if (isNaN(num)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Invalid cartela number' });
    return;
  }

  const { grid } = req.body as { grid?: number[] };
  if (!isValidCartelaGrid(grid)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'grid must be a valid standard Bingo 5×5 card' });
    return;
  }

  const existing = await prisma.cartelaDefinition.findUnique({ where: { cartela_number: num } });
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Cartela not found' });
    return;
  }

  const cartela = await prisma.cartelaDefinition.update({ where: { cartela_number: num }, data: { grid } });
  res.json(cartela);
});

// DELETE /api/admin/cartelas/:num
router.delete('/:num', async (req: Request, res: Response): Promise<void> => {
  const num = parseInt(req.params['num'] as string, 10);
  if (isNaN(num)) {
    res.status(400).json({ error: 'BAD_REQUEST', message: 'Invalid cartela number' });
    return;
  }

  const existing = await prisma.cartelaDefinition.findUnique({ where: { cartela_number: num } });
  if (!existing) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Cartela not found' });
    return;
  }

  const [roundEntries, roundWinners, roundBonusWinners] = await Promise.all([
    prisma.roundEntry.count({ where: { cartela_number: num } }),
    prisma.roundWinner.count({ where: { cartela_number: num } }),
    prisma.roundBonusWinner.count({ where: { cartela_number: num } }),
  ]);
  if (roundEntries + roundWinners + roundBonusWinners > 0) {
    res
      .status(409)
      .json({ error: 'CONFLICT', message: 'Cartela has historical or active references and cannot be deleted' });
    return;
  }

  await prisma.cartelaDefinition.delete({ where: { cartela_number: num } });
  res.json({ success: true });
});

export default router;

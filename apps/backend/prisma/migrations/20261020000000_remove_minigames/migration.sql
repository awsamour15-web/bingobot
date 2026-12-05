-- Drop mini-game tables and enums

-- Keno
DROP TABLE IF EXISTS "keno_bets";
DROP TABLE IF EXISTS "keno_rounds";
DROP TYPE IF EXISTS "KenoStatus";

-- Plinko
DROP TABLE IF EXISTS "plinko_bets";

-- Royal Drop
DROP TABLE IF EXISTS "royal_drop_bets";

-- Crash (bets first, then rounds, then enum)
DROP TABLE IF EXISTS "crash_bets";
DROP TABLE IF EXISTS "crash_rounds";
DROP TYPE IF EXISTS "CrashStatus";

-- Slots
DROP TABLE IF EXISTS "slot_spins";
DROP TYPE IF EXISTS "SlotSpinStatus";

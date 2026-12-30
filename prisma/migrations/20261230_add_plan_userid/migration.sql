-- Additive migration: add nullable owner foreign key userId to Plan.
-- Existing rows remain with userId = NULL and are quarantined from cross-user reads/writes.
ALTER TABLE "Plan" ADD COLUMN "userId" TEXT REFERENCES "User"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "Plan_userId_idx" ON "Plan"("userId");

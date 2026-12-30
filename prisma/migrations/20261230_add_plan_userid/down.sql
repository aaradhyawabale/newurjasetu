-- Down migration: removes Plan_userId_idx and Plan.userId column.
DROP INDEX IF EXISTS "Plan_userId_idx";
ALTER TABLE "Plan" DROP COLUMN "userId";

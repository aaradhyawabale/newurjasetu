import path from "path";
import fs from "fs";
import { execSync } from "child_process";

const testDbPath = path.resolve(process.cwd(), "prisma/test.db");
const testDbUrl = `file:${testDbPath}`;

// Set environment variable in main test runner process
process.env.DATABASE_URL = testDbUrl;
(process.env as Record<string, string | undefined>).NODE_ENV = "test";

import { validateTestDatabaseUrl } from "./setup-test-db";

export default async function globalSetup() {
  // Validate that test database URL is isolated and safe
  validateTestDatabaseUrl(testDbUrl);

  const devDbPath = path.resolve(process.cwd(), "prisma/dev.db");
  if (testDbPath === devDbPath || !testDbPath.endsWith("test.db")) {
    throw new Error(`[SECURITY GUARD] Refusing to touch non-test database: ${testDbPath}`);
  }

  // Reset test database before test execution:
  // Cleanly remove the dedicated test database and any lingering SQLite sidecars
  // before worker threads spawn, preventing stale ProviderCache or test entities.
  const sidecars = [
    testDbPath,
    `${testDbPath}-journal`,
    `${testDbPath}-wal`,
    `${testDbPath}-shm`,
  ];

  for (const file of sidecars) {
    if (fs.existsSync(file)) {
      try {
        fs.unlinkSync(file);
      } catch (err: any) {
        console.warn(`[WARN] Could not remove test database artifact ${file}: ${err.message}`);
      }
    }
  }

  // Initialize isolated fresh SQLite test schema in node_modules/.prisma without modifying production PostgreSQL schema
  const schemaSrcPath = path.resolve(process.cwd(), "prisma/schema.prisma");
  const testPrismaDir = path.resolve(process.cwd(), "node_modules/.prisma");
  const testSchemaPath = path.join(testPrismaDir, "schema.sqlite-test.prisma");
  const testClientDir = path.join(testPrismaDir, "test-client");

  fs.mkdirSync(testPrismaDir, { recursive: true });
  const rawSchema = fs.readFileSync(schemaSrcPath, "utf8");
  const sqliteSchema = rawSchema
    .replace(/provider\s*=\s*"postgresql"/, 'provider = "sqlite"')
    .replace(
      /generator client \{\s*\r?\n\s*provider\s*=\s*"prisma-client-js"/,
      `generator client {\n  provider = "prisma-client-js"\n  output   = "${testClientDir.replace(/\\/g, "/")}"`
    );

  const prevSchema = fs.existsSync(testSchemaPath) ? fs.readFileSync(testSchemaPath, "utf8") : null;
  const schemaChanged = prevSchema !== sqliteSchema || !fs.existsSync(path.join(testClientDir, "index.js"));
  if (schemaChanged) {
    fs.writeFileSync(testSchemaPath, sqliteSchema, "utf8");
  }

  try {
    const prismaCli = path.resolve(process.cwd(), "node_modules/prisma/build/index.js");
    if (schemaChanged) {
      execSync(`"${process.execPath}" "${prismaCli}" generate --schema="${testSchemaPath}"`, {
        env: {
          ...process.env,
          DATABASE_URL: testDbUrl,
        },
        stdio: "pipe",
      });
    }
    execSync(`"${process.execPath}" "${prismaCli}" db push --schema="${testSchemaPath}" --skip-generate --accept-data-loss`, {
      env: {
        ...process.env,
        DATABASE_URL: testDbUrl,
      },
      stdio: "pipe",
    });
  } catch (err: any) {
    const errorOutput = err.stderr ? err.stderr.toString() : err.message;
    throw new Error(`[FATAL] Failed to initialize isolated test database schema: ${errorOutput}`);
  }

  return async () => {
    // Teardown: Do not delete database files while worker connections are closing.
    // Preserving prisma/test.db post-run avoids SQLite file lock races and allows debugging.
  };
}

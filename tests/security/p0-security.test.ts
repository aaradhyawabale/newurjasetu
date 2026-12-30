import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";

describe("P0 Security Hardening — Batch 1 (Failing-First Spec)", () => {
  const originalSessionSecret = process.env.SESSION_SECRET;
  const originalNugenKey = process.env.NUGEN_API_KEY;

  beforeEach(() => {
    process.env.SESSION_SECRET = "test_secret_at_least_32_characters_long_123456";
  });

  afterEach(() => {
    if (originalSessionSecret !== undefined) {
      process.env.SESSION_SECRET = originalSessionSecret;
    } else {
      delete process.env.SESSION_SECRET;
    }
    if (originalNugenKey !== undefined) {
      process.env.NUGEN_API_KEY = originalNugenKey;
    } else {
      delete process.env.NUGEN_API_KEY;
    }
  });

  it("AUD-001: fails fast when SESSION_SECRET is missing or shorter than 32 chars", async () => {
    const { createSessionToken, verifySessionToken } = await import("@/server/auth/session");

    delete process.env.SESSION_SECRET;
    await expect(
      createSessionToken({ userId: "u1", email: "a@b.com" })
    ).rejects.toThrow(/SESSION_SECRET/i);

    process.env.SESSION_SECRET = "too_short_secret";
    await expect(
      createSessionToken({ userId: "u1", email: "a@b.com" })
    ).rejects.toThrow(/SESSION_SECRET/i);

    // Rejects tokens forged with the historical hardcoded fallback
    process.env.SESSION_SECRET = "valid_runtime_secret_longer_than_32_chars_abc";
    const forgedToken = await new SignJWT({ userId: "u1", email: "a@b.com" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode("urjasetu_fallback_secret_key_32chars_long!"));

    const verified = await verifySessionToken(forgedToken);
    expect(verified).toBeNull();
  });

  it("AUD-003a: /api/copilot/configure disables runtime .env.local writes and env mutation", async () => {
    const { createSessionToken, hashPassword } = await import("@/server/auth/session");
    const { prisma } = await import("@/server/db/prisma");
    const { POST } = await import("@/app/api/copilot/configure/route");

    const user = await prisma.user.create({
      data: {
        email: `sec-cfg-${Date.now()}@urjasetu.test`,
        passwordHash: await hashPassword("ValidPass123!"),
        name: "Sec Tester",
      },
    });
    const token = await createSessionToken({ userId: user.id, email: user.email });
    const envLocalPath = path.resolve(process.cwd(), ".env.local");
    const existedBefore = fs.existsSync(envLocalPath);
    const contentBefore = existedBefore ? fs.readFileSync(envLocalPath, "utf8") : null;
    process.env.NUGEN_API_KEY = "initial-safe-key";

    const req = new NextRequest("http://localhost:3000/api/copilot/configure", {
      method: "POST",
      headers: {
        cookie: `urjasetu_session=${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ apiKey: "nugen-injected-evil-key-99999" }),
    });

    const res = await POST(req);
    expect([403, 410]).toContain(res.status);
    expect(process.env.NUGEN_API_KEY).toBe("initial-safe-key");
    if (!existedBefore) {
      expect(fs.existsSync(envLocalPath)).toBe(false);
    } else {
      expect(fs.readFileSync(envLocalPath, "utf8")).toBe(contentBefore);
    }
  });

  it("AUD-003b: diagnostics never expose key substrings or resolved DNS IP addresses", async () => {
    const { runNuGenConnectionDiagnostic } = await import("@/server/ai/diagnostic");
    const testKey = "nugen-sensitive-diagnostic-key-7788";
    const diag = await runNuGenConnectionDiagnostic(testKey);
    const serialized = JSON.stringify(diag);

    expect(serialized).not.toContain("nugen-se");
    expect(serialized).not.toContain("7788");
    expect((diag.auth as any).keyMasked).toBeUndefined();
    expect((diag.dns as any).addresses).toBeUndefined();
  });

  it("AUD-005a: next.config.mjs never pairs wildcard Access-Control-Allow-Origin with Credentials=true", async () => {
    const cfg = await import("../../next.config.mjs");
    const configObj = cfg.default;
    const headerRules = await configObj.headers();
    for (const rule of headerRules) {
      const map = new Map(rule.headers.map((h: any) => [h.key, h.value]));
      if (map.get("Access-Control-Allow-Credentials") === "true") {
        expect(map.get("Access-Control-Allow-Origin")).not.toBe("*");
      }
    }
  });

  it("AUD-004: DEPLOYMENT.md and prisma/seed.ts contain no hardcoded Supabase DB password or JWT_SECRET mismatch", () => {
    const deployment = fs.readFileSync(path.resolve(process.cwd(), "DEPLOYMENT.md"), "utf8");
    expect(deployment).not.toMatch(/postgresql:\/\/[^<\s]+:[^<\s]+@aws-0-/i);
    expect(deployment).not.toMatch(/UrjaSetuDemo2026!/i);
    expect(deployment).not.toContain("`JWT_SECRET`");
    expect(deployment).toContain("`SESSION_SECRET`");

    const seed = fs.readFileSync(path.resolve(process.cwd(), "prisma/seed.ts"), "utf8");
    expect(seed).not.toMatch(/UrjaSetuDemo2026!/i);
  });
});

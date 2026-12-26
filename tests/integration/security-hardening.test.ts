import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import nextConfig from "../../next.config.mjs";
import { createSessionToken, verifySessionToken } from "@/server/auth/session";
import { prisma } from "@/server/db/prisma";
import { GET as plansGET, POST as plansPOST } from "@/app/api/plans/route";
import { extractPlanOwnerId, sanitizePlanForClient } from "@/server/plans/ownership";
import { GET as planByIdGET, PATCH as planByIdPATCH, DELETE as planByIdDELETE } from "@/app/api/plans/[id]/route";
import { POST as planForwardPOST } from "@/app/api/plans/[id]/forward/route";
import { POST as planVersionPOST } from "@/app/api/plans/[id]/version/route";

describe("Security Hardening Regression Tests (Phase 5)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  describe("Session Secret Enforcement (src/server/auth/session.ts)", () => {
    it("throws in production when SESSION_SECRET is unset or too short", async () => {
      (process.env as any).NODE_ENV = "production";
      delete process.env.SESSION_SECRET;

      await expect(
        createSessionToken({ userId: "u1", email: "u1@example.com" })
      ).rejects.toThrow(/SESSION_SECRET/);

      process.env.SESSION_SECRET = "short";
      await expect(
        createSessionToken({ userId: "u1", email: "u1@example.com" })
      ).rejects.toThrow(/SESSION_SECRET/);
    });

    it("signs and verifies JWT cleanly when SESSION_SECRET >= 16 chars is set", async () => {
      (process.env as any).NODE_ENV = "production";
      process.env.SESSION_SECRET = "test-strong-secret-key-at-least-32-chars!";
      const token = await createSessionToken({ userId: "u1", email: "u1@example.com", name: "Alice" });
      const verified = await verifySessionToken(token);
      expect(verified?.userId).toBe("u1");
      expect(verified?.email).toBe("u1@example.com");
    });

    it("uses random ephemeral secret in non-production without any hardcoded fallback string", async () => {
      (process.env as any).NODE_ENV = "test";
      delete process.env.SESSION_SECRET;
      const token = await createSessionToken({ userId: "u2", email: "u2@example.com" });
      expect((await verifySessionToken(token))?.userId).toBe("u2");
    });
  });

  describe("CORS Hardening (next.config.mjs)", () => {
    it("does NOT emit wildcard Access-Control-Allow-Origin when FRONTEND_URL is unset or '*'", async () => {
      delete process.env.FRONTEND_URL;
      const headersEmpty = await (nextConfig as any).headers();
      const apiHeadersEmpty = headersEmpty[0].headers;
      expect(apiHeadersEmpty.some((h: any) => h.key === "Access-Control-Allow-Origin")).toBe(false);
      expect(apiHeadersEmpty.some((h: any) => h.key === "Access-Control-Allow-Credentials")).toBe(false);
      expect(apiHeadersEmpty.some((h: any) => h.key === "X-Content-Type-Options" && h.value === "nosniff")).toBe(true);

      process.env.FRONTEND_URL = "*";
      const headersWild = await (nextConfig as any).headers();
      expect(headersWild[0].headers.some((h: any) => h.key === "Access-Control-Allow-Origin")).toBe(false);
    });

    it("emits exact normalized origin with Vary: Origin when FRONTEND_URL is valid", async () => {
      process.env.FRONTEND_URL = "https://urjasetu.vercel.app/";
      const headers = await (nextConfig as any).headers();
      const apiHeaders = headers[0].headers;
      expect(apiHeaders.find((h: any) => h.key === "Access-Control-Allow-Origin")?.value).toBe("https://urjasetu.vercel.app");
      expect(apiHeaders.find((h: any) => h.key === "Access-Control-Allow-Credentials")?.value).toBe("true");
      expect(apiHeaders.find((h: any) => h.key === "Vary")?.value).toBe("Origin");
    });
  });

  describe("/api/plans/* Authentication & Ownership Enforcement", () => {
    it("rejects unauthenticated requests across ALL /api/plans/* routes with 401", async () => {
      expect((await plansGET(new NextRequest("http://localhost:3000/api/plans"))).status).toBe(401);
      expect(
        (await plansPOST(new NextRequest("http://localhost:3000/api/plans", { method: "POST", body: JSON.stringify({ title: "x" }) }))).status
      ).toBe(401);
      expect(
        (await planByIdGET(new NextRequest("http://localhost:3000/api/plans/p1"), { params: { id: "p1" } })).status
      ).toBe(401);
      expect(
        (await planByIdPATCH(new NextRequest("http://localhost:3000/api/plans/p1", { method: "PATCH", body: "{}" }), { params: { id: "p1" } })).status
      ).toBe(401);
      expect(
        (await planByIdDELETE(new NextRequest("http://localhost:3000/api/plans/p1", { method: "DELETE" }), { params: { id: "p1" } })).status
      ).toBe(401);
      expect(
        (await planForwardPOST(new NextRequest("http://localhost:3000/api/plans/p1/forward", { method: "POST", body: JSON.stringify({ recipient: "PMC" }) }), { params: { id: "p1" } })).status
      ).toBe(401);
      expect(
        (await planVersionPOST(new NextRequest("http://localhost:3000/api/plans/p1/version", { method: "POST", body: "{}" }), { params: { id: "p1" } })).status
      ).toBe(401);
    });

    it("enforces owner-only access and prevents cross-user IDOR/overwrite/delete/forward/version", async () => {
      process.env.SESSION_SECRET = "test-strong-secret-key-at-least-32-chars!";
      const attackerToken = await createSessionToken({ userId: "user-attacker", email: "b@example.com" });

      vi.spyOn(prisma.user, "findUnique").mockResolvedValue({
        id: "user-attacker",
        email: "b@example.com",
        name: "Attacker",
        passwordHash: "x",
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any);

      vi.spyOn(prisma.plan, "findUnique").mockResolvedValue({
        id: "plan-victim",
        title: "Victim Plan",
        status: "Draft",
        isDeleted: false,
        inputsSnapshot: JSON.stringify({ budgetHa: 20, _ownerUserId: "user-victim" }),
        outputsSnapshot: "{}",
        sections: "{}",
        notes: "",
        createdAt: new Date(),
        updatedAt: new Date(),
        versions: [],
        events: [],
      } as any);

      const authHeaders = { cookie: `urjasetu_session=${attackerToken}` };

      expect((await planByIdGET(new NextRequest("http://localhost:3000/api/plans/plan-victim", { headers: authHeaders }), { params: { id: "plan-victim" } })).status).toBe(404);
      expect((await planByIdPATCH(new NextRequest("http://localhost:3000/api/plans/plan-victim", { method: "PATCH", headers: authHeaders, body: JSON.stringify({ title: "Hijacked" }) }), { params: { id: "plan-victim" } })).status).toBe(404);
      expect((await planByIdDELETE(new NextRequest("http://localhost:3000/api/plans/plan-victim", { method: "DELETE", headers: authHeaders }), { params: { id: "plan-victim" } })).status).toBe(404);
      expect((await planForwardPOST(new NextRequest("http://localhost:3000/api/plans/plan-victim/forward", { method: "POST", headers: authHeaders, body: JSON.stringify({ recipient: "PMC" }) }), { params: { id: "plan-victim" } })).status).toBe(404);
      expect((await planVersionPOST(new NextRequest("http://localhost:3000/api/plans/plan-victim/version", { method: "POST", headers: authHeaders, body: JSON.stringify({ versionName: "v1" }) }), { params: { id: "plan-victim" } })).status).toBe(404);
      expect((await plansPOST(new NextRequest("http://localhost:3000/api/plans", { method: "POST", headers: authHeaders, body: JSON.stringify({ id: "plan-victim", title: "Overwrite" }) }))).status).toBe(404);
    });

    it("strips internal _ownerUserId metadata before returning plan JSON to client", () => {
      const plan = { id: "p1", inputsSnapshot: JSON.stringify({ budgetHa: 15, _ownerUserId: "secret-uid" }) };
      expect(extractPlanOwnerId(plan.inputsSnapshot)).toBe("secret-uid");
      const clean = sanitizePlanForClient(plan);
      expect(clean.inputsSnapshot).not.toContain("_ownerUserId");
      expect(JSON.parse(clean.inputsSnapshot)).toEqual({ budgetHa: 15 });
    });
  });
});

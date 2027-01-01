import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as copilotGET, POST as copilotPOST } from "@/app/api/copilot/route";
import { GET as healthGET } from "@/app/api/copilot/health/route";
import { POST as configurePOST } from "@/app/api/copilot/configure/route";
import { hashPassword, createSessionToken } from "@/server/auth/session";
import { prisma } from "@/server/db/prisma";

describe("NuGen Copilot API Contract Tests", () => {
  let userToken: string;

  beforeEach(async () => {
    const pwd = await hashPassword("password123!");
    const unique = `${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
    const user = await prisma.user.create({
      data: {
        email: `contract-${unique}@urjasetu.local`,
        passwordHash: pwd,
        name: "Contract Tester",
      },
    });
    userToken = await createSessionToken({ userId: user.id, email: user.email, name: user.name });
  });

  describe("GET /api/copilot/health Contract", () => {
    it("returns sanitized non-leaking health check payload without internal DNS or key details", async () => {
      const res = await healthGET();
      expect(res.status).toBe(200);

      const json = await res.json();
      expect(json).toHaveProperty("ok");
      expect(typeof json.ok).toBe("boolean");

      if (json.ok) {
        expect(typeof json.latencyMs).toBe("number");
      } else {
        expect(json).toHaveProperty("status");
        expect(json).toHaveProperty("errorType");
        expect(json).toHaveProperty("hint");
      }

      expect(json).not.toHaveProperty("dns");
      expect(json).not.toHaveProperty("keyMasked");
    });
  });

  describe("POST /api/copilot/configure Security Contract", () => {
    it("rejects unauthenticated requests with 401", async () => {
      const req = new NextRequest("http://localhost:3000/api/copilot/configure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: "test-key" }),
      });
      const res = await configurePOST(req);
      expect(res.status).toBe(401);
    });

    it("rejects runtime .env.local mutation with 403 RUNTIME_ENV_MUTATION_DISABLED even when authenticated", async () => {
      const rawKey = "nugen-contract-test-secret-12345";
      const req = new NextRequest("http://localhost:3000/api/copilot/configure", {
        method: "POST",
        headers: {
          cookie: `urjasetu_session=${userToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          apiKey: rawKey,
          model: "meta-llama/Llama-3.2-3B-Instruct",
        }),
      });
      const res = await configurePOST(req);
      expect(res.status).toBe(403);

      const json = await res.json();
      expect(json.success).toBe(false);
      expect(json.code).toBe("RUNTIME_ENV_MUTATION_DISABLED");
      expect(JSON.stringify(json)).not.toContain(rawKey);
    });
  });

  describe("POST /api/copilot Contract", () => {
    it("returns valid fallback structure when cloud is unconfigured but fallbackToLocal=true", async () => {
      const originalKey = process.env.NUGEN_API_KEY;
      delete process.env.NUGEN_API_KEY;

      try {
        const req = new NextRequest("http://localhost:3000/api/copilot", {
          method: "POST",
          headers: {
            cookie: `urjasetu_session=${userToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            message: "What is the surface temperature in Kasba Peth?",
            fallbackToLocal: true,
          }),
        });

        const res = await copilotPOST(req);
        expect(res.status).toBe(200);

        const json = await res.json();
        expect(json).toHaveProperty("reply");
        expect(typeof json.reply).toBe("string");
        expect(json).toHaveProperty("engineSource", "local_gis_engine");
        expect(json).toHaveProperty("cloudUnavailable", true);
        expect(json).toHaveProperty("modelUsed");
        expect(json).toHaveProperty("assumptions");
        expect(Array.isArray(json.assumptions)).toBe(true);
        expect(json).toHaveProperty("missingEvidence");
        expect(Array.isArray(json.missingEvidence)).toBe(true);
      } finally {
        if (originalKey) {
          process.env.NUGEN_API_KEY = originalKey;
        }
      }
    });
  });
});

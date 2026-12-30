import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { prisma } from "@/server/db/prisma";
import { hashPassword, createSessionToken } from "@/server/auth/session";

describe("P0 Security Hardening — Batch 2 (Plans Auth, Rate Limit, Headers, Error Leakage)", () => {
  let user1Id: string;
  let user2Id: string;
  let user1Token: string;
  let user2Token: string;

  beforeEach(async () => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const pwd = await hashPassword("StrongPass123!");
    const u1 = await prisma.user.create({
      data: { email: `p0b2-u1-${suffix}@urjasetu.test`, passwordHash: pwd, name: "User One" },
    });
    const u2 = await prisma.user.create({
      data: { email: `p0b2-u2-${suffix}@urjasetu.test`, passwordHash: pwd, name: "User Two" },
    });
    user1Id = u1.id;
    user2Id = u2.id;
    user1Token = await createSessionToken({ userId: u1.id, email: u1.email, name: u1.name });
    user2Token = await createSessionToken({ userId: u2.id, email: u2.email, name: u2.name });
  });

  it("AUD-002a: rejects unauthenticated access to all /api/plans/* endpoints with 401", async () => {
    const { GET: listPlans, POST: createPlan } = await import("@/app/api/plans/route");
    const { GET: getPlan, PATCH: patchPlan, DELETE: deletePlan } = await import("@/app/api/plans/[id]/route");
    const { POST: versionPlan } = await import("@/app/api/plans/[id]/version/route");
    const { POST: forwardPlan } = await import("@/app/api/plans/[id]/forward/route");

    expect((await listPlans(new NextRequest("http://localhost:3000/api/plans"))).status).toBe(401);
    expect(
      (
        await createPlan(
          new NextRequest("http://localhost:3000/api/plans", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Anon" }),
          })
        )
      ).status
    ).toBe(401);
    expect(
      (await getPlan(new NextRequest("http://localhost:3000/api/plans/p1"), { params: { id: "p1" } })).status
    ).toBe(401);
    expect(
      (
        await patchPlan(
          new NextRequest("http://localhost:3000/api/plans/p1", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: "X" }),
          }),
          { params: { id: "p1" } }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await deletePlan(new NextRequest("http://localhost:3000/api/plans/p1", { method: "DELETE" }), {
          params: { id: "p1" },
        })
      ).status
    ).toBe(401);
    expect(
      (
        await versionPlan(
          new NextRequest("http://localhost:3000/api/plans/p1/version", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ versionName: "v1" }),
          }),
          { params: { id: "p1" } }
        )
      ).status
    ).toBe(401);
    expect(
      (
        await forwardPlan(
          new NextRequest("http://localhost:3000/api/plans/p1/forward", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ recipient: "PMC" }),
          }),
          { params: { id: "p1" } }
        )
      ).status
    ).toBe(401);
  });

  it("AUD-002b: enforces strict plan ownership across users and quarantines legacy null-owner rows", async () => {
    const { GET: listPlans, POST: createPlan } = await import("@/app/api/plans/route");
    const { GET: getPlan, PATCH: patchPlan, DELETE: deletePlan } = await import("@/app/api/plans/[id]/route");
    const { POST: versionPlan } = await import("@/app/api/plans/[id]/version/route");
    const { POST: forwardPlan } = await import("@/app/api/plans/[id]/forward/route");

    // Legacy null-userId row
    const orphanPlan = await prisma.plan.create({
      data: { title: "Legacy Orphan Plan" },
    });

    // User 1 creates own plan
    const createRes = await createPlan(
      new NextRequest("http://localhost:3000/api/plans", {
        method: "POST",
        headers: {
          cookie: `urjasetu_session=${user1Token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ title: "User 1 Plan" }),
      })
    );
    expect(createRes.status).toBe(200);
    const createdJson = await createRes.json();
    const u1PlanId = createdJson.data.id;

    // User 2 list must exclude User 1 plan and orphan plan
    const listU2 = await listPlans(
      new NextRequest("http://localhost:3000/api/plans", {
        headers: { cookie: `urjasetu_session=${user2Token}` },
      })
    );
    const listU2Json = await listU2.json();
    expect(listU2Json.data.map((p: any) => p.id)).not.toContain(u1PlanId);
    expect(listU2Json.data.map((p: any) => p.id)).not.toContain(orphanPlan.id);

    // User 2 cannot read, overwrite via POST id upsert, patch, version, forward, or delete User 1's plan or orphan
    for (const targetId of [u1PlanId, orphanPlan.id]) {
      expect(
        (
          await getPlan(new NextRequest(`http://localhost:3000/api/plans/${targetId}`, {
            headers: { cookie: `urjasetu_session=${user2Token}` },
          }), { params: { id: targetId } })
        ).status
      ).toBe(404);

      expect(
        (
          await createPlan(
            new NextRequest("http://localhost:3000/api/plans", {
              method: "POST",
              headers: {
                cookie: `urjasetu_session=${user2Token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ id: targetId, title: "Hijacked" }),
            })
          )
        ).status
      ).toBe(404);

      expect(
        (
          await patchPlan(
            new NextRequest(`http://localhost:3000/api/plans/${targetId}`, {
              method: "PATCH",
              headers: {
                cookie: `urjasetu_session=${user2Token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ title: "Hijacked" }),
            }),
            { params: { id: targetId } }
          )
        ).status
      ).toBe(404);

      expect(
        (
          await versionPlan(
            new NextRequest(`http://localhost:3000/api/plans/${targetId}/version`, {
              method: "POST",
              headers: {
                cookie: `urjasetu_session=${user2Token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ versionName: "vX" }),
            }),
            { params: { id: targetId } }
          )
        ).status
      ).toBe(404);

      expect(
        (
          await forwardPlan(
            new NextRequest(`http://localhost:3000/api/plans/${targetId}/forward`, {
              method: "POST",
              headers: {
                cookie: `urjasetu_session=${user2Token}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ recipient: "PMC" }),
            }),
            { params: { id: targetId } }
          )
        ).status
      ).toBe(404);

      expect(
        (
          await deletePlan(
            new NextRequest(`http://localhost:3000/api/plans/${targetId}`, {
              method: "DELETE",
              headers: { cookie: `urjasetu_session=${user2Token}` },
            }),
            { params: { id: targetId } }
          )
        ).status
      ).toBe(404);
    }
  });

  it("AUD-005b: rate-limits login attempts and rejects unauthenticated candidates POST", async () => {
    const { POST: loginPOST } = await import("@/app/api/auth/login/route");
    const { POST: candidatesPOST } = await import("@/app/api/interventions/candidates/route");
    const { POST: heatPOST } = await import("@/app/api/heat/route");

    const unauthCand = await candidatesPOST(
      new NextRequest("http://localhost:3000/api/interventions/candidates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studyAreaId: "pune-pmc" }),
      })
    );
    expect(unauthCand.status).toBe(401);

    const badHeat = await heatPOST(
      new NextRequest("http://localhost:3000/api/heat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat: 999, lng: 73.85 }),
      })
    );
    expect(badHeat.status).toBe(400);

    let got429 = false;
    for (let i = 0; i < 15; i++) {
      const res = await loginPOST(
        new NextRequest("http://localhost:3000/api/auth/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.42",
          },
          body: JSON.stringify({ email: "nobody@example.com", password: "wrong" }),
        })
      );
      if (res.status === 429) {
        got429 = true;
        break;
      }
    }
    expect(got429).toBe(true);
  }, 15000);

  it("AUD-006: sanitizes Content-Disposition filenames and suppresses raw 500 internal error leakage", async () => {
    const { handleRouteError, sanitizeHeaderFilename } = await import("@/server/utils/response");
    const cleaned = sanitizeHeaderFilename('Zone"\r\nX-Injected: bad/..\\name;foo');
    expect(cleaned).not.toMatch(/["\r\n;/\\]/);

    const leaked = handleRouteError(new Error("postgresql://postgres:SECRET@db.internal:5432 failed"));
    expect(leaked.status).toBe(500);
    const leakedJson = await leaked.json();
    expect(leakedJson.message).not.toContain("SECRET");
    expect(leakedJson.message).not.toContain("postgresql://");
  });

  it("AUD-002c: verifies additive Plan.userId up and down migration on a disposable SQLite copy", async () => {
    const { execPythonCode } = await import("../python-helper");
    const upSqlPath = path.resolve(process.cwd(), "prisma/migrations/20261230_add_plan_userid/migration.sql");
    const downSqlPath = path.resolve(process.cwd(), "prisma/migrations/20261230_add_plan_userid/down.sql");
    expect(fs.existsSync(upSqlPath)).toBe(true);
    expect(fs.existsSync(downSqlPath)).toBe(true);
    const upSql = fs.readFileSync(upSqlPath, "utf8");
    expect(upSql).toMatch(/ADD COLUMN.*"userId"/i);
    expect(upSql).not.toMatch(/DROP COLUMN|DROP TABLE/i);

    const tmpDb = path.resolve(process.cwd(), "prisma/test-migration-disposable.db");
    if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);

    try {
      const pyScript = `
import sqlite3, pathlib
db_path = r"${tmpDb.replace(/\\/g, "/")}"
up_sql = pathlib.Path(r"${upSqlPath.replace(/\\/g, "/")}").read_text(encoding="utf-8")
down_sql = pathlib.Path(r"${downSqlPath.replace(/\\/g, "/")}").read_text(encoding="utf-8")
con = sqlite3.connect(db_path)
con.execute('CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "email" TEXT UNIQUE);')
con.execute('CREATE TABLE "Plan" ("id" TEXT PRIMARY KEY, "title" TEXT NOT NULL);')
con.execute('INSERT INTO "User" VALUES ("u1", "a@b.com");')
con.execute('INSERT INTO "Plan" VALUES ("legacy-1", "Legacy Plan");')
con.executescript(up_sql)
cols = [r[1] for r in con.execute('PRAGMA table_info("Plan")').fetchall()]
assert "userId" in cols, f"Missing userId after up migration: {cols}"
legacy_row = con.execute('SELECT id, title, userId FROM "Plan" WHERE id = "legacy-1"').fetchone()
assert legacy_row == ("legacy-1", "Legacy Plan", None), f"Legacy row mutated: {legacy_row}"
con.execute('INSERT INTO "Plan" ("id", "title", "userId") VALUES ("owned-1", "Owned Plan", "u1");')
con.executescript(down_sql)
cols_after_down = [r[1] for r in con.execute('PRAGMA table_info("Plan")').fetchall()]
assert "userId" not in cols_after_down, f"userId still present after down migration: {cols_after_down}"
assert con.execute('SELECT COUNT(*) FROM "Plan"').fetchone()[0] == 2
con.close()
print("MIGRATION_UP_DOWN_OK")
`;
      const out = execPythonCode(pyScript);
      expect(out).toContain("MIGRATION_UP_DOWN_OK");
    } finally {
      if (fs.existsSync(tmpDb)) fs.unlinkSync(tmpDb);
    }
  });
});

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { executeGetModelCardTool } from "@/server/ai/advisor";
import { generateHeatPlannerResponse } from "@/server/ai/heat-responder";
import { MOCK_MODEL_CARD } from "@/api/mock/data";
import { clearPriorityCache } from "@/server/priority/loader";

const ROOT = process.cwd();

describe("Phase 4.1: Synthetic Prototype Labelling & Fabricated Metric Removal", () => {
  it("v1 model_card.json removes fabricated 0.96 held-out RMSE and labels synthetic prototype", () => {
    const mc = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/data/priority/model_card.json"), "utf8")
    );
    expect(mc.is_validated).toBe(false);
    expect(mc.prototype_status).toBe("synthetic_prototype_unvalidated");
    expect(mc.metrics.held_out_scene_rmse_celsius).toBeNull();
    expect(mc.metrics.held_out_scene_mae_celsius).toBeNull();
  });

  it("v1 solar_model_card.json removes fabricated synthetic SCADA R2 and labels prototype", () => {
    const sc = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/data/priority/solar_model_card.json"), "utf8")
    );
    expect(sc.is_validated).toBe(false);
    expect(sc.prototype_status).toBe("synthetic_prototype_unvalidated");
    for (const p of sc.dataset_plants) {
      expect(p.r2_score).toBeNull();
      expect(p.rmse_kw).toBeNull();
    }
  });

  it("v1 green_loss.json marks metadata as synthetic prototype unvalidated", () => {
    const gl = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/data/priority/green_loss.json"), "utf8")
    );
    expect(gl.metadata.is_validated).toBe(false);
    expect(gl.metadata.prototype_status).toBe("synthetic_prototype_unvalidated");
  });

  it("AI tools, responder, and mock model card do not present fabricated 0.96 held-out RMSE", () => {
    expect(MOCK_MODEL_CARD.held_out_rmse_c).toBeNull();
    const prev = process.env.URJASETU_HEAT_MODEL_VERSION;
    try {
      process.env.URJASETU_HEAT_MODEL_VERSION = "v1";
      clearPriorityCache();
      const card = executeGetModelCardTool();
      expect(card.is_validated).toBe(false);
      expect(card.metrics.held_out_scene_rmse_c).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.URJASETU_HEAT_MODEL_VERSION;
      else process.env.URJASETU_HEAT_MODEL_VERSION = prev;
      clearPriorityCache();
    }

    const r1 = generateHeatPlannerResponse("What is the ensemble robustness?");
    expect(r1.reply.toLowerCase()).toContain("synthetic prototype");
    expect(r1.reply).not.toContain("held-out scene RMSE of 0.96°C");

    const r2 = generateHeatPlannerResponse("Explain the quality gate status");
    expect(r2.reply.toLowerCase()).toContain("synthetic prototype");
  });
});

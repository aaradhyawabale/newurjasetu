import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  clearPriorityCache,
  getActiveModelVersion,
  getPriorityCellsSync,
  getPriorityModelCardSync,
  getGreenLossDataSync,
  getSolarModelCardSync,
} from "@/server/priority/loader";

const ROOT = process.cwd();
const VENV_PYTHON = path.join(ROOT, ".venv", "Scripts", "python.exe");

describe("Phase 4.2-4.6: v2 Real-Satellite Feature Flag & Training/Serving Parity", () => {
  const prevEnv = process.env.URJASETU_HEAT_MODEL_VERSION;

  afterEach(() => {
    if (prevEnv === undefined) {
      delete process.env.URJASETU_HEAT_MODEL_VERSION;
    } else {
      process.env.URJASETU_HEAT_MODEL_VERSION = prevEnv;
    }
    clearPriorityCache();
  });

  it("switches cleanly between v1 (synthetic prototype) and v2 (validated real-satellite) via URJASETU_HEAT_MODEL_VERSION", () => {
    process.env.URJASETU_HEAT_MODEL_VERSION = "v1";
    clearPriorityCache();
    expect(getActiveModelVersion()).toBe("v1");
    const cardV1: any = getPriorityModelCardSync();
    expect(cardV1.is_validated).toBe(false);
    expect(cardV1.metrics.held_out_scene_rmse_celsius).toBeNull();
    const glV1: any = getGreenLossDataSync();
    expect(glV1.metadata.total_loss_cells).toBe(632);

    process.env.URJASETU_HEAT_MODEL_VERSION = "v2";
    clearPriorityCache();
    expect(getActiveModelVersion()).toBe("v2");
    const cardV2: any = getPriorityModelCardSync();
    expect(cardV2.is_validated).toBe(true);
    expect(cardV2.framework).toBe("hist_gbm");
    expect(cardV2.metrics.held_out_scene_rmse_celsius).toBeCloseTo(2.1038, 3);
    expect(cardV2.metrics.held_out_scene_r2).toBeCloseTo(0.6716, 3);
    const cellsV2 = getPriorityCellsSync();
    expect(cellsV2).toHaveLength(8303);
    const glV2: any = getGreenLossDataSync();
    expect(glV2.metadata.total_loss_cells).toBe(40);
    const solarV2: any = getSolarModelCardSync();
    expect(solarV2.version).toBe("2.0.0");
  });

  it("proves training/serving feature parity for serialized v2 model artifact against held-out 2025-04-27 scene", () => {
    const pyScript = `
import json, pickle, numpy as np, pandas as pd
from sklearn.metrics import mean_squared_error, r2_score
with open("data/pipeline_output/v2/model_artifact_v2.pkl", "rb") as f:
    art = pickle.load(f)
with open("public/data/priority/v2/model_card.json", "r", encoding="utf-8") as f:
    card = json.load(f)
df = pd.read_csv("data/pipeline_output/v2/training_table_100m_v2.csv")
test_df = df[df["split"] == "test_holdout"].dropna(subset=art["features"] + ["lst_anomaly_c"])
assert art["features"] == card["features"], "Feature order mismatch!"
preds = art["model"].predict(test_df[art["features"]].to_numpy(dtype=np.float64))
rmse = float(np.sqrt(mean_squared_error(test_df["lst_anomaly_c"], preds)))
r2 = float(r2_score(test_df["lst_anomaly_c"], preds))
print(json.dumps({"n": len(test_df), "rmse": rmse, "r2": r2, "card_rmse": card["metrics"]["held_out_scene_rmse_celsius"], "has_nan": bool(np.isnan(preds).any())}))
`;
    const out = execFileSync(VENV_PYTHON, ["-c", pyScript], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 60000,
    });
    const parsed = JSON.parse(out.trim().split("\n").pop()!);
    expect(parsed.has_nan).toBe(false);
    expect(parsed.n).toBe(75113);
    expect(parsed.rmse).toBeCloseTo(parsed.card_rmse, 3);
    expect(parsed.r2).toBeGreaterThan(0.65);
  });
});

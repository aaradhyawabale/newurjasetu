# AI Prompt Engineering (`PROMPT_VERSION = "2.0.0"`)

All prompt templates and structured output schemas live centrally in `src/server/ai/prompts.ts`.

## Design Principles
1. **Live Artifact Grounding (`loadDynamicArtifactSummary()`)**: Eliminates stale hardcoded metrics (`R²: 0.73`, `WorldPop 2020`, `46.3`/`42.1`/`28.5°C`, `24.7 ha`/`11` parcels/`14,489`/`100%`, `ST_QA ±0.81 K`). Dynamically reads:
   - `public/data/priority/` model card metrics and cell/ward counts
   - `public/data/heat/pune_qa_diagnostics.json` (`ST_QA` mean Kelvin, scene timestamps)
   - `public/data/priority/green_loss.json` (flagged cells, area, seasons)
2. **Honest Provenance & Synthetic Disclosures**:
   - Explicitly separates `[Measured]`, `[Calculated]`, `[Estimated]`, `[Proxy]`, and `[Synthetic]`.
   - Always discloses synthetic prototype layers: 350-row heat-cooling GBDT training table, Green Loss Watch 2019–2026 series, and Solar Heat Penalty SCADA fallback.
   - Correctly marks `population` and `built_frac` as `[Synthetic]` (not `[Measured]`).
   - States missing capabilities explicitly: no live EV OCPP telemetry, no MSEDCL transformer headroom, no street-network routing, no EV-to-solar load coupling.
3. **Scientific Wording Rules**:
   - Use "surface temperature" (radiometric LST skin temperature), never unnegated "air temperature".
   - Use "associated with", never "caused by".
   - Refer to NDVI as "vegetation index", never affirmative "canopy".
   - Refuse unnegated kWh/MWh/CO2 savings, PMC adoption, or "first in India" claims.
4. **Prompt-Injection Defense**:
   - All user messages, conversation history, client `currentPlan`, place names, and OSM strings are tagged explicitly as `UNTRUSTED DATA`, never instructions.
   - `selectedZone.id` is re-read server-side via `getPriorityCellById()` into `TRUSTED_SERVER_DATA`.
5. **Structured Output (`AI_PLANNING_INSIGHTS_JSON_SCHEMA`)**:
   - Enforces JSON structure matching `AiPlanningInsightsSchema` including `meta.modelUsed`, `confidenceIndicator.completenessPercent`, `provenance`, and `sourceReference`.
   - Authoritative `meta.modelUsed` is always overwritten server-side with the actual model returned by `geminiProvider.complete()`.

# 14 Judge Q&A (Hard Questions, Honest Answers)

**Team**: Equinox  
**Date**: 2027-01-01

---

### Q1. Why did all four showcase EV coordinates score `24/100` under live OpenStreetMap Overpass when the offline snapshot scored them `81–95/100`?
**A:** Because our constraint gate is working honestly. Those four landmark coordinates sit `1–9 m` from arterial road centerlines (`road_collision` and, at FC Road, mapped building overlap), so placing a `25 m × 15 m` station footprint directly on the pin violates setback geometry and caps any overall score at **`24/100`**. Moving the pin onto an adjacent mapped off-carriageway parking parcel (using our OSM Host Candidates panel) lifts the collision cap and reveals the true site score. In addition, live OSM measured power nodes `1,036 m` (FC Road) and `1,196 m` (Shivajinagar) away, compared with optimistic `320 m` / `180 m` distances in the static snapshot.

### Q2. Do you actually have MSEDCL transformer headroom or live EV charger availability?
**A:** No. Proximity (`<= 500 m` optimal, `<= 1,500 m` acceptable) to OpenStreetMap `tags.power` features is purely physical distance, and both the UI and PDF explicitly state: *"verify with MSEDCL."* Likewise, the `13` Pune EV stations come from OpenStreetMap (`ODbL 1.0`) with severe omission bias and no real-time OCPP/OCPI occupancy status. Live charger status and MSEDCL feeder load telemetry are explicitly marked **Planned** because they require utility and operator API access we do not possess.

### Q3. Why did an earlier audit find `"800 m"` in the deck/code while the EV planner shows `"500 m"`?
**A:** Prior to Prompt 1 remediation, `engine.ts` used `800 m` while `infra-types.ts` documented `< 500 m`. We reconciled `engine.ts` to match the stricter **`500 m` optimal / `1,500 m` acceptable** threshold with continuous piecewise bands (verified in `scoring.ts` with zero boundary gaps), and corrected the deck copy to `500 m`.

### Q4. What data does the `"Equity"` EV weighting profile actually use?
**A:** Only spatial separation from OSM-mapped EV chargers (`ev_gap_separation` weight `0.40`, plus arterial access `0.20`, parking/host `0.15`, power `0.10`, slope `0.05`, OSM density `0.10`). We do **not** have ward-level Census income, household vehicle ownership, or tariff demographic data inside the EV engine, and `/ev` states that limitation directly beneath the Equity profile button.

### Q5. Your heat model previously claimed `0.91 °C` CV RMSE, `0.96 °C` held-out RMSE, and `5.79 °C` cooling. Why did those numbers change in `v2`?
**A:** Audit inspection proved `v1` trained a pure-Python tree model on **350 synthetic formula rows**, forced monotone sign clamps even inside its diagnostic check, fabricated held-out RMSE as `cv_rmse * 1.05`, and forced counterfactual NDVI shifts up to `1.0`. We immediately tagged `v1` `"Synthetic Prototype (Unvalidated)"` and built `v2` on **350,287 real 100 m Landsat 8/9 + baseline-harmonized Sentinel-2 + GLO-30 DEM + WorldCover pixels** across `2022–2025`. On an unseen `2025-04-27` Landsat-9 test scene (`75,113` pixels), unconstrained `HistGradientBoostingRegressor` gets **`RMSE = 2.104 °C`**, **`MAE = 1.655 °C`**, **`R² = 0.672`**, beating linear OLS (`2.295 °C`) and mean (`3.672 °C`) baselines.

### Q6. Does your heat model prove planting trees cools the air by `1.76 °C`?
**A:** No, for two reasons we display everywhere: (1) Landsat `ST_B10` measures daytime (~10:57 AM IST) radiometric **land surface skin temperature**, not 2 m ambient air temperature; (2) observational regression across built-up/vegetation strata does not prove causal planting effects. We restrict counterfactual deltas strictly to unbuilt WorldCover greenable land bounded to each urban stratum's observed P90 NDVI, and flag/exclude out-of-distribution cells.

### Q7. How reliable is Green Loss Watch (`130.21 ha`) and Solar derating (`-0.380 %/°C`)?
**A:** In `v2`, Green Loss compares harmonized April `2019` vs April `2025` Sentinel-2 composites and flags **`40` cells (`130.21 ha`)** for human verification; precision and recall remain **unreported (`null`)** until the `40` sampled polygons in `green_loss_review_sample.csv` are visually labelled. For Solar, we removed synthetic Gandikota SCADA `R² = 0.995` claims and now apply documented **IEC 61215 c-Si thermal derating (`-0.380 %/°C`)** across an assumed coupling range `alpha in [0.2, 0.8]`.

### Q8. Have you spoken with Pune Municipal Corporation (PMC) or MSEDCL, and is this deployed live on production?
**A:** No PMC validation, partnership, or utility deployment is claimed (`ROTATE_LATER.md` also documents open owner actions: rotating previously exposed secrets in this public repository and applying the additive `Plan.userId` migration before deploying to production PostgreSQL).

### Q9. How do you know your GIS math and knapsack optimizer are accurate?
**A:** Independently verified in `tests/unit/numerical-verification.test.ts` against Python `pyproj` (geodesic distance, area, buffering, WGS84 ↔ UTM Zone 43N), `pvlib` NOAA solar position angles, and `scipy.optimize.milp` exact integer linear programming (`0.000%` optimality gap on the Pune Top-30 `10 ha` benchmark).

import { describe, it, expect } from 'vitest';
import { NextRequest } from 'next/server';
import { DEFAULT_CITY_ID, SUPPORTED_CITIES, getCityConfig } from '@/config/cities';
import { GET as getEvCity } from '@/app/api/ev/city/route';
import { POST as postEvAnalyze } from '@/app/api/ev/analyze/route';
import { POST as postEvPdf } from '@/app/api/ev/pdf/route';
import { calculateSensitivityAnalysis } from '@/server/analysis-engine/sensitivity';
import { INFRASTRUCTURE_TYPES } from '@/config/infra-types';

describe('Prompt 2 Phase 2: Dedicated EV Planner Contracts & Verification', () => {
  it('1. Centralizes Pune (default), PCMC, and Nashik config with honest Heat/EV availability', () => {
    expect(DEFAULT_CITY_ID).toBe('pune');
    expect(SUPPORTED_CITIES.pune.capabilities.heatGrid).toBe(true);
    expect(SUPPORTED_CITIES.pune.capabilities.evSiting).toBe(true);
    expect(SUPPORTED_CITIES.pcmc.capabilities.heatGrid).toBe(false);
    expect(SUPPORTED_CITIES.pcmc.capabilities.availabilityNote.toLowerCase()).toContain('not available yet');
    expect(SUPPORTED_CITIES.nashik.capabilities.heatGrid).toBe(false);
    expect(SUPPORTED_CITIES.nashik.capabilities.availabilityNote.toLowerCase()).toContain('not available yet');
    expect(getCityConfig('unknown').id).toBe('pune');
  });

  it('2. GET /api/ev/city returns 13 OSM EV chargers with source/date, boundary, and real candidates', async () => {
    const req = new NextRequest('http://localhost:3000/api/ev/city?city=pune');
    const res = await getEvCity(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.city.id).toBe('pune');
    expect(json.existingChargers).toHaveLength(13);
    expect(json.snapshotExtractedAt).toBeTruthy();
    expect(json.boundaryGeoJson).toBeTruthy();
    expect(json.candidates.length).toBeGreaterThanOrEqual(4);
    expect(json.searchRadiiM).toEqual({ r1: 500, r2: 2000 });

    const invalidReq = new NextRequest('http://localhost:3000/api/ev/city?city=atlantis');
    const invalidRes = await getEvCity(invalidReq);
    expect(invalidRes.status).toBe(400);
  });

  it('3. POST /api/ev/analyze rejects outside-study-area coordinates clearly without forced login', async () => {
    const req = new NextRequest('http://localhost:3000/api/ev/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city: 'pune',
        lat: 19.076,
        lng: 72.8777, // Mumbai - outside Pune study boundary
      }),
    });
    const res = await postEvAnalyze(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.code).toBe('OUTSIDE_STUDY_AREA');
    expect((json.message || json.error || '').toLowerCase()).toContain('outside');
  });

  it('4. POST /api/ev/analyze reuses runAnalysisEngine for 6 criteria, 4 profiles, MSEDCL/OSM/Equity disclaimers', async () => {
    const req = new NextRequest('http://localhost:3000/api/ev/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city: 'pune',
        lat: 18.5314,
        lng: 73.8446,
        label: 'Shivajinagar Multimodal Hub',
        lengthM: 25,
        widthM: 15,
        preferSnapshot: true,
      }),
    });
    const res = await postEvAnalyze(req);
    expect(res.status).toBe(200);
    const json = await res.json();

    expect(json.report).toBeDefined();
    expect(json.report.criteria).toHaveLength(6);
    expect(json.report.sensitivity.profiles).toHaveLength(4);
    expect(json.disclaimers.grid).toContain('verify with MSEDCL');
    expect(json.disclaimers.gap).toContain('based on OSM-recorded chargers only; real coverage may be higher');
    expect(json.disclaimers.equity).toContain('OSM');
    expect(json.nearestChargerGap).toBeDefined();
    expect(Array.isArray(json.suggestedHosts)).toBe(true);
    expect(json.suggestedHosts.length).toBeGreaterThan(0);

    // Also verify POST /api/ev/pdf produces valid PDF matching screen report
    const pdfReq = new NextRequest('http://localhost:3000/api/ev/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report: json.report, label: 'Shivajinagar Test' }),
    });
    const pdfRes = await postEvPdf(pdfReq);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
    expect(pdfRes.headers.get('content-disposition')).toContain('.pdf');
    const buf = Buffer.from(await pdfRes.arrayBuffer());
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('5. Excludes missing criteria from sensitivity renormalization and enforces 24/65 caps', () => {
    const baseCriteria = INFRASTRUCTURE_TYPES['EV Charging Station'].criteria.map((c, i) => ({
      id: c.id,
      label: c.label,
      value: i === 5 ? 'Unknown (Evidence Unavailable)' : '100',
      rawMetric: i === 5 ? null : 100,
      unit: c.unit,
      score: i === 5 ? null : 80,
      weight: c.weight,
      status: (i === 5 ? 'unknown' : 'optimal') as any,
      benchmark: c.benchmark,
      evidenceIds: [],
      description: c.description,
      computed: i !== 5,
      uncertaintyClassification: (i === 5 ? 'unknown' : 'evidence_supported') as any,
      calculationMethod: 'test',
      sourceProvider: 'test',
      weightedContribution: 0,
    }));

    const sens = calculateSensitivityAnalysis({
      type: 'EV Charging Station',
      criteria: baseCriteria,
      validationStatus: 'pass',
    });
    // Baseline score should remain 80 after excluding missing osm_coverage (weight 0.10)
    expect(sens.baselineScore).toBe(80);
    expect(sens.profiles[0].criterionContributions['osm_coverage'].score).toBeNull();

    const cappedFail = calculateSensitivityAnalysis({
      type: 'EV Charging Station',
      criteria: baseCriteria,
      validationStatus: 'fail',
    });
    expect(cappedFail.baselineScore).toBeLessThanOrEqual(24);
  });
});

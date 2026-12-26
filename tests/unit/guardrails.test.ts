import { describe, it, expect } from 'vitest';
import {
  validateWording,
  validateNumericGrounding,
  validateInsightsGuardrails,
  enforceModelledLabels,
} from '@/server/ai/guardrails';

describe('AI Guardrails & Scientific Governance Tests', () => {
  describe('Wording Guardrails (validateWording)', () => {
    it('passes on compliant scientific phrasing', () => {
      const text =
        'The surface temperature of the cell is 42.1°C, associated with high building density and low vegetation index. This models surface temperature, not air temperature.';
      const res = validateWording(text);
      expect(res.valid).toBe(true);
      expect(res.violations).toEqual([]);
    });

    it('flags unnegated "air temperature" usage', () => {
      const res = validateWording('This urban park will reduce the air temperature across Pune by 3°C.');
      expect(res.valid).toBe(false);
      expect(res.violations.some((v) => v.includes('air temperature'))).toBe(true);
    });

    it('permits "air temperature" when explicitly negated', () => {
      const res = validateWording(
        'Satellite radiometry records radiometric surface temperature, not ambient 2m air temperature.'
      );
      expect(res.valid).toBe(true);
    });

    it('flags affirmative "canopy" usage', () => {
      const res = validateWording('The tree canopy in Hadapsar ward has decreased by 12%.');
      expect(res.valid).toBe(false);
      expect(res.violations.some((v) => v.includes('canopy'))).toBe(true);
    });

    it('flags causal phrasing "caused by"', () => {
      const res = validateWording('The severe urban heat island was caused by rapid impervious surface expansion.');
      expect(res.valid).toBe(false);
      expect(res.violations.some((v) => v.includes('caused by'))).toBe(true);
    });

    it('flags carbon and kWh claims', () => {
      expect(validateWording('Greening this zone will save 450 kWh in air conditioning load.').valid).toBe(false);
      expect(validateWording('The project generates 120 carbon credits per year.').valid).toBe(false);
    });

    it('flags authority adoption and exclusivity claims', () => {
      expect(validateWording('This model was adopted by PMC as statutory regulation.').valid).toBe(false);
      expect(validateWording('UrjaSetu is the first in India heat analytics tool.').valid).toBe(false);
    });
  });

  describe('Signed Numeric Grounding (validateNumericGrounding)', () => {
    const verifiedSources = [
      'Optimization Tool Output: budget_ha: 25.0, allocated_ha: 24.7, cooling_mean: -2.5, people_benefiting: 14489, zones: 11',
      'Model Metadata: cv_rmse: 0.91, r2: 0.533, ensemble_seeds: 30',
    ];

    it('passes when all quoted signed numbers match verified sources', () => {
      const answer =
        'Allocating 25 ha achieves 24.7 ha of greening across 11 priority zones, benefiting 14,489 residents with surface cooling of -2.5°C (CV RMSE 0.91°C across 30 seeds).';
      const res = validateNumericGrounding(answer, verifiedSources);
      expect(res.grounded).toBe(true);
      expect(res.ungroundedNumbers).toEqual([]);
    });

    it('flags sign flips (e.g. +2.5 vs -2.5)', () => {
      const answer = 'Expected cooling is +2.5°C under this plan.';
      const res = validateNumericGrounding(answer, verifiedSources);
      expect(res.grounded).toBe(false);
      expect(res.ungroundedNumbers).toContain('2.5');
    });

    it('flags previously allow-listed model metrics when absent from sources', () => {
      const res = validateNumericGrounding('Grid size is 250m with 30 seeds and RMSE 0.91.', ['empty source']);
      expect(res.grounded).toBe(false);
      expect(res.ungroundedNumbers).toContain('250');
      expect(res.ungroundedNumbers).toContain('30');
      expect(res.ungroundedNumbers).toContain('0.91');
    });

    it('detects ungrounded hallucinated numbers', () => {
      const res = validateNumericGrounding(
        'Allocating 25 ha will cool Pune by -28.9°C and serve 98,765 people with 88 zones.',
        verifiedSources
      );
      expect(res.grounded).toBe(false);
      expect(res.ungroundedNumbers).toContain('-28.9');
      expect(res.ungroundedNumbers).toContain('98765');
      expect(res.ungroundedNumbers).toContain('88');
    });
  });

  describe('Structured Insights Guardrails', () => {
    it('flags ungrounded numbers and wording issues inside nested insight fields', () => {
      const badInsights = {
        executiveSummary: 'The park reduces air temperature by 19.5°C caused by shade.',
        advantages: [{ title: 'Good', description: 'Nice site', sourceReference: 'criteria:road_distance' }],
      };
      const res = validateInsightsGuardrails(badInsights, ['score: 88, distance: 35']);
      expect(res.wording.valid).toBe(false);
      expect(res.grounding.grounded).toBe(false);
      expect(res.grounding.ungroundedNumbers).toContain('19.5');
    });
  });

  describe('Label Enforcement (enforceModelledLabels)', () => {
    it('appends [Modelled] tag to cooling mentions', () => {
      const labeled = enforceModelledLabels('The intervention provides estimated cooling of -13.3°C for the cluster.');
      expect(labeled).toContain('cooling of -13.3°C [Modelled]');
    });
  });
});

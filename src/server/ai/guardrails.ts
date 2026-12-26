/**
 * AI Guardrails: Scientific Wording Validator & Signed Numeric Grounding Checker
 *
 * Enforces:
 * - Banned-claim rules: "surface temperature" (not unnegated "air temperature"),
 *   "associated with" (not "caused by"), no affirmative "canopy", no unnegated kWh/carbon claims,
 *   no unverified adoption/exclusivity claims.
 * - Signed numeric grounding: compares numbers WITH sign, tight tolerance, shrunk allow-list.
 * - Re-validation requirement: callers must re-validate after any rewrite and fall back if still failing.
 *
 * @license Apache-2.0
 */

import { stripHtml } from "./llm/gemini-provider";

export interface WordingValidationResult {
  valid: boolean;
  violations: string[];
}

export interface GroundingValidationResult {
  grounded: boolean;
  ungroundedNumbers: string[];
}

const BANNED_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  {
    pattern: /\bcaused by\b/i,
    message: "Banned phrase 'caused by' used; must use 'associated with'.",
  },
  {
    pattern: /\badopted by PMC\b/i,
    message: "Unverified authority adoption claim.",
  },
  {
    pattern: /\bfirst in India\b/i,
    message: "Unverified priority or exclusivity claim.",
  },
];

// Only trivial structural counts/ordinals are unconditionally allowed.
// Model metrics (e.g. 0.91, 0.533, 250, 30, 100, 2026) MUST appear in verified sources.
const ALWAYS_ALLOWED = new Set<number>([0, 1, 2, 3, 4, 5, 10]);

/**
 * Validates scientific vocabulary in generated text.
 */
export function validateWording(text: string): WordingValidationResult {
  const violations: string[] = [];
  const clean = stripHtml(text).replace(/[*_`#]/g, " ");

  for (const rule of BANNED_PATTERNS) {
    if (rule.pattern.test(clean)) {
      violations.push(rule.message);
    }
  }

  const sentences = clean.split(/[.!?\n]+/);

  // Carbon / energy savings check: allowed only when explicitly stating what is NOT modelled
  for (const sentence of sentences) {
    if (/\b(?:kwh|mwh|gwh|carbon offset|co2 savings|carbon credits)\b/i.test(sentence)) {
      const isNegated =
        /(?:does\s*not|do\s*not|cannot|will\s*not|refuse[s]?|never|not\s*(?:model|simulate|calculate|claim|estimate|available|provided))/i.test(
          sentence
        );
      if (!isNegated) {
        violations.push("Unsupported carbon or kWh cooling savings claimed.");
        break;
      }
    }
  }

  // Canopy check: allowed only when explicitly clarifying NDVI != canopy
  for (const sentence of sentences) {
    if (/\bcanopy\b/i.test(sentence)) {
      const isNegated = /(?:not|never|neither|does\s*not\s*equate|distinct\s*from)/i.test(sentence);
      if (!isNegated) {
        violations.push("Banned word 'canopy' used affirmatively; use 'vegetation index' or 'shade cover'.");
        break;
      }
    }
  }

  // Air temperature check: allowed only when explicitly clarifying LST != air temp
  for (const sentence of sentences) {
    if (/\bair temperature\b/i.test(sentence)) {
      const isNegated =
        /(?:not|never|rather\s*than|differs\s*from|distinct\s*from|cannot\s*be\s*inferred|no\s+air\s+temperature|unavailable)/i.test(
          sentence
        );
      if (!isNegated) {
        violations.push("Unnegated 'air temperature' used; platform models surface temperature (LST).");
        break;
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations,
  };
}

/**
 * Extracts signed numeric literals (e.g. "-13.3", "14489", "+2.16").
 * Preserves sign; ignores digits embedded inside identifiers like "cell_250m_0001" or "v1.0.0".
 */
function extractSignedNumbers(str: string): number[] {
  // Remove identifiers that contain underscores/letters attached to numbers (cell IDs, model versions)
  const stripped = str
    .replace(/cell_\d+m_\d+/gi, " ")
    .replace(/node\/\d+/gi, " ")
    .replace(/\b[a-z]+\d+[a-z0-9._-]*\b/gi, " ")
    .replace(/,/g, "");

  const matches = stripped.match(/(?<![A-Za-z0-9.])[-+]?\d+(?:\.\d+)?(?!(?:\.\d|\d))/g);
  if (!matches) return [];
  return matches.map((m) => parseFloat(m)).filter((n) => Number.isFinite(n));
}

/**
 * Verifies every signed number in answerText matches a verified source number
 * within tight tolerance: max(0.05, |src| * 0.005).
 * Sign mismatches (e.g. -2.5 vs +2.5) are strictly flagged as ungrounded!
 */
export function validateNumericGrounding(
  answerText: string,
  verifiedSourcesText: string[]
): GroundingValidationResult {
  const answerNumbers = extractSignedNumbers(answerText);
  const sourceNumbers = extractSignedNumbers(verifiedSourcesText.join(" "));
  const ungroundedNumbers: string[] = [];

  for (const num of answerNumbers) {
    if (ALWAYS_ALLOWED.has(num) && num >= 0) continue;

    let found = false;
    for (const srcNum of sourceNumbers) {
      // Strict sign check (except 0 == -0)
      if (num !== 0 && srcNum !== 0 && Math.sign(num) !== Math.sign(srcNum)) {
        continue;
      }
      const tol = Math.max(0.05, Math.abs(srcNum) * 0.005);
      if (Math.abs(srcNum - num) <= tol) {
        found = true;
        break;
      }
    }

    if (!found) {
      ungroundedNumbers.push(String(num));
    }
  }

  return {
    grounded: ungroundedNumbers.length === 0,
    ungroundedNumbers: Array.from(new Set(ungroundedNumbers)),
  };
}

/**
 * Validates wording and numeric grounding across structured siting insights text fields.
 */
export function validateInsightsGuardrails(
  insights: Record<string, unknown>,
  verifiedSourcesText: string[]
): { wording: WordingValidationResult; grounding: GroundingValidationResult } {
  const textParts: string[] = [];
  const collectStrings = (val: unknown) => {
    if (typeof val === "string") {
      textParts.push(val);
    } else if (Array.isArray(val)) {
      val.forEach(collectStrings);
    } else if (val && typeof val === "object") {
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (k === "generatedAt" || k === "modelUsed" || k === "provenance" || k === "severity" || k === "preliminaryAssessment") {
          continue;
        }
        collectStrings(v);
      }
    }
  };
  collectStrings(insights);
  const combined = textParts.join("\n");
  return {
    wording: validateWording(combined),
    grounding: validateNumericGrounding(combined, verifiedSourcesText),
  };
}

/**
 * Enforces explicit [Modelled] labels on cooling deltas when absent.
 */
export function enforceModelledLabels(text: string): string {
  return text.replace(
    /\b(cooling of\s*-?\d+(?:\.\d+)?\s*°C)(?!\s*\[Modelled\])/gi,
    "$1 [Modelled]"
  );
}

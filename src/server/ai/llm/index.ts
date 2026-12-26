/**
 * LLM Layer Entry Point — Server-only Google Gemini Provider
 *
 * @license Apache-2.0
 */

export * from "./types";
export * from "./circuit-breaker";
export * from "./rate-limiter";
export * from "./gemini-provider";

import { geminiProvider } from "./gemini-provider";

export function getLLMProvider() {
  return geminiProvider;
}

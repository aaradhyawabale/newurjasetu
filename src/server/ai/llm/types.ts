/**
 * Unified LLM Provider Types & Error Classes (Gemini Migration)
 *
 * @license Apache-2.0
 */

export type LLMRole = "system" | "user" | "assistant";

export interface LLMMessage {
  role: LLMRole;
  content: string;
}

export interface LLMToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  thoughtTokens?: number;
  totalTokens: number;
}

export interface LLMToolExecutor {
  (call: LLMToolCall): Promise<Record<string, unknown>> | Record<string, unknown>;
}

export type LLMThinkingLevel = "low" | "medium" | "high";

export interface LLMOptions {
  model?: string;
  fallbackModel?: string | null;
  maxTokens?: number;
  timeoutMs?: number;
  thinkingLevel?: LLMThinkingLevel;
  systemInstruction?: string;
  responseSchema?: Record<string, unknown>;
  tools?: LLMToolDefinition[];
  executeTool?: LLMToolExecutor;
  maxToolRounds?: number;
  requestId?: string;
}

export interface LLMExecutedToolCall {
  tool: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface LLMResponse {
  text: string;
  model: string;
  fallbackUsed: boolean;
  usage?: LLMUsage;
  latencyMs: number;
  requestId: string;
  toolCallsExecuted: LLMExecutedToolCall[];
}

export interface LLMHealthSnapshot {
  ok: boolean;
  configured: boolean;
  model: string;
  fallbackModel: string | null;
  circuitState: "CLOSED" | "OPEN" | "HALF_OPEN";
  cachedAt: string;
}

export class LLMError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;

  constructor(message: string, code: string, statusCode = 500, retryable = false) {
    super(message);
    this.name = "LLMError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
  }
}

export class LLMAuthError extends LLMError {
  constructor(message = "Invalid or missing Gemini API key", statusCode = 401) {
    super(message, "AUTH_ERROR", statusCode, false);
    this.name = "LLMAuthError";
  }
}

export class LLMRateLimitError extends LLMError {
  constructor(message = "Gemini API rate limit exceeded") {
    super(message, "RATE_LIMIT", 429, true);
    this.name = "LLMRateLimitError";
  }
}

export class LLMServiceUnavailableError extends LLMError {
  constructor(message = "Gemini model temporarily unavailable", statusCode = 503) {
    super(message, "SERVICE_UNAVAILABLE", statusCode, true);
    this.name = "LLMServiceUnavailableError";
  }
}

export class LLMTimeoutError extends LLMError {
  constructor(message = "Gemini request timed out") {
    super(message, "TIMEOUT", 504, false);
    this.name = "LLMTimeoutError";
  }
}

export class LLMServerError extends LLMError {
  constructor(message = "Upstream Gemini server error", statusCode = 500) {
    super(message, "SERVER_ERROR", statusCode, true);
    this.name = "LLMServerError";
  }
}

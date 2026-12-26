import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runGeminiConnectionDiagnostic } from '@/server/ai/diagnostic';
import { geminiProvider } from '@/server/ai/llm/gemini-provider';

describe('Gemini API Connection Diagnostics (Sanitized)', () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  it('detects when GEMINI_API_KEY is missing and returns MISSING_KEY', async () => {
    delete process.env.GEMINI_API_KEY;
    const diag = await runGeminiConnectionDiagnostic();
    expect(diag.ok).toBe(false);
    expect(diag.configured).toBe(false);
    expect(diag.status).toBe('MISSING_KEY');
    expect(diag.provider).toBe('gemini');
  });

  it('never leaks API key fragments, DNS IPs, or candidate model lists', async () => {
    process.env.GEMINI_API_KEY = 'AQ.SuperSecretDiagnosticKey999999999';
    vi.spyOn(geminiProvider, 'complete').mockResolvedValueOnce({
      text: 'OK',
      model: 'gemini-3.5-flash-lite',
      fallbackUsed: true,
      latencyMs: 320,
      requestId: 'req-diag-1',
    });

    const diag = await runGeminiConnectionDiagnostic();
    const serialized = JSON.stringify(diag);
    expect(diag.ok).toBe(true);
    expect(diag.status).toBe('CONNECTED');
    expect(diag.model).toBe('gemini-3.5-flash-lite');
    expect(serialized).not.toContain('SuperSecret');
    expect(serialized).not.toContain('AQ.');
    expect((diag as any).dns).toBeUndefined();
    expect((diag as any).candidateModels).toBeUndefined();
  });
});

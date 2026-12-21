import { getPath } from '@vericordon/shared';
import type { AppContext } from '../context';
import { redactArguments } from './redact';

export interface AnalystEvent {
  id: string;
  category: string;
  severity: string;
  findingId: string;
  detectionSource: string;
  title: string;
  description: string;
  toolName?: string | null;
  evidence: unknown;
  remediation: string;
  enforcementResult: string;
  createdAt: string;
}

/**
 * Optional AI security analyst. Uses Gemini when GEMINI_API_KEY is configured.
 * Only deterministic findings and redacted evidence are sent. The LLM never
 * authorizes or blocks operations; enforcement is always deterministic.
 */
export async function analyzeEventWithGemini(ctx: AppContext, event: AnalystEvent): Promise<{ analysis: string; model: string }> {
  const apiKey = ctx.config.geminiApiKey;
  if (!apiKey) {
    throw new Error('AI analyst is not configured. Set GEMINI_API_KEY to enable explanations. Core security enforcement does not use an LLM.');
  }
  const model = process.env.GEMINI_MODEL ?? 'gemini-2.0-flash';
  const redactedEvidence = redactArguments(event.evidence ?? {});
  const prompt = [
    'You are a security analyst assistant for VeriCordon, an AI agent authorization platform.',
    'Explain the following deterministic security finding to a developer. Do not authorize any action. Do not suggest disabling controls.',
    'Give: (1) a short plain-language explanation, (2) why it matters, (3) concrete remediation steps.',
    '',
    `Finding: ${event.title}`,
    `Category: ${event.category}`,
    `Severity: ${event.severity}`,
    `Tool: ${event.toolName ?? 'n/a'}`,
    `Detection source: ${event.detectionSource}`,
    `Enforcement result: ${event.enforcementResult}`,
    `Description: ${event.description}`,
    `Remediation already recorded: ${event.remediation}`,
    `Redacted evidence: ${JSON.stringify(redactedEvidence).slice(0, 2000)}`,
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 700 },
      }),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      throw new Error(`Gemini API returned HTTP ${res.status}: ${body?.error?.message ?? 'request failed'}`);
    }
    const text = body?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).filter(Boolean).join('\n');
    if (!text) throw new Error('Gemini API returned no text');
    return { analysis: String(text), model };
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('Gemini API request timed out');
    throw new Error(e?.message ?? 'Gemini API request failed');
  } finally {
    clearTimeout(timer);
  }
}

export function getEvidenceField(...args: never[]): never {
  throw new Error('unused');
}

export { getPath };

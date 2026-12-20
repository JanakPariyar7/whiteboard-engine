import OpenAI from 'openai';
import { GoogleGenAI } from '@google/genai';

export interface LlmCandidate {
  id: 'openai' | 'gemini' | 'groq' | 'openrouter';
  label: string;
  kind: 'openai-compat' | 'gemini';
  apiKey: string;
  baseUrl?: string;
  model: string;
  extraHeaders?: Record<string, string>;
}

/**
 * Returns an ordered fallback chain of configured LLM providers.
 * Priority:
 *   1. Explicit OpenAI / OpenAI-compatible (OPENAI_API_KEY or OPENAI_BASE_URL)
 *   2. Google Gemini (GEMINI_API_KEY)
 *   3. Groq Free Tier (GROQ_API_KEY -> llama-3.3-70b-versatile)
 *   4. OpenRouter Free / Fast Tier (OPENROUTER_API_KEY -> meta-llama/llama-3.3-70b-instruct:free)
 */
export function resolveLlmFallbackChain(): LlmCandidate[] {
  const chain: LlmCandidate[] = [];

  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  const openaiBase = process.env.OPENAI_BASE_URL?.trim();
  if (openaiKey || openaiBase) {
    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    chain.push({
      id: 'openai',
      label: openaiBase ? `OpenAI-Compat (${model})` : `OpenAI (${model})`,
      kind: 'openai-compat',
      apiKey: openaiKey || 'ollama',
      baseUrl: openaiBase || undefined,
      model,
    });
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
    chain.push({
      id: 'gemini',
      label: `Gemini (${model})`,
      kind: 'gemini',
      apiKey: geminiKey,
      model,
    });
  }

  const groqKey = process.env.GROQ_API_KEY?.trim();
  if (groqKey) {
    const model = process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile';
    chain.push({
      id: 'groq',
      label: `Groq (${model})`,
      kind: 'openai-compat',
      apiKey: groqKey,
      baseUrl: 'https://api.groq.com/openai/v1',
      model,
    });
  }

  const openRouterKey = process.env.OPENROUTER_API_KEY?.trim();
  if (openRouterKey) {
    const model =
      process.env.OPENROUTER_MODEL?.trim() || 'meta-llama/llama-3.3-70b-instruct:free';
    chain.push({
      id: 'openrouter',
      label: `OpenRouter (${model})`,
      kind: 'openai-compat',
      apiKey: openRouterKey,
      baseUrl: 'https://openrouter.ai/api/v1',
      model,
      extraHeaders: {
        'HTTP-Referer': 'https://github.com/whiteboard-engine',
        'X-Title': 'whiteboard-engine',
      },
    });
  }

  return chain;
}

export function extractJsonObjectString(raw: string): string {
  const trimmed = raw.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
}

export interface CallLlmJsonOptions {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  timeoutMs?: number;
}

export interface CallLlmJsonResult {
  rawText: string;
  jsonText: string;
  providerLabel: string;
  providerId: LlmCandidate['id'];
}

/**
 * Calls the configured LLM fallback chain in order (Primary -> Gemini -> Groq -> OpenRouter).
 * If a provider fails (e.g., 429 rate-limit / daily token quota reached / model unavailable),
 * it automatically logs a warning and seamlessly retries on the next configured provider!
 */
export async function callLlmJsonWithFallback(
  options: CallLlmJsonOptions,
): Promise<CallLlmJsonResult> {
  const chain = resolveLlmFallbackChain();
  if (chain.length === 0) {
    throw new Error(
      'No LLM provider configured. Set GEMINI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, or OPENAI_API_KEY.',
    );
  }

  const errors: string[] = [];
  const temperature = options.temperature ?? 0.55;
  const timeoutMs = options.timeoutMs ?? 45_000;

  for (let i = 0; i < chain.length; i += 1) {
    const cand = chain[i];
    try {
      let rawText = '';
      if (cand.kind === 'gemini') {
        const ai = new GoogleGenAI({ apiKey: cand.apiKey });
        const res = await ai.models.generateContent({
          model: cand.model,
          contents: options.userPrompt,
          config: {
            systemInstruction: options.systemPrompt,
            temperature,
            responseMimeType: 'application/json',
            httpOptions: { timeout: timeoutMs },
          },
        });
        rawText = res.text || '';
      } else {
        const client = new OpenAI({
          apiKey: cand.apiKey,
          ...(cand.baseUrl ? { baseURL: cand.baseUrl } : {}),
          ...(cand.extraHeaders ? { defaultHeaders: cand.extraHeaders } : {}),
          timeout: timeoutMs,
        });
        const res = await client.chat.completions.create({
          model: cand.model,
          temperature,
          messages: [
            { role: 'system', content: options.systemPrompt },
            { role: 'user', content: options.userPrompt },
          ],
          response_format: { type: 'json_object' },
        });
        rawText = res.choices[0]?.message?.content || '';
      }

      const jsonText = extractJsonObjectString(rawText);
      if (!jsonText.startsWith('{')) {
        throw new Error(`Provider returned non-JSON response (${rawText.slice(0, 120)})`);
      }

      return {
        rawText,
        jsonText,
        providerLabel: cand.label,
        providerId: cand.id,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${cand.label}: ${msg.slice(0, 180)}`);
      if (i < chain.length - 1) {
        console.warn(
          `[LLM Fallback] ${cand.label} failed (${msg.slice(0, 120)}) -> falling back to ${chain[i + 1].label}...`,
        );
      }
    }
  }

  throw new Error(`All configured LLM providers failed:\n- ${errors.join('\n- ')}`);
}

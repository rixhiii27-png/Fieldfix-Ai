import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;

export const GEMINI_MODELS = {
  reasoning: 'gemini-4-hydrogen',
  embeddings: 'gemini-embedding-2',
  transcribe: 'gemini-3.5-transcribe',
} as const;

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 8);
}

export const ai = new GoogleGenAI({
  apiKey: apiKey || '',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Audio transcription requires v1beta
export const audioAi = new GoogleGenAI({
  apiKey: apiKey || '',
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export async function withGeminiTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 35_000,
  operationLabel = 'AI request'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(
            `${operationLabel} timed out after ${Math.round(timeoutMs / 1000)}s.`
          ) as Error & { code?: string };
          timeoutErr.code = 'GEMINI_TIMEOUT';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function extractGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';

  if (code === 'GEMINI_TIMEOUT' || raw.toLowerCase().includes('timed out')) {
    return {
      status: 504,
      message: 'The AI analysis service took too long to respond. Please retry shortly.',
    };
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 502,
      message: 'Gemini API authentication failed. Verify the server GEMINI_API_KEY configuration in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API quota or rate limit reached. Wait briefly and retry, or check API quota.',
    };
  }
  if (raw.includes('INVALID_ARGUMENT') || raw.includes('400')) {
    return {
      status: 400,
      message: 'The submitted media or text payload could not be processed by the AI service. Verify file format and retry.',
    };
  }
  // Never expose raw upstream URLs, API keys, or stack traces to clients
  return {
    status: 502,
    message: 'AI service temporarily unavailable or unable to complete this request. Please retry shortly.',
  };
}


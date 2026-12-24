import { GoogleGenAI } from '@google/genai';

const defaultHeaders = {
  'User-Agent': 'aistudio-build',
};

function getApiKey(): string | undefined {
  const key = process.env['GEMINI_API_KEY']?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return undefined;
  return key;
}

export function isGeminiConfigured(): boolean {
  return Boolean(getApiKey());
}

// Shared default client (used for gemini-helium text formatting/translation).
export const ai = new GoogleGenAI({
  apiKey: getApiKey(),
  apiVersion: 'v1beta',
  httpOptions: { headers: defaultHeaders },
});

// Dedicated v1beta client for gemini-3.5-transcribe audio transcription.
export const audioAi = new GoogleGenAI({
  apiKey: getApiKey(),
  apiVersion: 'v1beta',
  httpOptions: { headers: defaultHeaders },
});

// Dedicated v1beta client for gemini-4-live-translate real-time Live API sessions.
export const liveAi = new GoogleGenAI({
  apiKey: getApiKey(),
  apiVersion: 'v1beta',
  httpOptions: { headers: defaultHeaders },
});

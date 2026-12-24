import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ai, audioAi, isGeminiConfigured } from './gemini.ts';

const execFileAsync = promisify(execFile);

export const SUBTITLE_LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  fr: 'French',
  es: 'Spanish',
  de: 'German',
  it: 'Italian',
  pt: 'Portuguese',
  ht: 'Haitian Creole',
  ar: 'Arabic',
  zh: 'Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  ru: 'Russian',
  hi: 'Hindi',
  nl: 'Dutch',
};

export const PRESET_VOICE_ALLOWLIST = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
  'Aoede',
  'Leda',
  'Orus',
]);

export interface GeneratedSubtitlesResult {
  vtt: string;
  cueCount: number;
  durationSeconds: number;
  truncated: boolean;
}

interface AudioSegment {
  filePath: string;
  startSec: number;
  endSec: number;
  durationSec: number;
}

interface RawCue {
  start: number;
  end: number;
  text: string;
}

function formatVttTime(seconds: number): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(clamped * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function parseTimestamp(raw: string): number | null {
  const m = raw.trim().match(/^(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})$/);
  if (!m) return null;
  const hrs = m[1] ? Number(m[1]) : 0;
  const mins = Number(m[2]);
  const secs = Number(m[3]);
  const ms = Number(m[4]);
  if (![hrs, mins, secs, ms].every(Number.isFinite)) return null;
  return hrs * 3600 + mins * 60 + secs + ms / 1000;
}

function wrapSubtitleLines(text: string, maxChars = 42): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if ((current + ' ' + w).length <= maxChars) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= 2) return lines.join('\n');
  const mid = Math.ceil(words.length / 2);
  return `${words.slice(0, mid).join(' ')}\n${words.slice(mid).join(' ')}`;
}

function splitTextIntoCues(text: string, startSec: number, endSec: number): RawCue[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const totalDur = Math.max(1.5, endSec - startSec);
  const sentences = cleaned
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const sentence of sentences) {
    if (sentence.length <= 84) {
      chunks.push(sentence);
    } else {
      const words = sentence.split(/\s+/);
      let buf = '';
      for (const word of words) {
        if (!buf) {
          buf = word;
        } else if ((buf + ' ' + word).length <= 76) {
          buf += ' ' + word;
        } else {
          chunks.push(buf);
          buf = word;
        }
      }
      if (buf) chunks.push(buf);
    }
  }

  const totalChars = chunks.reduce((sum, c) => sum + Math.max(1, c.length), 0);
  let cursor = startSec;
  return chunks.map((chunk, idx) => {
    const share = (Math.max(1, chunk.length) / totalChars) * totalDur;
    const end = idx === chunks.length - 1 ? endSec : Math.min(endSec, cursor + Math.max(1.2, share));
    const cue: RawCue = {
      start: cursor,
      end: Math.max(cursor + 0.8, end),
      text: wrapSubtitleLines(chunk),
    };
    cursor = cue.end;
    return cue;
  });
}

function parseVttCues(rawVtt: string, minTime: number, maxTime: number): RawCue[] {
  const normalized = rawVtt
    .replace(/^```(?:vtt|webvtt)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const lines = normalized.split('\n');
  const cues: RawCue[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]?.trim() ?? '';
    if (line.includes('-->')) {
      const [startRaw, endRawPart] = line.split('-->');
      const endRaw = (endRawPart ?? '').trim().split(/\s+/)[0] ?? '';
      const start = parseTimestamp(startRaw ?? '');
      const end = parseTimestamp(endRaw);
      i += 1;
      const textLines: string[] = [];
      while (i < lines.length && (lines[i]?.trim() ?? '') !== '') {
        textLines.push((lines[i] ?? '').trim());
        i += 1;
      }
      const text = textLines.join('\n').trim();
      if (start !== null && end !== null && end > start && text) {
        const clampedStart = Math.max(minTime, Math.min(maxTime - 0.5, start));
        const clampedEnd = Math.max(clampedStart + 0.5, Math.min(maxTime, end));
        cues.push({ start: clampedStart, end: clampedEnd, text });
      }
    } else {
      i += 1;
    }
  }
  return cues;
}

async function probeDurationSeconds(filePath: string): Promise<number> {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        filePath,
      ],
      { timeout: 15000 },
    );
    const val = Number(stdout.trim());
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

async function extractAudioSegments(
  inputPathOrUrl: string,
  tempDir: string,
  maxDurationSeconds: number,
  segmentSeconds: number,
): Promise<{ segments: AudioSegment[]; totalDurationSeconds: number; truncated: boolean }> {
  const isRemote = /^https?:\/\//i.test(inputPathOrUrl);
  const fullDuration = await probeDurationSeconds(inputPathOrUrl);
  const truncated = fullDuration > maxDurationSeconds + 2;

  const args: string[] = ['-y', '-v', 'error'];
  if (isRemote) {
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3');
  }
  args.push(
    '-i',
    inputPathOrUrl,
    '-vn',
    '-ac',
    '1',
    '-ar',
    '16000',
    '-b:a',
    '24k',
    '-t',
    String(maxDurationSeconds),
    '-f',
    'segment',
    '-segment_time',
    String(segmentSeconds),
    '-reset_timestamps',
    '1',
    path.join(tempDir, 'seg_%03d.mp3'),
  );

  await execFileAsync('ffmpeg', args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });

  const files = fs
    .readdirSync(tempDir)
    .filter((f) => /^seg_\d+\.mp3$/.test(f))
    .sort();

  const segments: AudioSegment[] = [];
  let cursor = 0;
  for (const file of files) {
    const filePath = path.join(tempDir, file);
    const stat = fs.statSync(filePath);
    if (stat.size < 256) continue;
    const dur = (await probeDurationSeconds(filePath)) || segmentSeconds;
    segments.push({
      filePath,
      startSec: cursor,
      endSec: cursor + dur,
      durationSec: dur,
    });
    cursor += dur;
  }

  return {
    segments,
    totalDurationSeconds: fullDuration || cursor,
    truncated,
  };
}

async function transcribeSegment(segment: AudioSegment): Promise<string> {
  const buffer = fs.readFileSync(segment.filePath);
  const base64Audio = buffer.toString('base64');

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64Audio,
        mime_type: 'audio/mp3',
      },
      {
        type: 'text',
        text: 'Transcribe the spoken dialogue accurately. If there is no speech, respond with an empty string.',
      },
    ],
    store: false,
  });

  return (interaction.output_text ?? '').trim();
}

async function formatAndTranslateSegmentToCues(
  transcript: string,
  targetLangLabel: string,
  startSec: number,
  endSec: number,
): Promise<RawCue[]> {
  if (!transcript.trim()) return [];
  const startStr = formatVttTime(startSec);
  const endStr = formatVttTime(endSec);

  try {
    const prompt = [
      `Convert the following spoken transcript into clean WebVTT subtitle cues in ${targetLangLabel}.`,
      `If the transcript is already in ${targetLangLabel}, keep it natural and accurate; otherwise translate it naturally into ${targetLangLabel}.`,
      `Distribute the cue timestamps strictly between ${startStr} and ${endStr}.`,
      `Keep each cue concise (at most 2 short lines, ~42 characters per line) and easy to read.`,
      `Output ONLY valid WebVTT cues starting with "WEBVTT". No commentary, no markdown fences.`,
      ``,
      `TRANSCRIPT:`,
      transcript,
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      store: false,
    });

    const parsed = parseVttCues(interaction.output_text ?? '', startSec, endSec);
    if (parsed.length > 0) return parsed;
  } catch (err) {
    console.warn('Subtitle cue formatting fallback used:', err instanceof Error ? err.message : err);
  }

  return splitTextIntoCues(transcript, startSec, endSec);
}

export async function generateSubtitlesFromVideo(options: {
  sourcePathOrUrl: string;
  targetLanguageCode: string;
  maxDurationSeconds?: number;
  segmentSeconds?: number;
}): Promise<GeneratedSubtitlesResult> {
  if (!isGeminiConfigured()) {
    const err = new Error(
      'AI subtitle generation is not configured on this server (missing GEMINI_API_KEY).',
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const maxDurationSeconds = options.maxDurationSeconds ?? 1200; // 20 minutes
  const segmentSeconds = options.segmentSeconds ?? 90;
  const targetLangLabel =
    SUBTITLE_LANGUAGE_NAMES[options.targetLanguageCode.toLowerCase()] ||
    options.targetLanguageCode.toUpperCase();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), `cinevault-sub-${crypto.randomUUID().slice(0, 8)}-`));
  try {
    const { segments, totalDurationSeconds, truncated } = await extractAudioSegments(
      options.sourcePathOrUrl,
      tempDir,
      maxDurationSeconds,
      segmentSeconds,
    );

    if (segments.length === 0) {
      const err = new Error('No audio track was found in this video.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    // Transcribe in small batches of 2 to balance speed and API limits
    const transcripts: Array<{ segment: AudioSegment; text: string }> = [];
    for (let i = 0; i < segments.length; i += 2) {
      const batch = segments.slice(i, i + 2);
      const results = await Promise.all(
        batch.map(async (segment) => ({
          segment,
          text: await transcribeSegment(segment),
        })),
      );
      transcripts.push(...results);
    }

    const nonEmpty = transcripts.filter((t) => t.text.replace(/[\s.,!?…\-_]/g, '').length > 0);
    if (nonEmpty.length === 0) {
      const err = new Error('No spoken dialogue was detected in this video audio.');
      (err as Error & { statusCode?: number }).statusCode = 422;
      throw err;
    }

    const allCues: RawCue[] = [];
    for (let i = 0; i < nonEmpty.length; i += 2) {
      const batch = nonEmpty.slice(i, i + 2);
      const cueBatches = await Promise.all(
        batch.map(({ segment, text }) =>
          formatAndTranslateSegmentToCues(text, targetLangLabel, segment.startSec, segment.endSec),
        ),
      );
      for (const cb of cueBatches) allCues.push(...cb);
    }

    if (allCues.length === 0) {
      const err = new Error('AI could not generate valid subtitle cues from this audio.');
      (err as Error & { statusCode?: number }).statusCode = 500;
      throw err;
    }

    allCues.sort((a, b) => a.start - b.start);

    // Ensure cues never overlap chronologically
    for (let i = 1; i < allCues.length; i += 1) {
      const prev = allCues[i - 1]!;
      const curr = allCues[i]!;
      if (curr.start < prev.end) {
        prev.end = Math.max(prev.start + 0.3, curr.start - 0.05);
      }
    }

    const body = allCues
      .map((cue, idx) => `${idx + 1}\n${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text}`)
      .join('\n\n');

    return {
      vtt: `WEBVTT\n\n${body}\n`,
      cueCount: allCues.length,
      durationSeconds: Math.round(totalDurationSeconds),
      truncated,
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup failure
    }
  }
}

export function buildVttFromLiveCaptions(
  captions: Array<{ startSec: number; endSec: number; text: string }>,
): { vtt: string; cueCount: number } {
  const valid = captions
    .map((c) => ({
      start: Math.max(0, Number(c.startSec) || 0),
      end: Math.max(0, Number(c.endSec) || 0),
      text: wrapSubtitleLines(String(c.text ?? '').trim()),
    }))
    .filter((c) => c.text && c.end > c.start)
    .sort((a, b) => a.start - b.start);

  const body = valid
    .map((cue, idx) => `${idx + 1}\n${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}\n${cue.text}`)
    .join('\n\n');

  return {
    vtt: `WEBVTT\n\n${body}\n`,
    cueCount: valid.length,
  };
}

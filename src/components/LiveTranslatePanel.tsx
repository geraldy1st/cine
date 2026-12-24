import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Languages,
  Loader2,
  Mic,
  MicOff,
  Save,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { getAuthToken } from '../lib/firebase.ts';

export interface LiveCaptionEntry {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
}

interface LiveTranslatePanelProps {
  open: boolean;
  mediaTitle?: string;
  mediaItemId?: string | null;
  episodeId?: string | null;
  canSaveSubtitles?: boolean;
  isAuthenticated: boolean;
  onClose: () => void;
  onOpenAuth?: () => void;
  onSaveCaptions?: (payload: {
    language: string;
    label: string;
    captions: Array<{ startSec: number; endSec: number; text: string }>;
  }) => Promise<boolean>;
}

const TARGET_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'Français' },
  { code: 'es', label: 'Español' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'ht', label: 'Kreyòl Ayisyen' },
  { code: 'ar', label: 'العربية' },
  { code: 'zh', label: '中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
];

const VOICE_OPTIONS = [
  { value: '', label: 'Mirror speaker voice' },
  { value: 'Kore', label: 'Kore' },
  { value: 'Zephyr', label: 'Zephyr' },
  { value: 'Puck', label: 'Puck' },
  { value: 'Charon', label: 'Charon' },
  { value: 'Fenrir', label: 'Fenrir' },
  { value: 'Aoede', label: 'Aoede' },
];

function floatToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i] ?? 0));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64PcmToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return float32;
}

export function LiveTranslatePanel({
  open,
  mediaTitle,
  mediaItemId,
  episodeId,
  canSaveSubtitles = false,
  isAuthenticated,
  onClose,
  onOpenAuth,
  onSaveCaptions,
}: LiveTranslatePanelProps) {
  const [targetLang, setTargetLang] = useState('en');
  const [voiceName, setVoiceName] = useState('');
  const [playVoice, setPlayVoice] = useState(true);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [outputText, setOutputText] = useState('');
  const [captions, setCaptions] = useState<LiveCaptionEntry[]>([]);
  const [savingTrack, setSavingTrack] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef<number>(0);
  const runningRef = useRef(false);
  const playVoiceRef = useRef(playVoice);
  const sessionStartMsRef = useRef<number>(0);
  const captionIdRef = useRef<number>(1);

  useEffect(() => {
    playVoiceRef.current = playVoice;
    if (!playVoice) {
      for (const node of activeSourcesRef.current) {
        try {
          node.stop();
        } catch {
          // Ignore stop errors
        }
      }
      activeSourcesRef.current.clear();
      nextStartTimeRef.current = 0;
    }
  }, [playVoice]);

  const stopSession = useCallback(() => {
    runningRef.current = false;

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }

    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      sourceNodeRef.current = null;
    }

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }

    for (const node of activeSourcesRef.current) {
      try {
        node.stop();
      } catch {
        // Ignore
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }

    setStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
  }, []);

  useEffect(() => {
    if (!open) {
      stopSession();
    }
    return () => {
      stopSession();
    };
  }, [open, stopSession]);

  const schedulePcmChunk = useCallback((base64Data: string) => {
    if (!playVoiceRef.current) return;
    const ctx = outputCtxRef.current;
    if (!ctx) return;

    const float32 = base64PcmToFloat32(base64Data);
    if (float32.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(float32, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    if (nextStartTimeRef.current < now + 0.02) {
      nextStartTimeRef.current = now + 0.05;
    }
    source.start(nextStartTimeRef.current);
    nextStartTimeRef.current += audioBuffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
  }, []);

  const startSession = async () => {
    if (!isAuthenticated) {
      onOpenAuth?.();
      return;
    }

    setErrorMsg(null);
    setSavedNotice(false);
    setInputText('');
    setOutputText('');
    setCaptions([]);
    setStatus('connecting');

    try {
      const token = await getAuthToken();
      if (!token) {
        setStatus('error');
        setErrorMsg('Please sign in to start Live Translation.');
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = 0;

      if (inputCtx.state === 'suspended') await inputCtx.resume();
      if (outputCtx.state === 'suspended') await outputCtx.resume();

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live-translate`);
      wsRef.current = ws;
      runningRef.current = true;
      sessionStartMsRef.current = Date.now();

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: 'start',
            token,
            targetLanguageCode: targetLang,
            voiceName: voiceName || undefined,
          }),
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg['type'] === 'ready') {
          setStatus('live');
          sessionStartMsRef.current = Date.now();

          const src = inputCtx.createMediaStreamSource(stream);
          const proc = inputCtx.createScriptProcessor(4096, 1, 1);
          sourceNodeRef.current = src;
          processorRef.current = proc;

          proc.onaudioprocess = (e) => {
            if (!runningRef.current || ws.readyState !== WebSocket.OPEN) return;
            const samples = e.inputBuffer.getChannelData(0);
            const base64 = floatToInt16Base64(samples);
            ws.send(JSON.stringify({ audio: base64 }));
          };

          src.connect(proc);
          proc.connect(inputCtx.destination);
          return;
        }

        if (msg['type'] === 'inputTranscript' && typeof msg['text'] === 'string') {
          const text = msg['text'].trim();
          if (text) setInputText((prev) => (prev ? `${prev} ${text}` : text).slice(-280));
          return;
        }

        if (msg['type'] === 'outputTranscript' && typeof msg['text'] === 'string') {
          const text = msg['text'].trim();
          if (text) {
            setOutputText((prev) => (prev ? `${prev} ${text}` : text).slice(-280));
            const elapsed = Math.max(0, (Date.now() - sessionStartMsRef.current) / 1000);
            const entryId = captionIdRef.current++;
            setCaptions((prev) => {
              const last = prev[prev.length - 1];
              const startSec = last ? Math.max(last.endSec, elapsed - 2.5) : Math.max(0, elapsed - 2.5);
              const endSec = Math.max(startSec + 1.2, elapsed + 0.8);
              return [...prev.slice(-199), { id: entryId, startSec, endSec, text }];
            });
          }
          return;
        }

        if (msg['type'] === 'audio' && typeof msg['data'] === 'string') {
          schedulePcmChunk(msg['data']);
          return;
        }

        if (msg['type'] === 'interrupted') {
          for (const node of activeSourcesRef.current) {
            try {
              node.stop();
            } catch {
              // Ignore
            }
          }
          activeSourcesRef.current.clear();
          nextStartTimeRef.current = 0;
          return;
        }

        if (msg['type'] === 'error') {
          setErrorMsg(typeof msg['error'] === 'string' ? msg['error'] : 'Live translation error.');
          setStatus('error');
          stopSession();
          return;
        }

        if (msg['type'] === 'closed') {
          stopSession();
        }
      };

      ws.onerror = () => {
        setErrorMsg('Connection to Live Translation server failed.');
        setStatus('error');
        stopSession();
      };

      ws.onclose = () => {
        if (runningRef.current) {
          stopSession();
        }
      };
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow microphone access to use Live Translation.'
          : err instanceof Error
            ? err.message
            : 'Unable to start Live Translation.';
      setErrorMsg(msg);
      setStatus('error');
      stopSession();
    }
  };

  const handleSaveAsSubtitle = async () => {
    if (!onSaveCaptions || captions.length === 0) return;
    const langObj = TARGET_LANGUAGES.find((l) => l.code === targetLang);
    setSavingTrack(true);
    try {
      const ok = await onSaveCaptions({
        language: targetLang,
        label: langObj ? `${langObj.label} (Live)` : targetLang.toUpperCase(),
        captions: captions.map((c) => ({
          startSec: c.startSec,
          endSec: c.endSec,
          text: c.text,
        })),
      });
      if (ok) setSavedNotice(true);
    } finally {
      setSavingTrack(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[80] w-[calc(100vw-2rem)] max-w-md rounded-2xl bg-[#121215]/98 border border-white/12 shadow-2xl overflow-hidden text-white"
      role="dialog"
      aria-label="Live speech translation"
      data-episode-id={episodeId || undefined}
      data-media-id={mediaItemId || undefined}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/8 bg-[#09090B]/80">
        <div className="flex items-center gap-2 min-w-0">
          <Languages className="w-4 h-4 text-[#E11D48] shrink-0" />
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-white leading-tight truncate">
              Live Translation
            </h3>
            {mediaTitle && (
              <p className="text-[11px] text-[#71717A] truncate">{mediaTitle}</p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            stopSession();
            onClose();
          }}
          aria-label="Close live translation"
          className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Controls */}
      <div className="p-4 space-y-3">
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Translate to</label>
            <select
              value={targetLang}
              disabled={status === 'live' || status === 'connecting'}
              onChange={(e) => setTargetLang(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-[#18181C] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48] disabled:opacity-60"
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#A1A1AA] mb-1">Voice output</label>
            <select
              value={voiceName}
              disabled={status === 'live' || status === 'connecting'}
              onChange={(e) => setVoiceName(e.target.value)}
              className="w-full px-2.5 py-2 rounded-lg bg-[#18181C] border border-white/10 text-xs text-white focus:outline-none focus:border-[#E11D48] disabled:opacity-60"
            >
              {VOICE_OPTIONS.map((v) => (
                <option key={v.value || 'mirror'} value={v.value}>
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {status === 'live' ? (
            <button
              type="button"
              onClick={stopSession}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] text-xs font-semibold text-white transition-colors cursor-pointer"
            >
              <MicOff className="w-4 h-4" />
              Stop Listening
            </button>
          ) : (
            <button
              type="button"
              onClick={startSession}
              disabled={status === 'connecting'}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#F4F4F5] hover:bg-white text-xs font-semibold text-[#09090B] transition-colors cursor-pointer disabled:opacity-60"
            >
              {status === 'connecting' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Connecting...
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4" />
                  {isAuthenticated ? 'Start Live Translate' : 'Sign In to Translate'}
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setPlayVoice((v) => !v)}
            title={playVoice ? 'Mute translated voice (captions only)' : 'Enable translated voice'}
            aria-label={playVoice ? 'Mute translated voice' : 'Unmute translated voice'}
            className={`p-2.5 rounded-lg border transition-colors cursor-pointer ${
              playVoice
                ? 'bg-white/10 border-white/15 text-white hover:bg-white/15'
                : 'bg-[#18181C] border-white/10 text-[#71717A] hover:text-white'
            }`}
          >
            {playVoice ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>

        {errorMsg && (
          <div className="px-3 py-2 rounded-lg bg-[#E11D48]/15 border border-[#E11D48]/35 text-[11px] text-[#FDA4AF]">
            {errorMsg}
          </div>
        )}

        {/* Live dual caption readout */}
        <div className="rounded-xl bg-[#09090B] border border-white/8 p-3 space-y-2.5 min-h-[124px] max-h-56 overflow-y-auto">
          {status === 'idle' && !outputText && !inputText && (
            <p className="text-xs text-[#71717A] leading-relaxed">
              Capture live speech from your microphone or speakers to hear real-time voice translation and view live captions as you watch.
            </p>
          )}
          {status === 'live' && !outputText && !inputText && (
            <p className="text-xs text-[#A1A1AA]">
              Listening... speak or play video audio to translate live.
            </p>
          )}
          {inputText && (
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mb-0.5">
                Original
              </p>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">{inputText}</p>
            </div>
          )}
          {outputText && (
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#E11D48] mb-0.5">
                Translated ({TARGET_LANGUAGES.find((l) => l.code === targetLang)?.label || targetLang})
              </p>
              <p className="text-sm text-white font-medium leading-relaxed">{outputText}</p>
            </div>
          )}
        </div>

        {canSaveSubtitles && onSaveCaptions && captions.length > 0 && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-[#71717A] font-mono">
              {captions.length} live caption{captions.length === 1 ? '' : 's'} captured
            </span>
            <button
              type="button"
              disabled={savingTrack}
              onClick={handleSaveAsSubtitle}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/18 text-xs font-medium text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingTrack ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {savedNotice ? 'Saved to Video' : 'Save as .vtt'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

import { Mic, Square, Trash2, AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { AudioLang } from '@swasthsetu/shared';
import { createClientUuid, offlineDb } from '../offline/db';
import type { ConsentChoice, OfflineAudioClipRecord } from '../offline/types';

export const MAX_CLIPS_PER_INTAKE = 5;
export const MAX_CLIP_DURATION_SEC = 120;
const NOISY_RMS_THRESHOLD = 0.28;

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
] as const;

export function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return 'audio/webm';
}

async function sha256BlobHex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hashBuf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `len-${blob.size}`;
}

export function AudioRecorder({
  episodeId,
  intakeId,
  consentChoice,
  audioLang,
  onAudioLangChange,
  clips,
  onClipsChange,
}: {
  episodeId: string;
  intakeId: string;
  consentChoice: ConsentChoice | null;
  audioLang: AudioLang;
  onAudioLangChange: (lang: AudioLang) => void;
  clips: readonly OfflineAudioClipRecord[];
  onClipsChange: () => Promise<void>;
}) {
  const { t } = useTranslation('worker');
  const [recording, setRecording] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [levelPct, setLevelPct] = useState(0);
  const [noisyEnv, setNoisyEnv] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [playbackUrls, setPlaybackUrls] = useState<Record<string, string>>({});

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startMsRef = useRef<number>(0);
  const noisyPeakRef = useRef<boolean>(false);

  const cleanupHardware = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (analyserRafRef.current !== null) {
      window.cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  };

  useEffect(() => {
    const urls: Record<string, string> = {};
    if (typeof URL.createObjectURL === 'function') {
      for (const clip of clips) {
        urls[clip.client_clip_id] = URL.createObjectURL(clip.blob);
      }
    }
    setPlaybackUrls(urls);
    return () => {
      if (typeof URL.revokeObjectURL === 'function') {
        for (const u of Object.values(urls)) {
          URL.revokeObjectURL(u);
        }
      }
    };
  }, [clips]);

  useEffect(() => () => cleanupHardware(), []);

  if (consentChoice === 'decline_recording') {
    return (
      <div
        className="rounded-panel border border-line bg-paper p-4 text-sm text-ink-soft"
        data-testid="audio-consent-declined"
      >
        {t('audio.recording_declined')}
      </div>
    );
  }

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    cleanupHardware();
    setRecording(false);
    setLevelPct(0);
  };

  const startRecording = async () => {
    setErrorMsg(null);
    if (clips.length >= MAX_CLIPS_PER_INTAKE) {
      setErrorMsg(t('audio.limit_reached', { max: MAX_CLIPS_PER_INTAKE }));
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setErrorMsg(t('audio.unsupported'));
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      noisyPeakRef.current = false;
      setNoisyEnv(false);
      setElapsedSec(0);
      startMsRef.current = Date.now();

      try {
        const AudioCtx = window.AudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const buf = new Float32Array(analyser.fftSize);
          const tickLevel = () => {
            analyser.getFloatTimeDomainData(buf);
            let sumSq = 0;
            for (let i = 0; i < buf.length; i++) {
              const s = buf[i] ?? 0;
              sumSq += s * s;
            }
            const rms = Math.sqrt(sumSq / buf.length);
            setLevelPct(Math.min(100, Math.round(rms * 250)));
            if (rms >= NOISY_RMS_THRESHOLD) {
              noisyPeakRef.current = true;
              setNoisyEnv(true);
            }
            analyserRafRef.current = window.requestAnimationFrame(tickLevel);
          };
          analyserRafRef.current = window.requestAnimationFrame(tickLevel);
        }
      } catch {
        // Level metering is best-effort; recording continues.
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const durationSec = Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000));
        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const sha256 = await sha256BlobHex(blob);
        const clip: OfflineAudioClipRecord = {
          client_clip_id: createClientUuid(),
          client_episode_id: episodeId,
          intake_id: intakeId,
          audio_lang: audioLang,
          mime_type: finalMime,
          duration_sec: Math.min(durationSec, MAX_CLIP_DURATION_SEC),
          noisy_warning: noisyPeakRef.current,
          size_bytes: blob.size,
          sha256,
          blob,
          sync_status: 'pending',
          created_at: new Date().toISOString(),
        };
        await offlineDb.audio_clips.put(clip);
        await onClipsChange();
      };

      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        const secs = Math.floor((Date.now() - startMsRef.current) / 1000);
        setElapsedSec(secs);
        if (secs >= MAX_CLIP_DURATION_SEC) {
          stopRecording();
        }
      }, 250);
    } catch {
      cleanupHardware();
      setRecording(false);
      setErrorMsg(t('audio.permission_denied'));
    }
  };

  const handleDeleteClip = async (clipId: string) => {
    await offlineDb.audio_clips.delete(clipId);
    await onClipsChange();
  };

  const fmtTimer = (sec: number) => {
    const mm = String(Math.floor(sec / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  return (
    <div className="space-y-3 rounded-panel border border-line bg-surface p-4" data-testid="audio-recorder">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base font-semibold text-ink">{t('audio.spoken_lang_label')}</span>
        <div role="group" aria-label={t('audio.spoken_lang_label')} className="inline-flex rounded-input border border-line bg-paper p-0.5">
          {(['hi', 'te', 'unknown'] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              disabled={recording}
              onClick={() => onAudioLangChange(lang)}
              aria-pressed={audioLang === lang}
              data-testid={`audio-lang-${lang}`}
              className={`min-h-[48px] rounded-input px-3 text-sm font-semibold ${
                audioLang === lang ? 'bg-brand text-brand-ink' : 'text-ink'
              }`}
            >
              {t(`audio.lang_${lang}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {!recording ? (
          <button
            type="button"
            disabled={clips.length >= MAX_CLIPS_PER_INTAKE}
            onClick={() => void startRecording()}
            data-testid="audio-record-btn"
            className="inline-flex min-h-[52px] items-center gap-2 rounded-input bg-brand px-5 py-3 text-base font-bold text-brand-ink disabled:opacity-50"
          >
            <Mic className="h-5 w-5" aria-hidden="true" />
            <span>{t('audio.record_btn')}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={stopRecording}
            data-testid="audio-stop-btn"
            className="inline-flex min-h-[52px] items-center gap-2 rounded-input bg-triage-red px-5 py-3 text-base font-bold text-white"
          >
            <Square className="h-5 w-5" aria-hidden="true" />
            <span>{t('audio.stop_btn')}</span>
          </button>
        )}
        <span className="tabular-nums text-base font-semibold text-ink" aria-live="polite" data-testid="audio-timer">
          {fmtTimer(elapsedSec)} / {fmtTimer(MAX_CLIP_DURATION_SEC)}
        </span>
        <span className="text-sm text-ink-soft">
          {t('audio.clips_count', { count: clips.length, max: MAX_CLIPS_PER_INTAKE })}
        </span>
      </div>

      {recording ? (
        <div className="space-y-1">
          <div className="h-3 w-full overflow-hidden rounded-full bg-paper" aria-hidden="true">
            <div
              className="h-full bg-brand transition-all"
              style={{ width: `${Math.max(8, levelPct)}%` }}
            />
          </div>
          {noisyEnv ? (
            <div className="flex items-center gap-2 text-sm font-medium text-triage-yellow">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('audio.noisy_warning')}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {errorMsg ? (
        <p role="alert" className="rounded-input border border-triage-red/30 bg-triage-red-bg p-3 text-sm font-medium text-triage-red" data-testid="audio-error">
          {errorMsg}
        </p>
      ) : null}

      {clips.length > 0 ? (
        <ul className="space-y-2" data-testid="audio-clip-list">
          {clips.map((clip, idx) => (
            <li
              key={clip.client_clip_id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-input border border-line bg-paper p-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-ink">
                  {t('audio.clip_label', { index: idx + 1 })} · {t(`audio.lang_${clip.audio_lang}`)} ·{' '}
                  <span className="tabular-nums">{clip.duration_sec}s</span>
                </div>
                {playbackUrls[clip.client_clip_id] ? (
                  <audio controls src={playbackUrls[clip.client_clip_id]} className="mt-1 h-9 w-full" />
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => void handleDeleteClip(clip.client_clip_id)}
                aria-label={t('audio.delete_clip')}
                data-testid={`delete-clip-${clip.client_clip_id}`}
                className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-input border border-line bg-surface text-triage-red"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  Circle,
  Footprints,
  GraduationCap,
  Hand,
  Headphones,
  HelpCircle,
  ListMusic,
  Lock,
  Maximize,
  Minimize,
  Music2,
  Pause,
  Piano,
  Play,
  RotateCcw,
  ScanLine,
  SlidersHorizontal,
  Square,
  Star,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { SONGS } from "@/components/air-harp/engine/songs";
import { noteName } from "@/components/air-harp/engine/scale";
import type { HandTracker } from "@/components/air-harp/engine/tracker";
import {
  classifyError,
  isCameraBlockedByDocumentPolicy,
  reloadOnceForCameraPolicy,
  tryRecoverCameraPolicy,
  type ErrorKind,
} from "@/components/air-harp/errors";
import {
  Divider,
  downloadBlob,
  ErrorScreen,
  Field,
  formatTime,
  IconLink,
  pickRecorderMime,
  Segmented,
  Shortcut,
  stamp,
  StartingScreen,
  Stat,
  Toggle,
  ToolButton,
  type StartStep,
} from "@/components/air-harp/shared-ui";
import type { LessonStatus, LearnStyle } from "./engine/lesson";
import { PianoAudio, prefetchSamples } from "./engine/piano-audio";
import type { KeyboardPos, OctaveSetting, PianoEngine, PianoMode, PianoSettings, PianoStatus } from "./engine/piano-engine";

type Phase = "intro" | "starting" | "running" | "error";

interface Prefs extends PianoSettings {
  volume: number;
  muted: boolean;
}

const PREFS_KEY = "sukull.air-piano.prefs.v2";
const DEFAULT_PREFS: Prefs = {
  mode: "free",
  octaves: "auto",
  shift: 0,
  kbPos: "auto",
  showBlack: false,
  sustain: false,
  sensitivity: 0.5,
  thumb: true,
  showSkeleton: true,
  showNotes: true,
  dimVideo: true,
  songId: SONGS[0].id,
  learnStyle: "wait",
  speed: 1,
  volume: 0.85,
  muted: false,
};
const MAX_RECORD_SECONDS = 60;
const ATTRIBUTION = "Piyano sesi: Salamander Grand Piano · Alexander Holm · CC BY 3.0";

function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
    if (!SONGS.some((s) => s.id === p.songId)) p.songId = DEFAULT_PREFS.songId;
    if (!["auto", 1, 2, 3, 4].includes(p.octaves)) p.octaves = "auto";
    if (!["auto", "high", "mid", "low"].includes(p.kbPos)) p.kbPos = "auto";
    p.shift = Math.max(-2, Math.min(2, Math.round(p.shift) || 0));
    // Pedal her açılışta kapalı başlasın: unutulursa her şey birbirine karışır.
    p.sustain = false;
    return p;
  } catch {
    return DEFAULT_PREFS;
  }
}

function engineSettings(p: Prefs): PianoSettings {
  const { volume: _v, muted: _m, ...rest } = p;
  void _v;
  void _m;
  return rest;
}

const MODES: Record<PianoMode, { label: string; icon: typeof Piano; desc: string }> = {
  free: { label: "Serbest", icon: Piano, desc: "Klavye senin: istediğini çal." },
  learn: { label: "Eğitim", icon: GraduationCap, desc: "Düşen renkli notalara zamanında bas." },
};

export default function AirPiano({
  backHref = "/games",
  backLabel = "Oyunlar",
}: {
  backHref?: string;
  backLabel?: string;
} = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<PianoEngine | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const audioRef = useRef<PianoAudio | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startingRef = useRef(false);

  const [phase, setPhase] = useState<Phase>("intro");
  const [step, setStep] = useState<StartStep>("camera");
  const [modelProgress, setModelProgress] = useState(0);
  const [soundProgress, setSoundProgress] = useState(0);
  const [errorKind, setErrorKind] = useState<ErrorKind | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [status, setStatus] = useState<PianoStatus | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showSongs, setShowSongs] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [recording, setRecording] = useState<{ startedAt: number; elapsed: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pedalHeld, setPedalHeld] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // ------------------------------------------------------------ hazırlık

  useEffect(() => {
    // İstemci-içi geçişle (ör. /games veya /login sonrası) gelindiyse belge
    // `Permissions-Policy: camera=()` başlığını korur; tek seferlik tam yenilemeyle düzelt.
    if (isCameraBlockedByDocumentPolicy() && reloadOnceForCameraPolicy()) {
      return;
    }
    setPrefs(loadPrefs());
    setCanFullscreen(typeof document !== "undefined" && !!document.documentElement.requestFullscreen);
    let cancelled = false;
    // Model ve piyano kayıtları giriş ekranındayken insin.
    void import("@/components/air-harp/engine/tracker").then(({ preloadModel }) =>
      preloadModel((r) => !cancelled && setModelProgress(r)).catch(() => undefined),
    );
    void prefetchSamples();
    navigator.permissions
      ?.query({ name: "camera" as PermissionName })
      .then((p) => {
        if (!cancelled) setPermissionDenied(p.state === "denied");
        p.onchange = () => setPermissionDenied(p.state === "denied");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* gizli mod */
    }
    const engine = engineRef.current;
    if (engine) engine.updateSettings({ ...engineSettings(prefs), sustain: prefs.sustain || pedalHeld });
    audioRef.current?.setVolume(prefs.volume);
    audioRef.current?.setMuted(prefs.muted);
  }, [prefs, pedalHeld]);

  const teardown = useCallback(() => {
    try {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    } catch {
      /* yok say */
    }
    engineRef.current?.dispose();
    engineRef.current = null;
    trackerRef.current?.close();
    trackerRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioRef.current?.dispose();
    audioRef.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  // ------------------------------------------------------------ başlatma

  const start = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    setErrorKind(null);
    if (!window.isSecureContext) {
      setErrorKind("insecure");
      setPhase("error");
      startingRef.current = false;
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorKind("unsupported");
      setPhase("error");
      startingRef.current = false;
      return;
    }
    setPhase("starting");
    setStep("camera");

    // AudioContext tıklamanın içinde oluşturulmalı (iOS).
    let audio = audioRef.current;
    if (!audio) {
      try {
        audio = new PianoAudio();
        audio.setVolume(prefs.volume);
        audio.setMuted(prefs.muted);
        audioRef.current = audio;
        setSoundProgress(0);
        void audio.load((r) => setSoundProgress(r));
      } catch {
        audio = null;
      }
    }
    void audio?.resume();

    if (isCameraBlockedByDocumentPolicy() && reloadOnceForCameraPolicy()) {
      startingRef.current = false;
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, max: 60 } },
      });
    } catch (err) {
      const kind = classifyError(err);
      if (kind === "denied" && (await tryRecoverCameraPolicy())) {
        startingRef.current = false;
        return;
      }
      if (kind === "denied") setPermissionDenied(true);
      setErrorKind(kind);
      setPhase("error");
      teardown();
      startingRef.current = false;
      return;
    }

    try {
      streamRef.current = stream;
      setPermissionDenied(false);
      const video = videoRef.current!;
      video.muted = true;
      video.srcObject = stream;
      await video.play();
      if (!video.videoWidth) {
        await new Promise<void>((resolve) => {
          video.onloadedmetadata = () => resolve();
          window.setTimeout(resolve, 1500);
        });
      }
    } catch {
      setErrorKind("unknown");
      setPhase("error");
      teardown();
      startingRef.current = false;
      return;
    }

    setStep("model");
    try {
      const { createHandTracker } = await import("@/components/air-harp/engine/tracker");
      const tracker = await createHandTracker((r) => setModelProgress(r));
      trackerRef.current = tracker;
      const { PianoEngine } = await import("./engine/piano-engine");
      const engine = new PianoEngine(canvasRef.current!, videoRef.current!, tracker, audio ?? createSilentAudio(), setStatus);
      engineRef.current = engine;
      setPhase("running");
      requestAnimationFrame(() => {
        engine.resize();
        engine.updateSettings(engineSettings(prefsRef.current));
        engine.start();
      });
    } catch {
      setErrorKind("model");
      setPhase("error");
      teardown();
    } finally {
      startingRef.current = false;
    }
  }, [prefs, teardown]);

  // ------------------------------------------------------------ çalışırken

  useEffect(() => {
    if (phase !== "running") return;
    const onResize = () => engineRef.current?.resize();
    const onVisibility = () => {
      const engine = engineRef.current;
      if (!engine) return;
      if (document.hidden) engine.stop();
      else {
        engine.start();
        void audioRef.current?.resume();
      }
    };
    const onFs = () => {
      setIsFullscreen(!!document.fullscreenElement);
      window.setTimeout(() => engineRef.current?.resize(), 60);
    };
    const track = streamRef.current?.getVideoTracks()[0];
    const onEnded = () => {
      setErrorKind("inUse");
      setPhase("error");
      teardown();
    };
    track?.addEventListener("ended", onEnded);
    window.addEventListener("resize", onResize);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      track?.removeEventListener("ended", onEnded);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onFs);
    };
  }, [phase, teardown]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  const setMode = useCallback((mode: PianoMode) => {
    setPrefs((p) => ({ ...p, mode }));
    setShowSettings(false);
    setShowSongs(mode === "learn");
  }, []);

  const toggleMute = useCallback(() => setPrefs((p) => ({ ...p, muted: !p.muted })), []);
  const togglePedal = useCallback(() => setPrefs((p) => ({ ...p, sustain: !p.sustain })), []);
  const shiftOctave = useCallback(
    (d: number) =>
      setPrefs((p) => {
        const shift = Math.max(-2, Math.min(2, p.shift + d));
        return shift === p.shift ? p : { ...p, shift };
      }),
    [],
  );

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await containerRef.current?.requestFullscreen();
    } catch {
      /* desteklenmiyor */
    }
  }, []);

  const takeSnapshot = useCallback(async () => {
    const blob = await engineRef.current?.snapshot();
    if (blob) {
      downloadBlob(blob, `sukull-air-piano-${stamp()}.png`);
      flash("Fotoğraf kaydedildi");
    }
  }, [flash]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === "recording") rec.stop();
  }, []);

  const startRecording = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const fmt = pickRecorderMime();
    const canvas = engine.getCanvas();
    if (!fmt || typeof canvas.captureStream !== "function") {
      flash("Bu tarayıcı video kaydını desteklemiyor");
      return;
    }
    const tracks = [...canvas.captureStream(30).getVideoTracks()];
    if (audioRef.current) tracks.push(...audioRef.current.getRecordStream().getAudioTracks());
    const rec = new MediaRecorder(new MediaStream(tracks), { mimeType: fmt.mime, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      tracks.filter((t) => t.kind === "video").forEach((t) => t.stop());
      setRecording(null);
      if (chunks.length) {
        downloadBlob(new Blob(chunks, { type: fmt.mime.split(";")[0] }), `sukull-air-piano-${stamp()}.${fmt.ext}`);
        flash("Video indirildi");
      }
    };
    rec.start(1000);
    recorderRef.current = rec;
    setRecording({ startedAt: Date.now(), elapsed: 0 });
  }, [flash]);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - recording.startedAt) / 1000);
      if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
      else setRecording((r) => (r ? { ...r, elapsed } : r));
    }, 250);
    return () => window.clearInterval(id);
  }, [recording, stopRecording]);

  // Klavye kısayolları. Boşluk basılı tutulunca pedal (gerçek piyanodaki gibi).
  useEffect(() => {
    if (phase !== "running") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const mode = prefsRef.current.mode;
      switch (e.key.toLowerCase()) {
        case " ":
          e.preventDefault();
          if (!e.repeat) setPedalHeld(true);
          break;
        case "p":
          togglePedal();
          break;
        case "arrowleft":
          if (mode === "free") shiftOctave(-1);
          break;
        case "arrowright":
          if (mode === "free") shiftOctave(1);
          break;
        case "d":
          if (mode === "learn") engineRef.current?.toggleDemo();
          break;
        case "r":
          if (mode === "learn") engineRef.current?.restartLesson();
          break;
        case "k":
          engineRef.current?.recalibrate();
          break;
        case "m":
          toggleMute();
          break;
        case "h":
          setPrefs((p) => ({ ...p, showSkeleton: !p.showSkeleton }));
          break;
        case "n":
          setPrefs((p) => ({ ...p, showNotes: !p.showNotes }));
          break;
        case "f":
          void toggleFullscreen();
          break;
        case "escape":
          setShowSettings(false);
          setShowHelp(false);
          setShowSongs(false);
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") setPedalHeld(false);
    };
    const onBlur = () => setPedalHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [phase, toggleMute, togglePedal, shiftOctave, toggleFullscreen]);

  // ------------------------------------------------------------ ipucu

  const mode = prefs.mode;
  const lesson = status?.lesson;
  const [calibDoneAt, setCalibDoneAt] = useState(0);
  const calibrating = status?.calibrating;
  useEffect(() => {
    if (calibrating === false) setCalibDoneAt(Date.now());
  }, [calibrating]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (phase !== "running") return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [phase]);

  let hint: string | null = null;
  if (phase === "running" && status && !status.calibrating) {
    if (status.noHands) hint = "Ellerini teslim olur gibi kaldır ✋";
    else if (status.tooClose) hint = "Elini biraz geri çek ya da yukarı kaldır: bileğin de görünsün, basışlar daha iyi algılanır";
    else if (mode === "free" && now - calibDoneAt < 9000) hint = "Parmakların tuşların üstünde: basmak istediğin parmağı kameraya doğru bük";
  }
  const pedalOn = prefs.sustain || pedalHeld;
  const soundLoading = phase === "running" && soundProgress < 1;

  // ------------------------------------------------------------ görünüm

  return (
    <div ref={containerRef} className="fixed inset-0 z-[60] overflow-hidden bg-[#05060f] text-white select-none" style={{ touchAction: "none" }}>
      <video ref={videoRef} className="hidden" playsInline muted autoPlay />
      <canvas
        ref={canvasRef}
        className={`absolute inset-0 h-full w-full transition-opacity duration-500 ${phase === "running" ? "opacity-100" : "opacity-0"}`}
        aria-label="Air Piano sahnesi"
      />

      {phase === "intro" && (
        <IntroScreen
          onStart={start}
          modelProgress={modelProgress}
          permissionDenied={permissionDenied}
          backHref={backHref}
          backLabel={backLabel}
        />
      )}
      {phase === "starting" && <StartingScreen step={step} progress={modelProgress} />}
      {phase === "error" && errorKind && (
        <ErrorScreen
          kind={errorKind}
          app="Air Piano"
          backHref={backHref}
          backLabel={backHref === "/games" ? "Oyunlara dön" : backHref === "/air" ? "Enstrümanlara dön" : "Ana sayfaya dön"}
          onRetry={() => {
            setPhase("intro");
            void start();
          }}
        />
      )}

      {phase === "running" && (
        <>
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-4" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
            <div className="pointer-events-auto flex items-center gap-2">
              <IconLink href={backHref} label={backHref === "/games" ? "Oyunlara dön" : backHref === "/air" ? "Enstrümanlara dön" : "Ana sayfaya dön"}>
                <ArrowLeft className="h-5 w-5" />
              </IconLink>
              <ModeSwitch mode={mode} onChange={setMode} />
            </div>

            {recording && (
              <div className="pointer-events-auto flex items-center gap-2 rounded-full bg-red-600/90 px-3 py-1.5 text-sm font-semibold shadow-lg">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" />
                {formatTime(recording.elapsed)} / {formatTime(MAX_RECORD_SECONDS)}
              </div>
            )}

            <div className="pointer-events-auto flex items-center justify-end gap-1 rounded-2xl bg-black/40 p-1 backdrop-blur-md sm:gap-1.5 sm:p-1.5">
              {mode === "free" && status && (
                <div className="hidden items-center gap-1 sm:flex">
                  <ToolButton label="Bir oktav pes (←)" onClick={() => shiftOctave(-1)} disabled={prefs.shift <= -2}>
                    <ChevronLeft className="h-5 w-5" />
                  </ToolButton>
                  <span className="min-w-[4.5rem] text-center text-xs font-semibold tabular-nums text-white/75">
                    {noteName(status.range.lo)}–{noteName(status.range.hi)}
                  </span>
                  <ToolButton label="Bir oktav tiz (→)" onClick={() => shiftOctave(1)} disabled={prefs.shift >= 2}>
                    <ChevronRight className="h-5 w-5" />
                  </ToolButton>
                  <Divider />
                </div>
              )}
              <ToolButton label={pedalOn ? "Pedalı bırak (P / Boşluk)" : "Pedal: sesler uzasın (P / Boşluk)"} onClick={togglePedal} active={pedalOn}>
                <Footprints className="h-5 w-5" />
              </ToolButton>
              <ToolButton label={prefs.muted ? "Sesi aç (M)" : "Sesi kapat (M)"} onClick={toggleMute} active={prefs.muted}>
                {prefs.muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </ToolButton>
              <div className="hidden items-center gap-1.5 sm:flex">
                <ToolButton label={recording ? "Kaydı durdur" : "Video kaydet"} onClick={recording ? stopRecording : startRecording} active={!!recording}>
                  {recording ? <Square className="h-4 w-4 fill-current" /> : <Circle className="h-5 w-5 text-red-400" />}
                </ToolButton>
                <ToolButton label="Fotoğraf çek" onClick={takeSnapshot}>
                  <Camera className="h-5 w-5" />
                </ToolButton>
                <Divider />
              </div>
              {recording && (
                <span className="sm:hidden">
                  <ToolButton label="Kaydı durdur" onClick={stopRecording} active>
                    <Square className="h-4 w-4 fill-current" />
                  </ToolButton>
                </span>
              )}
              <ToolButton label="Ayarlar" onClick={() => setShowSettings((v) => !v)} active={showSettings}>
                <SlidersHorizontal className="h-5 w-5" />
              </ToolButton>
              <div className="hidden items-center gap-1.5 sm:flex">
                <ToolButton label="Nasıl çalınır?" onClick={() => setShowHelp(true)}>
                  <HelpCircle className="h-5 w-5" />
                </ToolButton>
                {canFullscreen && (
                  <ToolButton label="Tam ekran (F)" onClick={toggleFullscreen}>
                    {isFullscreen ? <Minimize className="h-5 w-5" /> : <Maximize className="h-5 w-5" />}
                  </ToolButton>
                )}
              </div>
            </div>
          </div>

          {soundLoading && (
            <div className="pointer-events-none absolute left-1/2 top-[4.25rem] -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-xs text-white/70 backdrop-blur">
              Piyano sesi yükleniyor… %{Math.round(soundProgress * 100)}
            </div>
          )}

          {showSettings && (
            <SettingsPanel
              prefs={prefs}
              setPrefs={setPrefs}
              status={status}
              onClose={() => setShowSettings(false)}
              onRecalibrate={() => {
                setShowSettings(false);
                engineRef.current?.recalibrate();
              }}
              actions={[
                { label: "Video kaydet", icon: Circle, onClick: startRecording, hidden: !!recording },
                { label: "Fotoğraf", icon: Camera, onClick: takeSnapshot },
                { label: "Yardım", icon: HelpCircle, onClick: () => setShowHelp(true) },
                ...(canFullscreen ? [{ label: isFullscreen ? "Küçült" : "Tam ekran", icon: isFullscreen ? Minimize : Maximize, onClick: () => void toggleFullscreen() }] : []),
              ]}
            />
          )}

          {status?.calibrating && (
            <Calibration
              progress={status.calibProgress}
              noHands={status.noHands || status.handsVisible === 0}
              onSkip={() => engineRef.current?.skipCalibration()}
            />
          )}

          {mode === "learn" && lesson && !lesson.finished && !status?.calibrating && (
            <LessonBar
              lesson={lesson}
              onStyle={(learnStyle) => setPrefs((p) => ({ ...p, learnStyle }))}
              onDemo={() => engineRef.current?.toggleDemo()}
              onRestart={() => engineRef.current?.restartLesson()}
              onPick={() => setShowSongs(true)}
            />
          )}

          {mode === "learn" && lesson?.finished && !showSongs && (
            <LessonResult
              lesson={lesson}
              onAgain={() => engineRef.current?.restartLesson()}
              onPick={() => setShowSongs(true)}
              onDemo={() => engineRef.current?.toggleDemo()}
            />
          )}

          {showSongs && (
            <SongPicker
              current={prefs.songId}
              onPick={(id) => {
                setPrefs((p) => ({ ...p, songId: id }));
                setShowSongs(false);
                window.setTimeout(() => engineRef.current?.restartLesson(), 0);
              }}
              onClose={() => setShowSongs(false)}
            />
          )}

          {hint && (
            <div className="pointer-events-none absolute inset-x-0 top-24 flex justify-center px-4">
              <div className="rounded-full bg-black/55 px-5 py-2.5 text-center text-sm font-medium shadow-xl backdrop-blur-md sm:text-base">{hint}</div>
            </div>
          )}

          {toast && (
            <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center">
              <div className="rounded-full bg-white/90 px-4 py-2 text-sm font-semibold text-black shadow-lg">{toast}</div>
            </div>
          )}

          {showHelp && <HelpDialog mode={mode} onClose={() => setShowHelp(false)} />}
        </>
      )}
    </div>
  );
}

/** Ses açılamazsa motor yine çalışsın. */
function createSilentAudio(): PianoAudio {
  return {
    noteOn: () => 0,
    noteOff: () => undefined,
    cancel: () => undefined,
    setSustain: () => undefined,
    allNotesOff: () => undefined,
    range: { lo: 48, hi: 84 },
  } as unknown as PianoAudio;
}

// ============================================================ alt bileşenler

const STEPS: Record<PianoMode, { icon: typeof Hand; title: string; text: string }[]> = {
  free: [
    { icon: Hand, title: "Ellerini kaldır", text: "Teslim olur gibi: avuçların kameraya dönük, parmakların yukarıda. Bir an böyle tut." },
    { icon: ScanLine, title: "Hizala", text: "Klavye parmaklarının altına yerleşir: parmak uçların tuşların üstünde durur. Elini kaldırıp indirirsen klavye seni izler." },
    { icon: Piano, title: "Bük ve bas", text: "Yalnızca o parmağı kameraya doğru hızlıca bük: tuş parmağınla birlikte iner. Düzeltince bırakılır." },
  ],
  learn: [
    { icon: ListMusic, title: "Şarkı seç", text: "Kolaydan zora sıralı şarkılardan birini seç. İstersen önce Dinle." },
    { icon: Music2, title: "Notaları izle", text: "Şarkının tuşları sağ elinin altına yerleşir. Renkli kutu tuşa değince o tuşun üstündeki parmağını bük." },
    { icon: GraduationCap, title: "Bekle ya da Ritim", text: "Bekle modunda müzik seni bekler. Ritim modunda zamanında basmaya çalış." },
  ],
};

function IntroScreen({
  onStart,
  modelProgress,
  permissionDenied,
  backHref,
  backLabel,
}: {
  onStart: () => void;
  modelProgress: number;
  permissionDenied: boolean;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="absolute inset-0 overflow-y-auto">
      <DecorKeys />
      <div className="relative mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center gap-7 px-5 py-16 text-center">
        <Link href={backHref} className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm text-white/80 transition hover:bg-white/20">
          <ArrowLeft className="h-4 w-4" /> {backLabel}
        </Link>
        <div>
          <p className="mb-2 text-sm font-semibold uppercase tracking-[0.25em] text-cyan-300/80">Sukull Lab</p>
          <h1 className="bg-gradient-to-r from-amber-200 via-rose-300 to-sky-300 bg-clip-text text-5xl font-extrabold tracking-tight text-transparent sm:text-6xl">Air Piano</h1>
          <p className="mt-3 text-lg text-white/75">Ellerini kaldır, parmaklarını bük: havada piyano çal.</p>
        </div>

        <div className="grid w-full gap-3 sm:grid-cols-3">
          {STEPS.free.map(({ icon: Icon, title, text }, i) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
              <div className="mb-2 flex items-center gap-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-xs font-bold">{i + 1}</span>
                <Icon className="h-5 w-5 text-sky-300" />
              </div>
              <p className="font-semibold">{title}</p>
              <p className="mt-1 text-sm text-white/60">{text}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap justify-center gap-2 text-sm">
          {(Object.keys(MODES) as PianoMode[]).map((m) => {
            const { icon: Icon, label, desc } = MODES[m];
            return (
              <span key={m} className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-white/75">
                <Icon className="h-4 w-4 text-amber-200" />
                <b className="font-semibold text-white">{label}</b> {desc}
              </span>
            );
          })}
        </div>

        {permissionDenied && (
          <div className="w-full rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            Kamera izni daha önce reddedilmiş. Başlamak için tarayıcı ayarlarından bu site için kamerayı açman gerekiyor.
          </div>
        )}

        <button
          type="button"
          onClick={onStart}
          className="inline-flex items-center gap-3 rounded-full bg-gradient-to-r from-amber-400 via-rose-500 to-sky-500 px-8 py-4 text-lg font-bold shadow-[0_0_40px_rgba(244,114,182,0.45)] transition hover:scale-[1.03] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white active:scale-[0.98]"
        >
          <Camera className="h-6 w-6" />
          Kamerayı aç ve başla
        </button>

        <div className="flex flex-col items-center gap-2 text-sm text-white/55">
          <p className="flex items-center gap-2">
            <Lock className="h-4 w-4 shrink-0" />
            Görüntün yalnızca bu cihazda işlenir. Hiçbir yere gönderilmez ve kaydedilmez.
          </p>
          <p className="flex items-center gap-2">
            <Headphones className="h-4 w-4 shrink-0" />
            Kamerayı göz hizasına koy, ellerini 40–70 cm uzakta tut. Işık önden gelsin.
          </p>
          {modelProgress > 0 && modelProgress < 1 && <p className="text-xs text-white/40">Hazırlanıyor… %{Math.round(modelProgress * 100)}</p>}
          <p className="text-xs text-white/35">{ATTRIBUTION}</p>
        </div>
      </div>
    </div>
  );
}

function DecorKeys() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex h-40 justify-center gap-[3px] opacity-[0.08]">
      {Array.from({ length: 22 }, (_, i) => (
        <div key={i} className="relative h-full w-10 rounded-b-md bg-white">
          {[0, 1, 3, 4, 5].includes(i % 7) && <div className="absolute -right-3 top-0 z-10 h-24 w-6 rounded-b bg-black" />}
        </div>
      ))}
    </div>
  );
}

function ModeSwitch({ mode, onChange }: { mode: PianoMode; onChange: (m: PianoMode) => void }) {
  return (
    <div role="tablist" aria-label="Mod" className="flex rounded-2xl bg-black/40 p-1 backdrop-blur-md">
      {(Object.keys(MODES) as PianoMode[]).map((m) => {
        const { icon: Icon, label } = MODES[m];
        const active = m === mode;
        return (
          <button
            key={m}
            role="tab"
            aria-selected={active}
            type="button"
            title={label}
            onClick={() => onChange(m)}
            className={`flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition ${active ? "bg-white text-black" : "text-white/75 hover:bg-white/10"}`}
          >
            <Icon className="h-4 w-4" />
            <span className="hidden sm:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}

function Calibration({ progress, noHands, onSkip }: { progress: number; noHands: boolean; onSkip: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/4 flex justify-center px-4">
      <div className="pointer-events-auto w-full max-w-sm rounded-3xl border border-white/10 bg-black/60 p-5 text-center shadow-2xl backdrop-blur-md">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-sky-400/15 text-3xl">🙌</div>
        <p className="text-lg font-bold">{noHands ? "Ellerini kaldır" : "Böyle tut…"}</p>
        <p className="mt-1 text-sm text-white/65">
          Teslim olur gibi: avuçların kameraya dönük, parmakların rahatça yukarıda ve aralıklı. Klavye parmak uçlarının hizasına ve parmak aralığına göre yerleşecek.
        </p>
        <div className="mx-auto mt-4 h-2 w-56 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-sky-400 transition-[width] duration-200" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <button type="button" onClick={onSkip} className="mt-4 text-xs text-white/50 underline-offset-2 hover:text-white/80 hover:underline">
          Atla
        </button>
      </div>
    </div>
  );
}

const LEVELS = { 1: "Kolay", 2: "Orta", 3: "Zor" } as const;

function SongPicker({ current, onPick, onClose }: { current: string; onPick: (id: string) => void; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Şarkı seç"
        className="relative max-h-full w-full max-w-lg overflow-y-auto rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={onClose} aria-label="Kapat" className="absolute right-4 top-4 rounded-full p-1.5 hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
        <h2 className="text-xl font-bold">Şarkı seç</h2>
        <p className="mb-4 mt-1 text-sm text-white/60">Düşen renkli notalar hangi tuşa ne zaman basacağını gösterir.</p>
        <div className="space-y-2">
          {SONGS.map((song) => (
            <button
              key={song.id}
              type="button"
              onClick={() => onPick(song.id)}
              className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                song.id === current ? "border-sky-300/70 bg-sky-400/10" : "border-white/10 bg-white/[0.04] hover:bg-white/10"
              }`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-amber-400/80 to-sky-400/80">
                <Music2 className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{song.title}</span>
                <span className="block truncate text-sm text-white/55">{song.subtitle}</span>
              </span>
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                  song.level === 1 ? "bg-emerald-400/15 text-emerald-200" : song.level === 2 ? "bg-amber-400/15 text-amber-200" : "bg-rose-400/15 text-rose-200"
                }`}
              >
                {LEVELS[song.level]}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function LessonBar({
  lesson,
  onStyle,
  onDemo,
  onRestart,
  onPick,
}: {
  lesson: LessonStatus;
  onStyle: (v: LearnStyle) => void;
  onDemo: () => void;
  onRestart: () => void;
  onPick: () => void;
}) {
  const pct = lesson.total ? Math.round((lesson.index / lesson.total) * 100) : 0;
  const state = lesson.demo
    ? "Dinleniyor…"
    : lesson.waiting
      ? "Doğru tuşu bekliyor"
      : lesson.style === "flow"
        ? `Kaçan ${lesson.missed}`
        : `Hata ${lesson.wrong}`;
  // İnce tek satır: düşen notalara yer kalsın. Geniş ekranda üst çubuğun
  // ortasında, dar ekranda onun hemen altında.
  return (
    <div className="absolute left-1/2 top-[4.25rem] z-[5] flex w-[min(36rem,calc(100vw-1.5rem))] -translate-x-1/2 items-center gap-2 rounded-2xl border border-white/10 bg-black/70 px-2 py-1.5 shadow-xl backdrop-blur-md xl:top-3 xl:w-[34rem]">
      <button type="button" onClick={onPick} className="flex min-w-0 shrink items-center gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-white/10" title="Şarkı seç">
        <ListMusic className="h-4 w-4 shrink-0 text-sky-300" />
        <span className="truncate text-sm font-semibold">{lesson.title}</span>
      </button>
      <div className="min-w-[4.5rem] flex-1">
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-amber-300 to-sky-400 transition-[width]" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-0.5 flex justify-between gap-2 text-[11px] leading-tight text-white/55">
          <span className="tabular-nums">
            {lesson.index}/{lesson.total}
          </span>
          <span className="truncate">{state}</span>
        </div>
      </div>
      <div className="hidden w-32 shrink-0 sm:block">
        <Segmented
          options={[
            { value: "wait", label: "Bekle" },
            { value: "flow", label: "Ritim" },
          ]}
          value={lesson.style}
          onChange={onStyle}
        />
      </div>
      <ToolButton label={lesson.demo ? "Dinlemeyi durdur (D)" : "Dinle (D)"} onClick={onDemo} active={lesson.demo}>
        {lesson.demo ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
      </ToolButton>
      <ToolButton label="Baştan (R)" onClick={onRestart}>
        <RotateCcw className="h-4 w-4" />
      </ToolButton>
    </div>
  );
}

function LessonResult({ lesson, onAgain, onPick, onDemo }: { lesson: LessonStatus; onAgain: () => void; onPick: () => void; onDemo: () => void }) {
  if (lesson.demo) {
    return (
      <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
        <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-6 text-center shadow-2xl">
          <p className="text-lg font-bold">Şimdi sıra sende!</p>
          <p className="mt-1 text-sm text-white/60">{lesson.title}</p>
          <div className="mt-5 flex justify-center gap-2">
            <button type="button" onClick={onAgain} className="rounded-full bg-white px-5 py-2.5 font-semibold text-black hover:bg-white/90">
              Çalmaya başla
            </button>
            <button type="button" onClick={onDemo} className="rounded-full bg-white/10 px-5 py-2.5 font-semibold hover:bg-white/20">
              Tekrar dinle
            </button>
          </div>
        </div>
      </div>
    );
  }
  const hits = lesson.perfect + lesson.good;
  const penalty = lesson.style === "wait" ? lesson.wrong * 0.5 : lesson.missed + lesson.wrong * 0.3;
  const score = lesson.total ? Math.max(0, (lesson.perfect + lesson.good * 0.6 - penalty) / lesson.total) : 0;
  const stars = score >= 0.9 ? 3 : score >= 0.65 ? 2 : score > 0.3 ? 1 : 0;
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-6 text-center shadow-2xl">
        <div className="flex justify-center gap-1">
          {[0, 1, 2].map((i) => (
            <Star key={i} className={`h-9 w-9 ${i < stars ? "fill-amber-300 text-amber-300" : "text-white/20"}`} />
          ))}
        </div>
        <p className="mt-3 text-xl font-bold">{stars === 3 ? "Harika çaldın!" : stars === 2 ? "Çok iyi!" : "Tamamladın!"}</p>
        <p className="text-sm text-white/60">{lesson.title}</p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {lesson.style === "flow" ? (
            <>
              <Stat label="Mükemmel" value={String(lesson.perfect)} />
              <Stat label="İyi" value={String(lesson.good)} />
              <Stat label="Kaçan" value={String(lesson.missed)} />
            </>
          ) : (
            <>
              <Stat label="Doğru" value={String(hits)} />
              <Stat label="Hatalı basış" value={String(lesson.wrong)} />
              <Stat label="Nota" value={String(lesson.total)} />
            </>
          )}
        </div>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onAgain} className="rounded-full bg-white px-5 py-2.5 font-semibold text-black hover:bg-white/90">
            Tekrar çal
          </button>
          <button type="button" onClick={onPick} className="rounded-full bg-white/10 px-5 py-2.5 font-semibold hover:bg-white/20">
            Başka şarkı
          </button>
        </div>
      </div>
    </div>
  );
}

function HelpDialog({ mode, onClose }: { mode: PianoMode; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nasıl çalınır"
        className="relative max-h-full w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={onClose} aria-label="Kapat" className="absolute right-4 top-4 rounded-full p-1.5 hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
        <h2 className="mb-4 text-xl font-bold">Nasıl çalınır? · {MODES[mode].label}</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {[...STEPS.free, ...(mode === "learn" ? STEPS.learn : [])].map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <Icon className="mb-2 h-5 w-5 text-sky-300" />
              <p className="font-semibold">{title}</p>
              <p className="mt-1 text-sm text-white/60">{text}</p>
            </div>
          ))}
        </div>
        <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm text-white/70">
          <p className="mb-1 font-semibold text-white">Neden bazen çalmıyor?</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>Yavaşça bükülen parmak basış sayılmaz: tuşa basar gibi hızlı ve kararlı bük.</li>
            <li>Bütün parmakları birden kapatmak (yumruk, el indirmek) ses çıkarmaz: basan parmak diğerlerinden farklı hareket etmeli.</li>
            <li>Parmak tuşun üstünde değilse ses çıkmaz (gerçek piyano gibi). Klavye ellerinin yüksekliğini izler; bileklerin de kadrajda kalsın.</li>
            <li>Elini çevirme: ortadaki tuşlar için elini yana kaydır. Eğitimde şarkının tuşları zaten sağ elinin altına gelir.</li>
            <li>El hızla kayarken basılmaz: önce tuşun hizasına gel, sonra bas.</li>
            <li>Parmak ucundaki halka dolarsa tuşa basılır. Hep yarım kalıyorsa ayarlardan basma hassasiyetini artır.</li>
          </ul>
        </div>
        <div className="mt-5 grid gap-x-6 gap-y-1.5 text-sm text-white/65 sm:grid-cols-2">
          <Shortcut k="Boşluk (basılı)" v="Pedal" />
          <Shortcut k="P" v="Pedalı aç / kapat" />
          {mode === "free" && <Shortcut k="← / →" v="Oktav kaydır" />}
          {mode === "learn" && <Shortcut k="D" v="Dinle / durdur" />}
          {mode === "learn" && <Shortcut k="R" v="Baştan başla" />}
          <Shortcut k="K" v="Ellerini yeniden tanıt" />
          <Shortcut k="M" v="Ses aç / kapat" />
          <Shortcut k="H" v="El iskeletini göster / gizle" />
          <Shortcut k="N" v="Nota adlarını göster / gizle" />
          <Shortcut k="F" v="Tam ekran" />
        </div>
        <p className="mt-5 text-xs text-white/40">
          {ATTRIBUTION} (
          <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer" className="underline">
            lisans
          </a>
          )
        </p>
      </div>
    </div>
  );
}

function SettingsPanel({
  prefs,
  setPrefs,
  status,
  onClose,
  onRecalibrate,
  actions,
}: {
  prefs: Prefs;
  setPrefs: React.Dispatch<React.SetStateAction<Prefs>>;
  status: PianoStatus | null;
  onClose: () => void;
  onRecalibrate: () => void;
  actions: { label: string; icon: typeof Camera; onClick: () => void; hidden?: boolean }[];
}) {
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  const sens = prefs.sensitivity;
  return (
    <div className="absolute right-3 top-[4.5rem] z-10 max-h-[calc(100%-5.5rem)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-white/10 bg-[#0b0d1d]/90 p-4 shadow-2xl backdrop-blur-md sm:right-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold">Ayarlar</h3>
        <button type="button" onClick={onClose} aria-label="Kapat" className="rounded-full p-1 hover:bg-white/10">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mb-3 grid grid-cols-4 gap-1.5 sm:hidden">
        {actions
          .filter((a) => !a.hidden)
          .map(({ label, icon: Icon, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                onClose();
                onClick();
              }}
              className="flex flex-col items-center gap-1 rounded-xl bg-white/10 px-1 py-2 text-[11px] transition hover:bg-white/20"
            >
              <Icon className="h-5 w-5" />
              {label}
            </button>
          ))}
      </div>

      {prefs.mode === "free" ? (
        <>
          <Field label={`Klavye genişliği${prefs.octaves === "auto" && status ? ` · ${status.octaves} oktav` : ""}`}>
            <Segmented
              options={[
                { value: "auto", label: "Oto" },
                { value: "1", label: "1" },
                { value: "2", label: "2" },
                { value: "3", label: "3" },
                { value: "4", label: "4" },
              ]}
              value={String(prefs.octaves)}
              onChange={(v) => set("octaves", (v === "auto" ? "auto" : Number(v)) as OctaveSetting)}
            />
          </Field>
          <p className="-mt-2 mb-3 px-1 text-xs leading-snug text-white/50">
            Az oktav = geniş tuşlar, daha kolay isabet. Oto, parmak aralığına göre seçer.
          </p>
          <Field label="Oktav kaydır">
            <Segmented
              options={[-2, -1, 0, 1, 2].map((n) => ({ value: String(n), label: n > 0 ? `+${n}` : String(n) }))}
              value={String(prefs.shift)}
              onChange={(v) => set("shift", Number(v))}
            />
          </Field>
          <Toggle label="Siyah tuşlar" checked={prefs.showBlack} onChange={(v) => set("showBlack", v)} />
        </>
      ) : (
        <>
          <Field label="Çalış biçimi">
            <Segmented
              options={[
                { value: "wait", label: "Bekle" },
                { value: "flow", label: "Ritim" },
              ]}
              value={prefs.learnStyle}
              onChange={(v) => set("learnStyle", v as LearnStyle)}
            />
          </Field>
          <Field label="Tempo">
            <Segmented
              options={[
                { value: "0.6", label: "Yavaş" },
                { value: "0.8", label: "Orta" },
                { value: "1", label: "Normal" },
              ]}
              value={String(prefs.speed)}
              onChange={(v) => set("speed", Number(v))}
            />
          </Field>
          <p className="-mt-1 mb-3 rounded-xl bg-white/[0.04] px-3 py-2 text-xs text-white/55">Eğitimde klavye, seçilen şarkının notalarına göre otomatik ayarlanır.</p>
        </>
      )}

      <Field label="Klavyenin yeri">
        <Segmented
          options={[
            { value: "auto", label: "Oto" },
            { value: "high", label: "Yukarı" },
            { value: "mid", label: "Orta" },
            { value: "low", label: "Aşağı" },
          ]}
          value={prefs.kbPos}
          onChange={(v) => set("kbPos", v as KeyboardPos)}
        />
      </Field>
      <p className="-mt-2 mb-3 px-1 text-xs leading-snug text-white/50">Oto: parmak uçlarının hizası. Avucun kadrajda kalmalı.</p>
      <Field label={`Basma hassasiyeti · ${sens <= 0.3 ? "hafif bükmek yeter" : sens >= 0.7 ? "belirgin bükmek gerekir" : "orta"}`}>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={1 - sens}
          onChange={(e) => set("sensitivity", Math.round((1 - Number(e.target.value)) * 100) / 100)}
          className="w-full accent-sky-400"
          aria-label="Basma hassasiyeti"
        />
        <div className="flex justify-between text-[11px] text-white/40">
          <span>Daha kararlı</span>
          <span>Daha hassas</span>
        </div>
      </Field>
      <Toggle label="Baş parmakla da bas" checked={prefs.thumb} onChange={(v) => set("thumb", v)} />
      <Toggle label="Pedal (sesler uzasın)" checked={prefs.sustain} onChange={(v) => set("sustain", v)} />

      <Field label={`Ses düzeyi · %${Math.round(prefs.volume * 100)}`}>
        <input type="range" min={0} max={1} step={0.01} value={prefs.volume} onChange={(e) => set("volume", Number(e.target.value))} className="w-full accent-sky-400" />
      </Field>

      <div className="mb-3 space-y-0.5">
        <Toggle label="El iskeleti" checked={prefs.showSkeleton} onChange={(v) => set("showSkeleton", v)} />
        <Toggle label="Nota adları" checked={prefs.showNotes} onChange={(v) => set("showNotes", v)} />
        <Toggle label="Kamerayı karart" checked={prefs.dimVideo} onChange={(v) => set("dimVideo", v)} />
      </div>

      <button
        type="button"
        onClick={onRecalibrate}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold transition hover:bg-white/20"
      >
        <Hand className="h-4 w-4" /> Ellerimi yeniden tanı (K)
      </button>
      {status?.lowPower && <p className="mt-3 text-xs text-amber-200/80">Cihaz zorlandığı için görsel efektler azaltıldı.</p>}
      <p className="mt-3 text-[11px] leading-snug text-white/35">{ATTRIBUTION}</p>
    </div>
  );
}

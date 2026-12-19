"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Camera,
  Circle,
  GraduationCap,
  Hand,
  Layers3,
  LayoutGrid,
  ListMusic,
  Pause,
  Piano,
  Play,
  RotateCcw,
  Sparkles,
  Star,
  Headphones,
  HelpCircle,
  Lock,
  Maximize,
  Minimize,
  MoveHorizontal,
  Music2,
  SlidersHorizontal,
  Square,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Waves,
  X,
} from "lucide-react";
import { HarpAudio, TIMBRES, type Timbre } from "./engine/audio";
import type { AirHarpEngine, EngineSettings, EngineStatus, Mode } from "./engine/engine";
import { ROOT_NAMES, SCALES, type ScaleId } from "./engine/scale";
import { SONGS } from "./engine/songs";
import type { HandTracker } from "./engine/tracker";
import {
  classifyError,
  isCameraBlockedByDocumentPolicy,
  reloadOnceForCameraPolicy,
  tryRecoverCameraPolicy,
  type ErrorKind,
} from "./errors";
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
} from "./shared-ui";

type Phase = "intro" | "starting" | "running" | "error";

interface Prefs extends EngineSettings {
  timbre: Timbre;
  volume: number;
  muted: boolean;
}

const PREFS_KEY = "sukull.air-harp.prefs.v2";
const DEFAULT_PREFS: Prefs = {
  mode: "harp",
  scale: "hirajoshi",
  harpScale: "pentatonic",
  root: 0,
  chordKey: "major",
  chordPad: true,
  songId: SONGS[0].id,
  depthMode: false,
  depthSensitivity: 0.5,
  showSkeleton: true,
  showNotes: true,
  dimVideo: false,
  timbre: "harp",
  volume: 0.85,
  muted: false,
};
const MAX_RECORD_SECONDS = 60;

function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    const merged = { ...DEFAULT_PREFS, ...parsed };
    if (!(merged.scale in SCALES)) merged.scale = DEFAULT_PREFS.scale;
    if (!(merged.harpScale in SCALES)) merged.harpScale = DEFAULT_PREFS.harpScale;
    if (!(merged.timbre in TIMBRES)) merged.timbre = DEFAULT_PREFS.timbre;
    if (!(merged.mode in MODES)) merged.mode = DEFAULT_PREFS.mode;
    if (!SONGS.some((s) => s.id === merged.songId)) merged.songId = DEFAULT_PREFS.songId;
    return merged;
  } catch {
    return DEFAULT_PREFS;
  }
}

const MODES: Record<Mode, { label: string; icon: typeof Piano; desc: string }> = {
  harp: { label: "Arp", icon: Piano, desc: "Hazır teller. Elini üzerlerinden süpür." },
  chord: { label: "Akor", icon: LayoutGrid, desc: "Solda akor seç, sağda telleri süpür." },
  depth: { label: "3B Arp", icon: Layers3, desc: "Teller derinlikte: üst tel için eli yaklaştır, alt için uzaklaştır." },
  learn: { label: "Eğitim", icon: GraduationCap, desc: "Parlayan tele nişan al, hafifçe kaydırıp çal." },
  free: { label: "Serbest", icon: Sparkles, desc: "Havaya kendi tellerini ger." },
};
const MODE_ORDER: Mode[] = ["harp", "chord", "depth", "learn", "free"];

function engineSettings(p: Prefs): EngineSettings {
  return {
    mode: p.mode,
    scale: p.scale,
    harpScale: p.harpScale,
    root: p.root,
    chordKey: p.chordKey,
    chordPad: p.chordPad,
    songId: p.songId,
    depthMode: p.depthMode,
    depthSensitivity: p.depthSensitivity,
    showSkeleton: p.showSkeleton,
    showNotes: p.showNotes,
    dimVideo: p.dimVideo,
  };
}

export default function AirHarp({
  backHref = "/games",
  backLabel = "Oyunlar",
}: {
  backHref?: string;
  backLabel?: string;
} = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const engineRef = useRef<AirHarpEngine | null>(null);
  const trackerRef = useRef<HandTracker | null>(null);
  const audioRef = useRef<HarpAudio | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const startingRef = useRef(false);

  const [phase, setPhase] = useState<Phase>("intro");
  const [step, setStep] = useState<StartStep>("camera");
  const [modelProgress, setModelProgress] = useState(0);
  const [errorKind, setErrorKind] = useState<ErrorKind | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const [recording, setRecording] = useState<{ startedAt: number; elapsed: number } | null>(null);
  const [firstStringAt, setFirstStringAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [showSongs, setShowSongs] = useState(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  // ------------------------------------------------------------ hazırlık

  useEffect(() => {
    if (isCameraBlockedByDocumentPolicy() && reloadOnceForCameraPolicy()) {
      return;
    }
    setPrefs(loadPrefs());
    setCanFullscreen(typeof document !== "undefined" && !!document.documentElement.requestFullscreen);

    // Modeli giriş ekranındayken indirmeye başla: "Başla"ya basınca beklemesin.
    let cancelled = false;
    void import("./engine/tracker").then(({ preloadModel }) =>
      preloadModel((r) => !cancelled && setModelProgress(r)).catch(() => {
        /* asıl başlatmada tekrar denenecek */
      }),
    );

    // Daha önce reddedildiyse giriş ekranında söyle.
    navigator.permissions
      ?.query({ name: "camera" as PermissionName })
      .then((p) => {
        if (!cancelled) setPermissionDenied(p.state === "denied");
        p.onchange = () => setPermissionDenied(p.state === "denied");
      })
      .catch(() => {
        /* Firefox kamera iznini sorgulatmaz */
      });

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
    engineRef.current?.updateSettings(engineSettings(prefs));
    const audio = audioRef.current;
    if (audio) {
      if (audio.timbre !== prefs.timbre) {
        audio.timbre = prefs.timbre;
      }
      audio.setVolume(prefs.volume);
      audio.setMuted(prefs.muted);
    }
  }, [prefs]);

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

    // AudioContext, tıklamanın kullanıcı etkileşimi içinde oluşturulmalı (iOS).
    if (!audioRef.current) {
      try {
        const audio = new HarpAudio();
        audio.timbre = prefs.timbre;
        audio.setVolume(prefs.volume);
        audio.setMuted(prefs.muted);
        audioRef.current = audio;
      } catch {
        /* ses olmadan da çalışır */
      }
    }
    void audioRef.current?.resume();

    if (isCameraBlockedByDocumentPolicy() && reloadOnceForCameraPolicy()) {
      startingRef.current = false;
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 60, max: 60 },
        },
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
      const { createHandTracker } = await import("./engine/tracker");
      const tracker = await createHandTracker((r) => setModelProgress(r));
      trackerRef.current = tracker;
      const { AirHarpEngine } = await import("./engine/engine");
      const engine = new AirHarpEngine(
        canvasRef.current!,
        videoRef.current!,
        tracker,
        audioRef.current ?? createSilentAudio(),
        setStatus,
      );
      engineRef.current = engine;
      setPhase("running");
      // Canvas görünür olduktan sonra boyutunu ölç ve başlat.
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
    // Kamera bağlantısı koparsa (USB çıkarıldı, başka uygulama aldı) bildir.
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

  // Mod değişince ipucu birkaç saniye görünsün.
  const [modeEnteredAt, setModeEnteredAt] = useState(0);
  useEffect(() => {
    if (phase === "running") setModeEnteredAt(Date.now());
  }, [phase, prefs.mode]);

  // Derinlik kalibrasyonu bitince kısa bir ipucu göster.
  const [depthReadyAt, setDepthReadyAt] = useState(0);
  const depthCalibrating = status?.depth?.calibrating;
  useEffect(() => {
    if (depthCalibrating === false) setDepthReadyAt(Date.now());
  }, [depthCalibrating]);

  // İlk tel ipucu zamanlaması
  useEffect(() => {
    if (status && status.stringCount > 0 && firstStringAt === null) setFirstStringAt(Date.now());
  }, [status, firstStringAt]);

  useEffect(() => {
    if (phase !== "running") return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [phase]);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  const setMode = useCallback((mode: Mode) => {
    setPrefs((p) => ({ ...p, mode }));
    setShowSettings(false);
    if (mode === "learn") setShowSongs(true);
    else setShowSongs(false);
  }, []);

  const undo = useCallback(() => engineRef.current?.undo(), []);
  const clearAll = useCallback(() => engineRef.current?.clear(), []);
  const toggleMute = useCallback(() => setPrefs((p) => ({ ...p, muted: !p.muted })), []);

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
      downloadBlob(blob, `sukull-air-harp-${stamp()}.png`);
      flash("Fotoğraf kaydedildi");
    }
  }, [flash]);

  const stopRecording = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state === "recording") rec.stop();
  }, []);

  const startRecording = useCallback(() => {
    const engine = engineRef.current;
    const audio = audioRef.current;
    if (!engine) return;
    const fmt = pickRecorderMime();
    const canvas = engine.getCanvas();
    if (!fmt || typeof canvas.captureStream !== "function") {
      flash("Bu tarayıcı video kaydını desteklemiyor");
      return;
    }
    const tracks = [...canvas.captureStream(30).getVideoTracks()];
    if (audio) tracks.push(...audio.getRecordStream().getAudioTracks());
    const rec = new MediaRecorder(new MediaStream(tracks), {
      mimeType: fmt.mime,
      videoBitsPerSecond: 6_000_000,
    });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      tracks.filter((t) => t.kind === "video").forEach((t) => t.stop());
      setRecording(null);
      if (chunks.length) {
        downloadBlob(new Blob(chunks, { type: fmt.mime.split(";")[0] }), `sukull-air-harp-${stamp()}.${fmt.ext}`);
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

  // Klavye kısayolları
  useEffect(() => {
    if (phase !== "running") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        undo();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const mode = prefsRef.current.mode;
      if (mode === "chord" && /^[1-6]$/.test(e.key)) {
        engineRef.current?.selectChord(Number(e.key) - 1);
        return;
      }
      switch (e.key.toLowerCase()) {
        case "d":
          if (mode === "learn") engineRef.current?.toggleDemo();
          break;
        case "k":
          if (prefsRef.current.depthMode) engineRef.current?.recalibrateDepth();
          break;
        case "r":
          if (mode === "learn") engineRef.current?.restartLesson();
          break;
        case "z":
          undo();
          break;
        case "c":
          clearAll();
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
        case " ":
          e.preventDefault();
          engineRef.current?.strumAll();
          break;
        case "escape":
          setShowSettings(false);
          setShowHelp(false);
          setShowSongs(false);
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, undo, clearAll, toggleMute, toggleFullscreen]);

  // ------------------------------------------------------------ ipucu

  let hint: string | null = null;
  const mode = prefs.mode;
  const lesson = status?.lesson;
  const depth = status?.depth;
  if (phase === "running" && status) {
    if (status.noHands) hint = "Ellerini kameraya göster ✋";
    else if (mode !== "depth" && depth && !depth.calibrating && now - depthReadyAt < 8000)
      hint = "Elini kameraya doğru hafifçe it: halka dolunca parmağın tellerin içindedir";
    else if (mode === "free") {
      if (status.stringCount === 0) hint = "İki elinle çimdik yap → ellerini ayır → bırak";
      else if (firstStringAt && now - firstStringAt < 7000) hint = "Parmağını telin üzerinden hızla geçir";
    } else if (now - modeEnteredAt < 9000) {
      if (mode === "harp") hint = "İşaret parmağını tellerin üzerinden yatay süpür";
      else if (mode === "depth" && depth && !depth.calibrating)
        hint = "Üst tel için elini kameraya yaklaştır, alt tel için uzaklaştır";
      else if (mode === "chord") hint = "Bir elinle soldan akor seç, diğer elinle telleri süpür";
    }
  }

  // ------------------------------------------------------------ görünüm

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-[60] overflow-hidden bg-[#05060f] text-white select-none"
      style={{ touchAction: "none" }}
    >
      <video ref={videoRef} className="hidden" playsInline muted autoPlay />
      <canvas
        ref={canvasRef}
        className={`absolute inset-0 h-full w-full transition-opacity duration-500 ${phase === "running" ? "opacity-100" : "opacity-0"}`}
        aria-label="Air Harp sahnesi"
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
              {mode === "free" && (
                <>
                  <ToolButton label="Geri al (Z)" onClick={undo} disabled={!status?.canUndo}>
                    <Undo2 className="h-5 w-5" />
                  </ToolButton>
                  <ToolButton label="Tümünü sil (C)" onClick={clearAll} disabled={!status?.stringCount}>
                    <Trash2 className="h-5 w-5" />
                  </ToolButton>
                </>
              )}
              {mode !== "learn" && (
                <div className="hidden items-center gap-1.5 sm:flex">
                  <ToolButton label="Tüm telleri çal (Boşluk)" onClick={() => engineRef.current?.strumAll()} disabled={!status?.stringCount}>
                    <Waves className="h-5 w-5" />
                  </ToolButton>
                  <Divider />
                </div>
              )}
              <ToolButton label={prefs.muted ? "Sesi aç (M)" : "Sesi kapat (M)"} onClick={toggleMute} active={prefs.muted}>
                {prefs.muted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
              </ToolButton>
              {/* Dar ekranda kayıt/fotoğraf/yardım/tam ekran ayarlar menüsünde. */}
              <div className="hidden items-center gap-1.5 sm:flex">
                <ToolButton
                  label={recording ? "Kaydı durdur" : "Video kaydet"}
                  onClick={recording ? stopRecording : startRecording}
                  active={!!recording}
                >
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
                <ToolButton label="Nasıl oynanır?" onClick={() => setShowHelp(true)}>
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

          {showSettings && (
            <SettingsPanel
              prefs={prefs}
              setPrefs={setPrefs}
              onClose={() => setShowSettings(false)}
              lowPower={!!status?.lowPower}
              onRecalibrate={() => {
                setShowSettings(false);
                engineRef.current?.recalibrateDepth();
              }}
              actions={[
                { label: "Video kaydet", icon: Circle, onClick: startRecording, hidden: !!recording },
                { label: "Fotoğraf", icon: Camera, onClick: takeSnapshot },
                { label: "Yardım", icon: HelpCircle, onClick: () => setShowHelp(true) },
                ...(canFullscreen ? [{ label: isFullscreen ? "Küçült" : "Tam ekran", icon: isFullscreen ? Minimize : Maximize, onClick: () => void toggleFullscreen() }] : []),
              ]}
            />
          )}

          {depth?.calibrating && (
            <DepthCalibration
              progress={depth.progress}
              noHands={!!status?.noHands || status?.handsVisible === 0}
              cancelLabel={mode === "depth" ? "Arp moduna dön" : "Derinlik ile çalmayı kapat"}
              onCancel={() => (mode === "depth" ? setMode("harp") : setPrefs((p) => ({ ...p, depthMode: false })))}
            />
          )}

          {mode === "learn" && lesson && !lesson.finished && (
            <LessonBar
              depthMode={prefs.depthMode}
              lesson={lesson}
              noHands={!!status?.noHands}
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
                // Aynı şarkı seçilse de baştan başlasın.
                window.setTimeout(() => engineRef.current?.restartLesson(), 0);
              }}
              onClose={() => setShowSongs(false)}
            />
          )}

          {hint && mode !== "learn" && (
            <div
              className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-4"
              style={{ paddingBottom: "max(1.25rem, env(safe-area-inset-bottom))" }}
            >
              <div className="animate-in fade-in slide-in-from-bottom-2 rounded-full bg-black/55 px-5 py-2.5 text-center text-sm font-medium shadow-xl backdrop-blur-md sm:text-base">
                {hint}
              </div>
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

/** Ses açılamazsa motorun yine de çalışması için sessiz yedek. */
function createSilentAudio(): HarpAudio {
  return {
    pluck: () => undefined,
    tick: () => undefined,
    warm: () => undefined,
  } as unknown as HarpAudio;
}

// ============================================================ alt bileşenler

const MODE_STEPS: Record<Mode, { icon: typeof Hand; title: string; text: string }[]> = {
  harp: [
    { icon: Hand, title: "Elini göster", text: "Bir ya da iki elini kameraya göster. Teller ekranda hazır bekliyor." },
    { icon: MoveHorizontal, title: "Süpür", text: "İşaret parmağını tellerin üzerinden yatay geçir. Sol pes, sağ tiz." },
    { icon: Music2, title: "Yanlış nota yok", text: "Tüm teller aynı gamda. Ne çalarsan çal kulağa hoş gelir." },
  ],
  chord: [
    { icon: LayoutGrid, title: "Akor seç", text: "Bir elinin işaret parmağını soldaki akor kutularından birinin üzerine getir." },
    { icon: MoveHorizontal, title: "Süpür", text: "Diğer elinle telleri süpür. Teller seçtiğin akorun notalarına dönüşür." },
    { icon: Music2, title: "Şarkı çal", text: "Do → Sol → Lam → Fa sırası pek çok şarkının akorudur. Dene!" },
  ],
  depth: [
    { icon: Hand, title: "Derinliği ayarla", text: "Başta elini rahat duruşta bir an tut. Bu duruş ortadaki tellerin derinliğidir." },
    { icon: Layers3, title: "Katmanı seç", text: "Üstteki tel kameraya en yakın, alttaki en uzak katmanda. Elini yaklaştırıp uzaklaştırarak katman seç; sağdaki gösterge nerede olduğunu gösterir." },
    { icon: MoveHorizontal, title: "Çal", text: "Doğru katmandayken işaret parmağını telin üzerinden yukarı ya da aşağı geçir. Başka katmandaki teller sessiz kalır." },
  ],
  learn: [
    { icon: ListMusic, title: "Şarkı seç", text: "Listeden bir şarkı seç. İstersen önce “Dinle” ile nasıl çaldığını duy." },
    { icon: Hand, title: "Nişan al", text: "İşaret parmağını parlayan telin yanına getir ve bir an tut. Parmağındaki halka dolunca tel hazırdır." },
    { icon: MoveHorizontal, title: "Hafifçe kaydır", text: "Parmağını tele doğru hafifçe kaydırıp geç: tel çalar. Telden tele giderken yoldaki teller sessiz kalır." },
  ],
  free: [
    { icon: Hand, title: "Tel ger", text: "İki elinle de baş ve işaret parmağını birleştir (çimdik). Ellerini ayır, sonra bırak: tel havada asılı kalır." },
    { icon: Music2, title: "Çal", text: "Parmağını telin üzerinden geçir. Ne kadar hızlı geçersen o kadar güçlü çalar." },
    { icon: MoveHorizontal, title: "Akort et", text: "Telin ucunu çimdikle tutup sürükle. Kısa tel tiz, uzun tel pes çalar. Ekran dışına atıp bırakırsan silinir." },
  ],
};

function StepCards({ mode }: { mode: Mode }) {
  return (
    <div className="grid w-full gap-3 sm:grid-cols-3">
      {MODE_STEPS[mode].map(({ icon: Icon, title, text }, i) => (
        <div key={title} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
          <div className="mb-2 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 to-cyan-400 text-sm font-bold">
              {i + 1}
            </span>
            <Icon className="h-5 w-5 text-cyan-300" />
            <span className="font-semibold">{title}</span>
          </div>
          <p className="text-sm leading-relaxed text-white/70">{text}</p>
        </div>
      ))}
    </div>
  );
}

function ModeCards() {
  return (
    <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
      {MODE_ORDER.map((m) => {
        const { icon: Icon, label, desc } = MODES[m];
        return (
          <div key={m} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left">
            <div className="mb-1.5 flex items-center gap-2">
              <Icon className="h-5 w-5 text-cyan-300" />
              <span className="font-semibold">{label}</span>
            </div>
            <p className="text-sm leading-snug text-white/65">{desc}</p>
          </div>
        );
      })}
    </div>
  );
}

function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div role="tablist" aria-label="Mod" className="flex items-center gap-1 rounded-2xl bg-black/40 p-1 backdrop-blur-md">
      {MODE_ORDER.map((m) => {
        const { icon: Icon, label } = MODES[m];
        const active = m === mode;
        return (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={active}
            title={MODES[m].desc}
            onClick={() => onChange(m)}
            aria-label={label}
            className={`flex h-9 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-white sm:px-3 ${
              active ? "bg-white text-black shadow" : "text-white/80 hover:bg-white/15"
            }`}
          >
            <Icon className="h-4 w-4" />
            <span className={active ? "hidden sm:inline" : "hidden md:inline"}>{label}</span>
          </button>
        );
      })}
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
        <p className="mb-4 mt-1 text-sm text-white/60">Parlayan teli çalarak şarkıyı adım adım öğren.</p>
        <div className="space-y-2">
          {SONGS.map((song) => {
            const active = song.id === current;
            return (
              <button
                key={song.id}
                type="button"
                onClick={() => onPick(song.id)}
                className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                  active ? "border-cyan-300/70 bg-cyan-400/10" : "border-white/10 bg-white/[0.04] hover:bg-white/10"
                }`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500/80 to-cyan-400/80">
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
            );
          })}
        </div>
      </div>
    </div>
  );
}

type Lesson = NonNullable<EngineStatus["lesson"]>;

function LessonBar({
  depthMode,
  lesson,
  noHands,
  onDemo,
  onRestart,
  onPick,
}: {
  depthMode: boolean;
  lesson: Lesson;
  noHands: boolean;
  onDemo: () => void;
  onRestart: () => void;
  onPick: () => void;
}) {
  const pct = lesson.total ? Math.round((lesson.index / lesson.total) * 100) : 0;
  const message = lesson.demo
    ? "Dinle ve izle: parlayan teller sırayla çalıyor"
    : noHands
      ? "Ellerini kameraya göster ✋"
      : lesson.index === 0
        ? depthMode
          ? "Elin gerideyken parlayan tele git, sonra eli öne itip teli geç"
          : "Parmağını parlayan telin yanında bir an tut, sonra tele doğru hafifçe kaydır"
        : null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3 sm:p-4"
      style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
    >
      {message && (
        <div className="rounded-full bg-black/55 px-5 py-2 text-center text-sm font-medium shadow-xl backdrop-blur-md sm:text-base">{message}</div>
      )}
      <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2 rounded-2xl bg-black/50 p-2 shadow-xl backdrop-blur-md">
        <button
          type="button"
          onClick={onPick}
          title="Şarkı seç"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/10"
        >
          <ListMusic className="h-5 w-5 shrink-0 text-cyan-300" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{lesson.title}</span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-white/15">
              <span className="block h-full rounded-full bg-gradient-to-r from-fuchsia-400 to-cyan-300 transition-[width] duration-300" style={{ width: `${pct}%` }} />
            </span>
          </span>
          <span className="shrink-0 text-xs tabular-nums text-white/60">
            {lesson.index}/{lesson.total}
          </span>
        </button>
        <ToolButton label={lesson.demo ? "Dinlemeyi durdur (D)" : "Dinle (D)"} onClick={onDemo} active={lesson.demo}>
          {lesson.demo ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </ToolButton>
        <ToolButton label="Baştan (R)" onClick={onRestart} disabled={lesson.demo || lesson.index === 0}>
          <RotateCcw className="h-5 w-5" />
        </ToolButton>
      </div>
    </div>
  );
}

function DepthCalibration({
  progress,
  noHands,
  cancelLabel,
  onCancel,
}: {
  progress: number;
  noHands: boolean;
  cancelLabel: string;
  onCancel: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center px-4">
      <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-cyan-300/30 bg-black/65 p-4 text-center shadow-2xl backdrop-blur-md">
        <p className="font-semibold">Derinlik ayarı</p>
        <p className="mt-1 text-sm text-white/70">
          {noHands ? "Elini kameraya göster." : "Elini rahat duruşta, kıpırdatmadan bir an tut."}
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-400 transition-[width] duration-200" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
        <button type="button" onClick={onCancel} className="mt-3 text-xs text-white/50 underline-offset-2 hover:underline">
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}

function LessonResult({ lesson, onAgain, onPick, onDemo }: { lesson: Lesson; onAgain: () => void; onPick: () => void; onDemo: () => void }) {
  const stars = lesson.mistakes <= Math.max(1, Math.round(lesson.total * 0.05)) ? 3 : lesson.mistakes <= Math.round(lesson.total * 0.25) ? 2 : 1;
  const secs = Math.round(lesson.elapsedMs / 1000);
  const title = stars === 3 ? "Harika!" : stars === 2 ? "Çok iyi!" : "Tamamlandı!";
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-7 text-center shadow-2xl">
        <div className="mb-3 flex justify-center gap-2">
          {[1, 2, 3].map((k) => (
            <Star key={k} className={`h-10 w-10 ${k <= stars ? "fill-amber-300 text-amber-300" : "text-white/20"}`} />
          ))}
        </div>
        <h2 className="text-2xl font-bold">{title}</h2>
        <p className="mt-1 text-white/70">{lesson.title}</p>
        <div className="mt-5 grid grid-cols-3 gap-2 text-sm">
          <Stat label="Nota" value={String(lesson.total)} />
          <Stat label="Hata" value={String(lesson.mistakes)} />
          <Stat label="Süre" value={formatTime(secs)} />
        </div>
        <div className="mt-6 flex flex-col gap-2">
          <button type="button" onClick={onAgain} className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-6 py-3 font-semibold text-black transition hover:bg-white/90">
            <RotateCcw className="h-4 w-4" /> Tekrar çal
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={onPick} className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-white/10 px-4 py-2.5 font-semibold transition hover:bg-white/20">
              <ListMusic className="h-4 w-4" /> Başka şarkı
            </button>
            <button type="button" onClick={onDemo} className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-white/10 px-4 py-2.5 font-semibold transition hover:bg-white/20">
              <Play className="h-4 w-4" /> Dinle
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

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
      <DecorStrings />
      <div className="relative mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center gap-7 px-5 py-16 text-center">
        <Link
          href={backHref}
          className="absolute left-4 top-4 flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm text-white/80 transition hover:bg-white/20"
        >
          <ArrowLeft className="h-4 w-4" /> {backLabel}
        </Link>

        <div>
          <p className="mb-2 text-sm font-semibold uppercase tracking-[0.25em] text-cyan-300/80">Sukull Lab</p>
          <h1 className="bg-gradient-to-r from-amber-200 via-fuchsia-300 to-cyan-300 bg-clip-text text-5xl font-extrabold tracking-tight text-transparent sm:text-6xl">
            Air Harp
          </h1>
          <p className="mt-3 text-lg text-white/75">Kameranın önünde, havadaki ışık tellerini parmaklarınla çal.</p>
        </div>

        <ModeCards />

        {permissionDenied && (
          <div className="w-full rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
            Kamera izni daha önce reddedilmiş. Başlamak için tarayıcı ayarlarından bu site için kamerayı açman gerekiyor.
          </div>
        )}

        <button
          type="button"
          onClick={onStart}
          className="group relative inline-flex items-center gap-3 rounded-full bg-gradient-to-r from-fuchsia-500 via-violet-500 to-cyan-500 px-8 py-4 text-lg font-bold shadow-[0_0_40px_rgba(168,85,247,0.45)] transition hover:scale-[1.03] hover:shadow-[0_0_60px_rgba(34,211,238,0.5)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white active:scale-[0.98]"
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
            Sesi aç. Aydınlık bir ortamda, iki elin de kadrajdayken en iyi sonucu verir.
          </p>
          {modelProgress > 0 && modelProgress < 1 && (
            <p className="text-xs text-white/40">Hazırlanıyor… %{Math.round(modelProgress * 100)}</p>
          )}
        </div>
      </div>
    </div>
  );
}

function HelpDialog({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nasıl oynanır"
        className="relative max-h-full w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-[#0b0d1d]/95 p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <button type="button" onClick={onClose} aria-label="Kapat" className="absolute right-4 top-4 rounded-full p-1.5 hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
        <h2 className="mb-4 text-xl font-bold">Nasıl oynanır? · {MODES[mode].label} modu</h2>
        <StepCards mode={mode} />
        <div className="mt-5 grid gap-x-6 gap-y-1.5 text-sm text-white/65 sm:grid-cols-2">
          {mode !== "learn" && <Shortcut k="Boşluk" v="Tüm telleri tara" />}
          {mode === "chord" && <Shortcut k="1–6" v="Akor seç" />}
          {mode === "learn" && <Shortcut k="D" v="Dinle / durdur" />}
          {mode === "learn" && <Shortcut k="R" v="Baştan başla" />}
          {mode === "free" && <Shortcut k="Z" v="Geri al" />}
          {mode === "free" && <Shortcut k="C" v="Tümünü sil" />}
          <Shortcut k="K" v="Derinlik ayarını yenile" />
          <Shortcut k="M" v="Ses aç / kapat" />
          <Shortcut k="H" v="El iskeletini göster / gizle" />
          <Shortcut k="N" v="Nota adlarını göster / gizle" />
          <Shortcut k="F" v="Tam ekran" />
        </div>
        <p className="mt-5 text-sm text-white/50">
          İpucu: Takip zorlanıyorsa ışığı arttır, ellerini kameradan 50–80 cm uzakta tut ve arka planın sade olmasına dikkat et.
        </p>
      </div>
    </div>
  );
}

function SettingsPanel({
  prefs,
  setPrefs,
  onClose,
  lowPower,
  actions,
  onRecalibrate,
}: {
  prefs: Prefs;
  setPrefs: React.Dispatch<React.SetStateAction<Prefs>>;
  onClose: () => void;
  lowPower: boolean;
  actions: { label: string; icon: typeof Camera; onClick: () => void; hidden?: boolean }[];
  onRecalibrate: () => void;
}) {
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  const [advanced, setAdvanced] = useState(false);
  const mode = prefs.mode;
  const scaleKey: "harpScale" | "scale" | null = mode === "harp" || mode === "depth" ? "harpScale" : mode === "free" ? "scale" : null;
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

      <Field label="Ses">
        <Segmented
          options={(Object.keys(TIMBRES) as Timbre[]).map((t) => ({ value: t, label: TIMBRES[t].label }))}
          value={prefs.timbre}
          onChange={(v) => set("timbre", v)}
        />
      </Field>

      {scaleKey && (
        <Field label="Gam">
          <div className="flex gap-1.5">
            <select
              value={prefs[scaleKey]}
              onChange={(e) => set(scaleKey, e.target.value as ScaleId)}
              className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/10 px-2 py-1.5 text-sm"
            >
              {(Object.keys(SCALES) as ScaleId[]).map((sc) => (
                <option key={sc} value={sc} className="bg-[#0b0d1d]">
                  {SCALES[sc].label}
                </option>
              ))}
            </select>
            <RootSelect value={prefs.root} onChange={(v) => set("root", v)} />
          </div>
        </Field>
      )}

      {mode === "chord" && (
        <>
          <Field label="Ton">
            <div className="flex gap-1.5">
              <div className="flex-1">
                <Segmented
                  options={[
                    { value: "major", label: "Majör" },
                    { value: "minor", label: "Minör" },
                  ]}
                  value={prefs.chordKey}
                  onChange={(v) => set("chordKey", v)}
                />
              </div>
              <RootSelect value={prefs.root} onChange={(v) => set("root", v)} />
            </div>
          </Field>
          <Toggle label="Arka plan sesi (akor)" checked={prefs.chordPad} onChange={(v) => set("chordPad", v)} />
        </>
      )}

      <Field label={`Ses düzeyi · %${Math.round(prefs.volume * 100)}`}>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={prefs.volume}
          onChange={(e) => set("volume", Number(e.target.value))}
          className="w-full accent-cyan-400"
        />
      </Field>

      <div className="mb-3 rounded-xl border border-white/10 bg-white/[0.03] p-2">
        {mode === "depth" ? (
          <p className="px-1 text-sm font-medium">Derinlik</p>
        ) : (
          <>
            <Toggle label="Derinlik ile çal (deneysel)" checked={prefs.depthMode} onChange={(v) => set("depthMode", v)} />
            <p className="px-1 text-xs leading-snug text-white/50">
              El gerideyken teller çalmaz; eli kameraya doğru itince çalar. Telden tele çakışmadan gidebilirsin.
            </p>
          </>
        )}
        {(prefs.depthMode || mode === "depth") && (
          <div className="mt-2 px-1">
            <div className="mb-1 flex justify-between text-xs text-white/50">
              <span>{mode === "depth" ? "Katmanlar yakın" : "Az itmek yeter"}</span>
              <span>{mode === "depth" ? "Katmanlar aralıklı" : "Çok itmek gerekir"}</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={prefs.depthSensitivity}
              onChange={(e) => set("depthSensitivity", Number(e.target.value))}
              aria-label="Ne kadar öne itmek gerektiği"
              className="w-full accent-cyan-400"
            />
            <button type="button" onClick={onRecalibrate} className="mt-1.5 w-full rounded-lg bg-white/10 px-2 py-1.5 text-sm transition hover:bg-white/20">
              Yeniden ayarla (K)
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={() => setAdvanced((v) => !v)}
        aria-expanded={advanced}
        className="mt-1 flex w-full items-center justify-between rounded-lg px-1 py-1.5 text-xs font-medium uppercase tracking-wide text-white/50 hover:bg-white/5"
      >
        Görünüm
        <span className={`transition ${advanced ? "rotate-180" : ""}`}>▾</span>
      </button>
      {advanced && (
        <div className="space-y-1">
          <Toggle label="El iskeleti" checked={prefs.showSkeleton} onChange={(v) => set("showSkeleton", v)} />
          <Toggle label="Nota adları" checked={prefs.showNotes} onChange={(v) => set("showNotes", v)} />
          <Toggle label="Sahneyi karart (ışıklar parlasın)" checked={prefs.dimVideo} onChange={(v) => set("dimVideo", v)} />
        </div>
      )}

      {lowPower && (
        <p className="mt-3 text-xs text-amber-200/80">Cihaz yavaş olduğu için görüntü kalitesi otomatik düşürüldü.</p>
      )}
    </div>
  );
}

function RootSelect({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      aria-label="Ton"
      className="w-20 rounded-lg border border-white/10 bg-white/10 px-2 py-1.5 text-sm"
    >
      {ROOT_NAMES.map((n, i) => (
        <option key={n} value={i} className="bg-[#0b0d1d]">
          {n}
        </option>
      ))}
    </select>
  );
}

/** Giriş ekranı arka planı: yavaşça titreşen ışık telleri. */
function DecorStrings() {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full opacity-80" preserveAspectRatio="none" viewBox="0 0 100 100" aria-hidden>
      <defs>
        <linearGradient id="ah-g1" x1="0" x2="1">
          <stop offset="0" stopColor="#fbbf24" stopOpacity="0" />
          <stop offset="0.5" stopColor="#f0abfc" />
          <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
        </linearGradient>
        <filter id="ah-blur">
          <feGaussianBlur stdDeviation="0.6" />
        </filter>
      </defs>
      {[18, 34, 66, 82].map((y, i) => (
        <g key={y} filter="url(#ah-blur)">
          <path stroke="url(#ah-g1)" strokeWidth="0.5" fill="none" d={`M -5 ${y} Q 50 ${y + (i % 2 ? 3 : -3)} 105 ${y - 6 + i * 3}`}>
            <animate
              attributeName="d"
              dur={`${2.4 + i * 0.7}s`}
              repeatCount="indefinite"
              values={`M -5 ${y} Q 50 ${y + 3} 105 ${y - 6 + i * 3};M -5 ${y} Q 50 ${y - 3} 105 ${y - 6 + i * 3};M -5 ${y} Q 50 ${y + 3} 105 ${y - 6 + i * 3}`}
            />
          </path>
        </g>
      ))}
    </svg>
  );
}

/**
 * Air Drums motoru: kamera + el takibi + sanal baget + vuruş + ses + çizim.
 *
 * Akış:
 *  1. Kalibrasyon: kullanıcı bagetleri (ya da boş elle) rahat çalma
 *     duruşunda bir an tutar. Bagetlerin dinlenme hizası ve eller arası
 *     ölçülür; set bu ölçüye göre kurulur (trampet bagetlerin hemen altında).
 *  2. Çalma: baget ucu bir parçanın üstünde hızla aşağı inince o parça çalar
 *     (stick.ts). Boşluk tuşu bas davul; 1–7 tuşları diğer parçalar.
 *  3. Eğitim: ritim dersi (lesson.ts). Saat ses saatidir; metronom ve
 *     otomatik notalar ses saatine göre önceden zamanlanır.
 */

import { HAND_CONNECTIONS, HandSet, type HandFilterParams, type Point, type TrackedHand, type ViewMapping } from "@/components/air-harp/engine/hands";
import { Sparks } from "@/components/air-harp/engine/particles";
import { computeLayout, drawVideo, type Layout } from "@/components/air-harp/engine/renderer";
import type { HandTracker } from "@/components/air-harp/engine/tracker";
import type { DrumAudio } from "./drum-audio";
import { buildKit, KIT_PIECES, LANE_ORDER, padAt, padById, PIECES, type KitAnchor, type KitSize, type Pad, type PieceId } from "./kit";
import { DrumLesson, type Judgement, type LearnStyle, type LessonStatus } from "./lesson";
import { barSeconds, getPattern, PATTERNS, patternPieces, type Pattern } from "./patterns";
import { DEFAULT_TILT, STICK_LENGTHS, stickPose, StickTracker, StrikeDetector, type InputMode, type StickLength, type StickPose } from "./stick";

export type DrumMode = "free" | "learn";

export interface DrumSettings {
  mode: DrumMode;
  input: InputMode;
  stickLength: StickLength;
  /** 0..1 — yüksek: hafif vuruş da sayılır */
  sensitivity: number;
  kitSize: KitSize;
  showLabels: boolean;
  showSkeleton: boolean;
  dimVideo: boolean;
  patternId: string;
  learnStyle: LearnStyle;
  speed: number;
  autoKick: boolean;
  metronome: boolean;
  /** Kamera gecikmesi telafisi (ms) */
  latencyMs: number;
}

export interface DrumStatus {
  handsVisible: number;
  noHands: boolean;
  calibrating: boolean;
  calibProgress: number;
  fps: number;
  lowPower: boolean;
  /** Eller kadrajın kenarında: bagetler kadraj dışına taşıyor. */
  edge: boolean;
  /** Kameradan gelen kare/saniye (loş ortamda düşer); 0 = henüz ölçülmedi */
  cameraFps: number;
  /** Ses çıkışının gecikmesi (ms) */
  audioLatencyMs: number;
  lesson?: LessonStatus;
}

const CALIB_SAMPLES = 30;
const CALIB_MIN_MS = 1300;
/** Kalibrasyonda el bu hızdan (normalize/s) yavaş olmalı. */
const CALIB_STILL = 0.35;
/** Ses olaylarını bu kadar (s) önceden zamanla. */
const LOOKAHEAD = 0.12;
const TRAIL_MS = 110;
/** Vuruştan sonra ucun deride kalabileceği en uzun süre (ms). */
const CONTACT_MS = 260;
/**
 * Bateri için el filtresi: arp/piyanodan çevik. Hızlanmanın ilk karesinde
 * filtre geride kalmasın (dCutoff); dururken titreme yine bastırılır.
 * Ölçüm (30 kare/sn, 100 ms'lik vuruş): varsayılan ayar ~1 kare (33 ms)
 * geriden gelir, bu ayar gecikmesiz.
 */
const DRUM_FILTER: HandFilterParams = { minCutoff: 1.4, beta: 14, dCutoff: 4 };
/** Vuruşta bagetin geri sekme süresi (ms). */
const REBOUND_MS = 170;
/** Sert vuruşta görüntü sarsıntısı süresi (ms). */
const SHAKE_MS = 110;

interface Contact {
  x: number;
  y: number;
  at: number;
  pad: PieceId;
  v: number;
}

interface PadFx {
  at: number;
  v: number;
  /** Değme noktası (yoksa parçanın ortası) */
  x?: number;
  y?: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  hue: number;
  at: number;
}

export class DrumEngine {
  private readonly ctx: CanvasRenderingContext2D;
  private layout: Layout;
  private dpr = 1;
  private readonly hands = new HandSet(DRUM_FILTER);
  /** requestVideoFrameCallback: kare gelir gelmez takip (rAF beklemeden). */
  private vfc = 0;
  private camFrames: number[] = [];
  private shake = { at: -1e9, v: 0 };
  private readonly sparks = new Sparks();
  private readonly detector = new StrikeDetector();
  private readonly sticks = new StickTracker();
  /** Son algılanan baget duruşu (el kimliğine göre); çizim aynısını kullanır. */
  private poses = new Map<number, StickPose>();
  /** Vuruşta ucun deriye değdiği yer: baget derinin içine girmez, orada durur. */
  private contacts = new Map<number, Contact>();
  private pads: Pad[] = [];
  private anchor: KitAnchor | null = null;

  private calibrating = true;
  private calibStartedAt = 0;
  private calibTips: number[] = [];
  private calibPalms: number[] = [];
  private calibGrips: Point[][] = [];
  private calibWrist = new Map<number, { x: number; y: number; t: number }>();

  private fx = new Map<PieceId, PadFx>();
  private popups: Popup[] = [];
  private trails = new Map<number, { x: number; y: number; t: number }[]>();
  private tipFlash = new Map<number, number>();
  /** Zamanlanmış görsel vuruşlar (demo / otomatik bas davul) */
  private scheduledFx: { at: number; piece: PieceId; v: number }[] = [];

  private lesson: DrumLesson | null = null;
  private pattern: Pattern = PATTERNS[0];
  private lastAudio = 0;

  private raf = 0;
  private running = false;
  private lastVideoTime = -1;
  private lastFrameAt = 0;
  private lastHandSeenAt = 0;
  private fpsAvg = 60;
  private slowSince = 0;
  private lowPower = false;
  private lastStatusAt = 0;
  private statusKey = "";

  settings: DrumSettings = {
    mode: "free",
    input: "stick",
    stickLength: "medium",
    sensitivity: 0.5,
    kitSize: "full",
    showLabels: true,
    showSkeleton: false,
    dimVideo: true,
    patternId: PATTERNS[0].id,
    learnStyle: "wait",
    speed: 1,
    autoKick: true,
    metronome: true,
    latencyMs: 60,
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
    private readonly tracker: HandTracker,
    private readonly audio: DrumAudio,
    private readonly onStatus: (s: DrumStatus) => void,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("Canvas 2D desteklenmiyor");
    this.ctx = ctx;
    this.layout = computeLayout(1, 1, video.videoWidth, video.videoHeight);
    this.resize();
  }

  // ---------------------------------------------------------------- yaşam döngüsü

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameAt = performance.now();
    this.lastHandSeenAt = this.lastFrameAt;
    this.lastAudio = this.audio.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    // Kamera karesi gelir gelmez işlenir: rAF'ı beklemek ortalama 8 ms (en çok
    // bir ekran karesi) gecikme ekler. Destek yoksa rAF içinde işlenir.
    const v = this.video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
    };
    if (typeof v.requestVideoFrameCallback === "function") {
      const onFrame = () => {
        if (!this.running) return;
        this.detect(performance.now());
        this.vfc = v.requestVideoFrameCallback!(onFrame);
      };
      this.vfc = v.requestVideoFrameCallback(onFrame);
    }
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    const v = this.video as HTMLVideoElement & { cancelVideoFrameCallback?: (h: number) => void };
    if (this.vfc && typeof v.cancelVideoFrameCallback === "function") v.cancelVideoFrameCallback(this.vfc);
    this.vfc = 0;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, this.lowPower ? 1 : 2);
    if (this.anchor && this.layout.width > 1 && this.layout.height > 1) {
      const sx = w / this.layout.width;
      const sy = h / this.layout.height;
      this.anchor = { cx: this.anchor.cx * sx, restY: this.anchor.restY * sy, span: this.anchor.span * sx, palm: this.anchor.palm * sy };
    }
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.layout = computeLayout(w, h, this.video.videoWidth, this.video.videoHeight);
    this.hands.remap(this.view());
    this.trails.clear();
    this.detector.reset();
    this.rebuildKit();
  }

  updateSettings(patch: Partial<DrumSettings>): void {
    const prev = this.settings;
    this.settings = { ...prev, ...patch };
    const s = this.settings;
    this.detector.sensitivity = s.sensitivity;
    if (
      s.mode !== prev.mode ||
      s.patternId !== prev.patternId ||
      s.learnStyle !== prev.learnStyle ||
      s.speed !== prev.speed ||
      s.autoKick !== prev.autoKick ||
      !this.lesson !== (s.mode !== "learn")
    ) {
      this.resetLesson(false);
    }
    if (this.lesson) {
      this.lesson.latency = s.latencyMs / 1000;
      this.lesson.metronome = s.metronome;
    }
    if (s.input !== prev.input || s.stickLength !== prev.stickLength) {
      this.detector.reset();
      this.trails.clear();
    }
    this.rebuildKit();
    this.pushStatus(true);
  }

  recalibrate(): void {
    this.calibrating = true;
    this.calibStartedAt = 0;
    this.calibTips = [];
    this.calibPalms = [];
    this.calibGrips = [];
    this.calibWrist.clear();
    this.detector.reset();
    this.sticks.reset();
    this.contacts.clear();
    this.pushStatus(true);
  }

  skipCalibration(): void {
    this.calibrating = false;
    this.rebuildKit();
    this.resetLesson(false);
    this.pushStatus(true);
  }

  restartLesson(): void {
    this.resetLesson(false);
    this.pushStatus(true);
  }

  toggleDemo(): void {
    if (this.settings.mode !== "learn") return;
    this.resetLesson(!this.lesson?.demo);
    this.pushStatus(true);
  }

  /** Klavyeden / ekrandan vuruş. */
  hit(piece: PieceId, velocity = 0.8): void {
    if (!this.pads.some((p) => p.id === piece) && piece !== "kick") return;
    this.strike(piece, velocity, performance.now());
  }

  snapshot(): Promise<Blob | null> {
    return new Promise((resolve) => this.canvas.toBlob((b) => resolve(b), "image/png"));
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  dispose(): void {
    this.stop();
    this.hands.clear();
  }

  // ---------------------------------------------------------------- yardımcılar

  private resetLesson(demo: boolean): void {
    this.lesson = null;
    this.scheduledFx = [];
    const s = this.settings;
    this.pattern = getPattern(s.patternId) ?? PATTERNS[0];
    if (s.mode === "learn") {
      this.lesson = new DrumLesson(this.pattern, s.learnStyle, { speed: s.speed, autoKick: s.autoKick, demo });
      this.lesson.latency = s.latencyMs / 1000;
      this.lesson.metronome = s.metronome;
    }
    this.lastAudio = this.audio.now();
    this.rebuildKit();
  }

  /** Eğitimde ritmin parçaları sette yoksa tam set kullanılır. */
  private kitSize(): KitSize {
    if (this.settings.mode === "learn") {
      const have = new Set(KIT_PIECES[this.settings.kitSize]);
      if (patternPieces(this.pattern).some((p) => !have.has(p))) return "full";
    }
    return this.settings.kitSize;
  }

  private rebuildKit(): void {
    const L = this.layout;
    const topInset = this.settings.mode === "learn" ? Math.min(L.height * 0.3, 190) : 64;
    this.pads = buildKit(L.width, L.height, this.anchor, { size: this.kitSize(), topInset });
  }

  private view(): ViewMapping {
    const L = this.layout;
    return {
      videoW: L.videoW,
      videoH: L.videoH,
      map: (nx, ny) => ({
        x: L.width - (nx * L.videoW * L.scale + L.offX),
        y: ny * L.videoH * L.scale + L.offY,
      }),
    };
  }

  private stickOptions() {
    return {
      mode: this.settings.input,
      length: STICK_LENGTHS[this.settings.stickLength],
      tilt: DEFAULT_TILT,
      centerX: this.layout.width / 2,
    };
  }

  /** Tek karelik duruş (kalibrasyon için). */
  private pose(h: TrackedHand): StickPose {
    return this.poses.get(h.id) ?? stickPose(h.pts, this.stickOptions());
  }

  // ---------------------------------------------------------------- ana döngü

  private frame(now: number): void {
    const dt = Math.min(0.05, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    this.trackPerformance(dt, now);

    if (!this.vfc) this.detect(now);

    this.tickLesson(now);
    this.sparks.update(dt);
    this.render(now);
    this.pushStatus(false, now);
  }

  /** Yeni kamera karesi varsa elleri bulur ve vuruşları işler. */
  private detect(now: number): void {
    const video = this.video;
    if (video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      this.camFrames.push(now);
      while (this.camFrames.length && now - this.camFrames[0] > 1000) this.camFrames.shift();
      if (this.layout.videoW !== video.videoWidth || this.layout.videoH !== video.videoHeight) this.resize();
      try {
        const res = this.tracker.detect(video, now);
        const lost = this.hands.update(res.landmarks ?? [], now, this.view());
        for (const h of lost) {
          this.detector.forget(h.id);
          this.sticks.forget(h.id);
          this.poses.delete(h.id);
          this.contacts.delete(h.id);
          this.trails.delete(h.id);
        }
        this.interact(now);
      } catch {
        /* tek karelik takip hatası döngüyü durdurmasın */
      }
    }
  }

  private tickLesson(now: number): void {
    const aNow = this.audio.now();
    const adt = Math.max(0, Math.min(0.25, aNow - this.lastAudio));
    this.lastAudio = aNow;
    const lesson = this.lesson;
    if (!lesson || this.calibrating) return;
    const wasFinished = lesson.finished;
    lesson.advance(adt);
    for (const e of lesson.due(LOOKAHEAD)) {
      const delay = Math.max(0, e.t - lesson.time);
      if (e.kind === "click") {
        this.audio.play(e.accent ? "clickAccent" : "click", 0.9, { when: aNow + delay });
      } else if (e.piece) {
        const v = e.accent ? 0.95 : 0.72;
        this.audio.play(e.piece, v, { when: aNow + delay });
        this.scheduledFx.push({ at: now + delay * 1000, piece: e.piece, v });
      }
    }
    this.scheduledFx = this.scheduledFx.filter((f) => {
      if (now < f.at) return true;
      this.padFx(f.piece, f.v, now);
      return false;
    });
    if (lesson.finished !== wasFinished) this.pushStatus(true);
  }

  private trackPerformance(dt: number, now: number): void {
    if (dt <= 0) return;
    this.fpsAvg = this.fpsAvg * 0.95 + (1 / dt) * 0.05;
    if (!this.lowPower && this.fpsAvg < 34) {
      if (!this.slowSince) this.slowSince = now;
      else if (now - this.slowSince > 3000) {
        this.lowPower = true;
        this.sparks.density = 0.45;
        this.resize();
      }
    } else if (this.fpsAvg >= 34) {
      this.slowSince = 0;
    }
  }

  private interact(now: number): void {
    const visible = this.hands.hands.filter((h) => h.visible);
    if (visible.length) this.lastHandSeenAt = now;
    if (this.calibrating) {
      for (const h of visible) this.poses.set(h.id, this.sticks.update(h.id, h.pts, this.stickOptions(), now));
      this.calibrate(visible, now);
      return;
    }
    // Bas davul ayakla (Boşluk) çalınır: bagetle değil. Eller dinlenmeye
    // inerken yanlışlıkla bas davul çalmasın.
    const hittable = this.pads.filter((p) => p.kind !== "kick");
    const lookup = (p: Point) => padAt(hittable, p)?.id ?? null;
    for (const h of visible) {
      const pose = this.sticks.update(h.id, h.pts, this.stickOptions(), now);
      this.poses.set(h.id, pose);
      const trail = this.trails.get(h.id) ?? [];
      trail.push({ x: pose.tip.x, y: pose.tip.y, t: now });
      while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
      this.trails.set(h.id, trail);
      const scale = this.settings.input === "stick" ? (this.sticks.scaleOf(h.id) ?? h.palmPx) : h.palmPx;
      const ev = this.detector.update(h.id, pose.tip, scale, now, lookup);
      if (ev) {
        this.tipFlash.set(h.id, now);
        const pad = padById(this.pads, ev.pad as PieceId);
        if (pad) {
          // Değme noktası derinin üstünde: elipsin içinde, ön kenarı geçmez.
          const y = Math.max(pad.cy - pad.ry * 0.55, Math.min(pad.cy + pad.ry * 0.45, ev.y));
          const x = Math.max(pad.cx - pad.rx * 0.85, Math.min(pad.cx + pad.rx * 0.85, ev.x));
          this.contacts.set(h.id, { x, y, at: now, pad: pad.id, v: ev.velocity });
          // Bagetin değdiği an: kuru tahta tıkı, parçanın yerinden.
          const pan = Math.max(-1, Math.min(1, (x / Math.max(1, this.layout.width)) * 2 - 1)) * 0.8;
          this.audio.play("stick", 0.35 + 0.65 * ev.velocity, { pan });
          this.strike(ev.pad as PieceId, ev.velocity, now, { x, y });
        } else this.strike(ev.pad as PieceId, ev.velocity, now);
        if (ev.velocity > 0.55) this.shake = { at: now, v: ev.velocity };
        navigator.vibrate?.(Math.round(8 + 14 * ev.velocity));
      }
    }
  }

  private calibrate(visible: TrackedHand[], now: number): void {
    let still = visible.length > 0;
    for (const h of visible) {
      const w = h.norm[0];
      const prev = this.calibWrist.get(h.id);
      this.calibWrist.set(h.id, { x: w.x, y: w.y, t: now });
      if (!prev) {
        still = false;
        continue;
      }
      const sp = Math.hypot(w.x - prev.x, w.y - prev.y) / Math.max(0.001, (now - prev.t) / 1000);
      if (sp > CALIB_STILL) still = false;
    }
    if (!still) {
      // Hareket edince baştan: tutarlı bir duruş ölçülsün.
      if (this.calibTips.length > CALIB_SAMPLES / 2) this.calibTips.splice(0, 4);
      return;
    }
    if (!this.calibTips.length) this.calibStartedAt = now;
    const poses = visible.map((h) => this.pose(h));
    for (const p of poses) this.calibTips.push(p.tip.y);
    for (const h of visible) this.calibPalms.push(h.palmPx);
    this.calibGrips.push(poses.map((p) => p.grip));
    if (this.calibTips.length >= CALIB_SAMPLES && now - this.calibStartedAt >= CALIB_MIN_MS) this.finishCalibration();
  }

  private finishCalibration(): void {
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const twoHand = this.calibGrips.filter((g) => g.length >= 2);
    let cx = this.layout.width / 2;
    let span = 0;
    if (twoHand.length >= this.calibGrips.length / 2) {
      const xs = twoHand.map((g) => [...g].sort((a, b) => a.x - b.x));
      cx = med(xs.map((g) => (g[0].x + g[g.length - 1].x) / 2));
      span = med(xs.map((g) => g[g.length - 1].x - g[0].x));
    }
    this.anchor = { cx, restY: med(this.calibTips), span, palm: med(this.calibPalms) };
    this.calibrating = false;
    this.detector.reset();
    this.rebuildKit();
    this.resetLesson(false);
    this.pushStatus(true);
  }

  private padFx(piece: PieceId, v: number, now: number, at?: Point): void {
    this.fx.set(piece, { at: now, v, x: at?.x, y: at?.y });
    const pad = padById(this.pads, piece);
    if (!pad) return;
    const hue = pad.hue;
    if (pad.kind === "cymbal") {
      this.sparks.emitAlong(pad.cx - pad.rx * 0.8, pad.cy, pad.cx + pad.rx * 0.8, pad.cy, 8 + Math.round(v * 16), hue, 120 + v * 200);
    } else {
      this.sparks.emit(pad.cx, pad.cy - (pad.kind === "kick" ? 0 : pad.ry * 0.3), 8 + Math.round(v * 18), {
        hue,
        speed: 140 + v * 240,
        dirX: 0,
        dirY: -1,
        spread: 1.6,
      });
    }
  }

  private strike(piece: PieceId, velocity: number, now: number, at?: Point): void {
    this.audio.play(piece, velocity);
    this.padFx(piece, velocity, now, at);
    if (this.lesson && !this.calibrating) {
      const j = this.lesson.press(piece);
      if (j) this.judge(j, piece, now);
      this.pushStatus(true);
    }
  }

  private judge(j: Judgement, piece: PieceId, now: number): void {
    const pad = padById(this.pads, piece);
    if (!pad) return;
    const text = { perfect: "Mükemmel!", good: this.lesson?.style === "wait" ? "" : "İyi", miss: "Kaçtı", wrong: this.lesson?.style === "flow" ? "Erken/Geç" : "Bu değil" }[j];
    if (!text) return;
    const hue = j === "perfect" ? 140 : j === "good" ? 50 : 0;
    this.popups.push({ x: pad.cx, y: pad.cy - pad.ry - 26, text, hue, at: now });
    if (this.popups.length > 8) this.popups.shift();
  }

  private pushStatus(force: boolean, now = performance.now()): void {
    if (!force && now - this.lastStatusAt < 200) return;
    const visible = this.hands.hands.filter((h) => h.visible);
    const edge = visible.some((h) => {
      const p = this.pose(h).tip;
      return p.y < 4 || p.x < 4 || p.x > this.layout.width - 4;
    });
    const s: DrumStatus = {
      handsVisible: visible.length,
      noHands: now - this.lastHandSeenAt > 1500,
      calibrating: this.calibrating,
      calibProgress: this.calibrating
        ? Math.min(1, Math.min(this.calibTips.length / CALIB_SAMPLES, this.calibStartedAt ? (now - this.calibStartedAt) / CALIB_MIN_MS : 0))
        : 1,
      fps: Math.round(this.fpsAvg),
      lowPower: this.lowPower,
      edge,
      cameraFps: this.camFrames.length >= 5 ? this.camFrames.length : 0,
      audioLatencyMs: this.audio.outputLatencyMs?.() ?? 0,
      lesson: this.lesson?.status(this.pattern.title, this.pattern.id, Math.round(this.pattern.bpm * this.settings.speed)),
    };
    const key = JSON.stringify({ ...s, fps: 0 });
    if (!force && key === this.statusKey && now - this.lastStatusAt < 1000) return;
    this.statusKey = key;
    this.lastStatusAt = now;
    this.onStatus(s);
  }

  // ---------------------------------------------------------------- çizim

  private render(now: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Sert vuruşta çok kısa, küçük bir sarsıntı: darbe "oturur".
    const sAge = now - this.shake.at;
    if (sAge < SHAKE_MS) {
      const k = (1 - sAge / SHAKE_MS) ** 2 * (this.shake.v - 0.45) * 7;
      ctx.translate(Math.sin(sAge * 0.21) * k * 0.5, Math.sin(sAge * 0.17 + 1) * k);
    }
    if (this.video.readyState >= 2) drawVideo(ctx, this.video, L, this.settings.dimVideo ? 0.5 : 0.15);
    else {
      ctx.fillStyle = "#05060f";
      ctx.fillRect(0, 0, L.width, L.height);
    }

    const upcoming = this.upcomingMap();
    const order = [...this.pads].sort((a, b) => (a.kind === "kick" ? -1 : b.kind === "kick" ? 1 : a.cy - b.cy));
    ctx.save();
    ctx.globalAlpha = this.calibrating ? 0.35 : 0.92;
    for (const pad of order) {
      const f = this.fx.get(pad.id);
      const amt = f ? Math.max(0, 1 - (now - f.at) / (pad.kind === "cymbal" ? 900 : 380)) * (0.4 + 0.6 * f.v) : 0;
      // Davul darbeyle aşağı itilir ve yaylanarak geri gelir.
      const age = f ? now - f.at : 1e9;
      const jolt = pad.kind === "drum" && f && age < 220 ? Math.sin((age / 1000) * 2 * Math.PI * 14) * Math.exp(-age / 55) * pad.ry * 0.16 * (0.3 + f.v) : 0;
      if (jolt) {
        ctx.save();
        ctx.translate(0, jolt);
      }
      if (pad.kind === "cymbal") drawCymbal(ctx, pad, amt, age, now);
      else if (pad.kind === "kick") drawKick(ctx, pad, amt);
      else drawDrum(ctx, pad, amt, age, f);
      if (jolt) ctx.restore();
      const up = upcoming.get(pad.id);
      if (up !== undefined) drawTargetGlow(ctx, pad, up, now);
      if (this.settings.showLabels) drawPadLabel(ctx, pad, amt);
    }
    ctx.restore();

    if (this.lesson && !this.calibrating) {
      this.drawApproach(ctx, now);
      this.drawStrip(ctx);
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    this.sparks.draw(ctx);
    ctx.restore();

    for (const h of this.hands.hands) this.drawStick(ctx, h, now);
    this.drawPopups(ctx, now);
    if (this.lesson && !this.calibrating) this.drawCountdown(ctx);
  }

  /** Parça → yaklaşan notanın yakınlığı (0 uzak … 1 şimdi). */
  private upcomingMap(): Map<PieceId, number> {
    const map = new Map<PieceId, number>();
    const lesson = this.lesson;
    if (!lesson || lesson.demo || this.calibrating) return map;
    const win = this.approachWindow();
    for (const n of lesson.upcoming(win)) {
      if (n.auto) continue;
      const c = 1 - Math.max(0, n.t - lesson.time) / win;
      map.set(n.piece, Math.max(map.get(n.piece) ?? 0, c));
    }
    return map;
  }

  private approachWindow(): number {
    // Yaklaşık iki vuruş: hızlı ritimde de halka okunur kalsın.
    return Math.max(0.55, Math.min(1.4, (60 / (this.pattern.bpm * this.settings.speed)) * 2));
  }

  /** Yaklaşan notalar: parçanın üstüne daralarak inen halkalar. */
  private drawApproach(ctx: CanvasRenderingContext2D, now: number): void {
    const lesson = this.lesson!;
    const win = this.approachWindow();
    const pulse = 0.5 + 0.5 * Math.sin(now / 120);
    ctx.save();
    for (const n of lesson.upcoming(win)) {
      if (n.auto && !lesson.demo) continue;
      const pad = padById(this.pads, n.piece);
      if (!pad) continue;
      const p = Math.max(0, Math.min(1, (n.t - lesson.time) / win));
      const s = 1 + 1.5 * p;
      const a = 0.25 + 0.75 * (1 - p);
      ctx.strokeStyle = `hsla(${pad.hue}, 95%, ${lesson.waiting && p === 0 ? 55 + 20 * pulse : 65}%, ${a})`;
      ctx.lineWidth = n.accent ? 5 : 3.2;
      ctx.beginPath();
      ctx.ellipse(pad.cx, pad.cy, pad.rx * s, pad.ry * s, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Nota satırı: yaklaşan iki ölçü, parça başına bir sıra. */
  private drawStrip(ctx: CanvasRenderingContext2D): void {
    const lesson = this.lesson!;
    const L = this.layout;
    const lanes = LANE_ORDER.filter((id) => lesson.notes.some((n) => n.piece === id));
    if (!lanes.length) return;
    const laneH = 13;
    const w = Math.min(L.width - 24, 620);
    const x0 = (L.width - w) / 2;
    const y0 = Math.min(L.width < 1280 ? 122 : 84, L.height * 0.2);
    const h = lanes.length * laneH + 10;
    const bar = barSeconds(this.pattern, this.settings.speed);
    const span = bar * 2.25;
    const headX = x0 + w * 0.18;
    const toX = (t: number) => headX + ((t - lesson.time) / span) * (w * 0.82);

    ctx.save();
    ctx.fillStyle = "rgba(6,8,20,0.62)";
    roundRect(ctx, x0, y0, w, h, 10);
    ctx.fill();
    ctx.beginPath();
    roundRect(ctx, x0, y0, w, h, 10);
    ctx.clip();
    // Ölçü ve vuruş çizgileri
    const step = bar / this.pattern.stepsPerBar;
    const firstStep = Math.floor((lesson.time - span * 0.25) / step);
    for (let i = firstStep; ; i++) {
      const t = i * step;
      const x = toX(t);
      if (x > x0 + w) break;
      if (x < x0) continue;
      const isBar = i % this.pattern.stepsPerBar === 0;
      const isBeat = i % this.pattern.stepsPerBeat === 0;
      if (!isBeat && !isBar) continue;
      ctx.fillStyle = isBar ? "rgba(255,255,255,0.32)" : "rgba(255,255,255,0.1)";
      ctx.fillRect(Math.round(x), y0 + 4, 1, h - 8);
    }
    lanes.forEach((id, i) => {
      const y = y0 + 5 + i * laneH + laneH / 2;
      ctx.fillStyle = "rgba(255,255,255,0.45)";
      ctx.font = "600 9px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(PIECES[id].short, x0 + 6, y + 0.5);
    });
    for (const n of lesson.notes) {
      const x = toX(n.t);
      if (x < x0 + 22 || x > x0 + w) continue;
      const i = lanes.indexOf(n.piece);
      const y = y0 + 5 + i * laneH + laneH / 2;
      const hue = PIECES[n.piece].hue;
      let fill = `hsla(${hue}, 90%, 62%, ${n.auto && !lesson.demo ? 0.35 : 0.95})`;
      if (n.state === "hit") fill = "rgba(120, 255, 160, 0.55)";
      else if (n.state === "missed") fill = "rgba(255, 90, 90, 0.6)";
      ctx.fillStyle = fill;
      ctx.beginPath();
      if (PIECES[n.piece].kind === "cymbal") {
        // Zil: nota yazımındaki gibi çarpı yerine elmas
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x + 5, y);
        ctx.lineTo(x, y + 5);
        ctx.lineTo(x - 5, y);
        ctx.closePath();
      } else ctx.arc(x, y, n.accent ? 5.5 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    // Okuma çizgisi
    ctx.save();
    ctx.fillStyle = "rgba(120,220,255,0.9)";
    ctx.fillRect(Math.round(headX) - 1, y0 + 2, 2, h - 4);
    ctx.restore();
  }

  private drawStick(ctx: CanvasRenderingContext2D, h: TrackedHand, now: number): void {
    if (h.pts.length < 21) return;
    const alpha = h.visible ? 1 : 0.3;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (this.settings.showSkeleton) {
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const [i, j] of HAND_CONNECTIONS) {
        ctx.moveTo(h.pts[i].x, h.pts[i].y);
        ctx.lineTo(h.pts[j].x, h.pts[j].y);
      }
      ctx.stroke();
    }
    const pose = this.contactPose(h.id, this.pose(h), now);
    const flashAge = now - (this.tipFlash.get(h.id) ?? -1e9);
    const flash = Math.max(0, 1 - flashAge / 160);

    // İz: ucun son hareketi
    const trail = this.trails.get(h.id);
    if (trail && trail.length > 2 && h.visible) {
      ctx.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1];
        const b = trail[i];
        const k = i / trail.length;
        ctx.strokeStyle = `rgba(255, 236, 200, ${0.35 * k})`;
        ctx.lineWidth = 2 + 6 * k;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    if (this.settings.input === "finger") {
      ctx.fillStyle = `rgba(255, 240, 210, ${0.85})`;
      ctx.beginPath();
      ctx.arc(pose.tip.x, pose.tip.y, 7 + 5 * flash, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.5)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Baget: tutuştan uca incelen ahşap çubuk. Öne (kameraya) eğildikçe ucu
    // yaklaşır: perspektifle kalınlaşır, zeytin uç irileşir.
    const palm = Math.max(14, this.sticks.scaleOf(h.id) ?? h.palmPx);
    const depth = pose.depth ?? 0;
    const w0 = palm * 0.085;
    const w1 = palm * (0.04 + 0.05 * depth);
    const { grip, tip, dir } = pose;
    if (h.visible) this.drawTipShadow(ctx, tip, pose.len, w1);
    const nx = -dir.y;
    const ny = dir.x;
    const back = { x: grip.x - dir.x * palm * 0.35, y: grip.y - dir.y * palm * 0.35 };
    const g = ctx.createLinearGradient(back.x + nx * w0, back.y + ny * w0, back.x - nx * w0, back.y - ny * w0);
    g.addColorStop(0, "#f0d3a2");
    g.addColorStop(0.45, "#d9a768");
    g.addColorStop(1, "#8a5a2b");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(back.x + nx * w0, back.y + ny * w0);
    ctx.lineTo(tip.x + nx * w1, tip.y + ny * w1);
    ctx.lineTo(tip.x - nx * w1, tip.y - ny * w1);
    ctx.lineTo(back.x - nx * w0, back.y - ny * w0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(40,22,8,0.55)";
    ctx.lineWidth = 1;
    ctx.stroke();
    // Uç (zeytin)
    ctx.fillStyle = flash > 0 ? `rgba(255,255,255,${0.7 + 0.3 * flash})` : "#f6e2bd";
    ctx.beginPath();
    ctx.ellipse(tip.x, tip.y, w1 * (1.6 - 0.35 * depth) + 4 * flash, w1 * 1.25 + 4 * flash, Math.atan2(dir.y, dir.x), 0, Math.PI * 2);
    ctx.fill();
    if (flash > 0) {
      ctx.strokeStyle = `rgba(255,255,255,${flash})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 10 + 18 * (1 - flash), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Vuruştan sonra baget derinin içine girmez ve gerçek baget gibi geri seker:
   * uç değme noktasında bir an durur, sonra hıza göre yukarı sıçrayıp deriye
   * geri döner. Elin daha aşağı inse de çubuk deride kalır; baget kalkınca
   * ya da parçanın dışına çıkınca bırakılır.
   */
  private contactPose(id: number, pose: StickPose, now: number): StickPose {
    const c = this.contacts.get(id);
    if (!c) return pose;
    const pad = padById(this.pads, c.pad);
    const age = now - c.at;
    const away = !pad || Math.abs(pose.tip.x - pad.cx) > pad.rx * 1.15;
    // Sekme: ilk 25 ms deride, sonra yay biçiminde kalkış ve iniş.
    const hold = 25;
    const bt = (age - hold) / REBOUND_MS;
    const lift = bt > 0 && bt < 1 ? Math.sin(Math.PI * bt) * (1 - bt * 0.35) * pose.len * 0.2 * (0.35 + 0.65 * c.v) : 0;
    const limitY = c.y - lift;
    if (age > CONTACT_MS || away || (pose.tip.y < limitY - 2 && age > hold + REBOUND_MS * 0.5)) {
      this.contacts.delete(id);
      return pose;
    }
    if (pose.tip.y <= limitY) return pose;
    const { grip, dir } = pose;
    // dir.y < 0: uç tutuşun üstünde. Sınır yüksekliğine kadar olan boy.
    if (dir.y > -0.05 || grip.y <= limitY) return pose;
    const len = Math.max(pose.len * 0.3, Math.min(pose.len * 1.05, (grip.y - limitY) / -dir.y));
    const depth = Math.max(pose.depth ?? 0, 1 - len / Math.max(1, pose.len / Math.max(0.05, 1 - (pose.depth ?? 0))));
    return { grip, dir, len, depth, tip: { x: grip.x + dir.x * len, y: grip.y + dir.y * len } };
  }

  /**
   * Bagetin uç gölgesi: altındaki derinin/zilin üstüne düşer. Uç yaklaştıkça
   * gölge koyulaşır, küçülür ve uca kavuşur: derinlik ve "değme" hissi verir.
   */
  private drawTipShadow(ctx: CanvasRenderingContext2D, tip: Point, len: number, w: number): void {
    let best: Pad | null = null;
    for (const p of this.pads) {
      if (p.kind === "kick") continue;
      const dx = (tip.x - p.cx) / p.rx;
      if (Math.abs(dx) > 0.95) continue;
      // Uç bu yüzeyin üstünde (ya da çok az içinde) olmalı
      if (p.cy < tip.y - p.ry * 0.6) continue;
      if (!best || p.cy < best.cy) best = p;
    }
    if (!best) return;
    const reach = len * 0.9;
    const d = best.cy - tip.y;
    if (d > reach) return;
    const k = Math.max(0, Math.min(1, 1 - Math.max(0, d) / reach));
    // Gölge derinin orta hattına düşer (ışık tepeden).
    const y = best.cy;
    const r = w * 1.8 + (1 - k) * len * 0.12;
    ctx.save();
    const g = ctx.createRadialGradient(tip.x, y, 0, tip.x, y, r);
    g.addColorStop(0, `rgba(0,0,0,${0.5 * k * k})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(tip.x, y, r, r * Math.max(0.3, best.ry / best.rx), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawPopups(ctx: CanvasRenderingContext2D, now: number): void {
    this.popups = this.popups.filter((p) => now - p.at < 900);
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "800 18px ui-sans-serif, system-ui, sans-serif";
    for (const p of this.popups) {
      const t = (now - p.at) / 900;
      ctx.globalAlpha = 1 - t;
      const y = p.y - 24 * t;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(0,0,0,0.6)";
      ctx.strokeText(p.text, p.x, y);
      ctx.fillStyle = `hsl(${p.hue}, 95%, 66%)`;
      ctx.fillText(p.text, p.x, y);
    }
    ctx.restore();
  }

  private drawCountdown(ctx: CanvasRenderingContext2D): void {
    const lesson = this.lesson!;
    if (lesson.time >= 0) return;
    const st = lesson.status("", "", 0);
    if (st.countdown === null) return;
    const L = this.layout;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "900 96px ui-sans-serif, system-ui, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.lineWidth = 6;
    ctx.strokeText(String(st.countdown), L.width / 2, L.height * 0.42);
    ctx.fillText(String(st.countdown), L.width / 2, L.height * 0.42);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- parça çizimleri

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Davul: cilalı gövde, metal kulaklar, çember ve deri. */
function drawDrum(ctx: CanvasRenderingContext2D, pad: Pad, amt: number, age: number, hit?: PadFx): void {
  const { cx, rx, ry, depth, hue } = pad;
  const press = amt * Math.min(4, ry * 0.12);
  const cy = pad.cy;
  // Gövde
  ctx.beginPath();
  ctx.moveTo(cx - rx, cy);
  ctx.lineTo(cx - rx, cy + depth);
  ctx.ellipse(cx, cy + depth, rx, ry, 0, Math.PI, 0, true);
  ctx.lineTo(cx + rx, cy);
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI, true);
  ctx.closePath();
  const g = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
  g.addColorStop(0, `hsl(${hue}, 55%, 16%)`);
  g.addColorStop(0.3, `hsl(${hue}, 62%, 38%)`);
  g.addColorStop(0.42, `hsl(${hue}, 70%, 58%)`);
  g.addColorStop(0.5, `hsl(${hue}, 62%, 40%)`);
  g.addColorStop(1, `hsl(${hue}, 55%, 14%)`);
  ctx.fillStyle = g;
  ctx.fill();
  // Alt çember
  ctx.strokeStyle = "rgba(220,225,235,0.55)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(cx, cy + depth, rx, ry, 0, 0, Math.PI);
  ctx.stroke();
  // Kulaklar (gerdirme)
  if (depth > 6) {
    const lugH = Math.max(5, depth * 0.38);
    const lugW = Math.max(3, rx * 0.06);
    for (const f of [-0.78, -0.4, 0, 0.4, 0.78]) {
      const x = cx + f * rx;
      const y = cy + depth * 0.5 - lugH / 2 + ry * Math.sqrt(1 - f * f) * 0.9;
      const lg = ctx.createLinearGradient(x - lugW / 2, 0, x + lugW / 2, 0);
      lg.addColorStop(0, "#7d8290");
      lg.addColorStop(0.5, "#f1f3f7");
      lg.addColorStop(1, "#7d8290");
      ctx.fillStyle = lg;
      ctx.beginPath();
      roundRect(ctx, x - lugW / 2, y, lugW, lugH, lugW / 2);
      ctx.fill();
    }
  }
  // Deri
  const skin = ctx.createRadialGradient(cx - rx * 0.3, cy - ry * 0.4 + press, rx * 0.05, cx, cy + press, rx);
  skin.addColorStop(0, "#fbf8f1");
  skin.addColorStop(0.7, "#e7e1d3");
  skin.addColorStop(1, "#c9c1ae");
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(cx, cy + press, rx * 0.97, ry * 0.97, 0, 0, Math.PI * 2);
  ctx.fill();
  if (amt > 0) {
    ctx.fillStyle = `hsla(${hue}, 95%, 62%, ${0.55 * amt})`;
    ctx.fill();
    // Değme noktası (deri elipsinin içinde)
    const hx = hit?.x ?? cx;
    const hy = (hit?.y ?? cy) + press;
    const v = hit?.v ?? 0.6;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy + press, rx * 0.97, ry * 0.97, 0, 0, Math.PI * 2);
    ctx.clip();
    // Çökme: bagetin bastığı yerde kısa süreli gölgeli çukur
    if (age < 120) {
      const d = 1 - age / 120;
      const r = rx * (0.1 + 0.12 * v);
      const dent = ctx.createRadialGradient(hx, hy, 0, hx, hy, r);
      dent.addColorStop(0, `rgba(40,30,20,${0.45 * d})`);
      dent.addColorStop(1, "rgba(40,30,20,0)");
      ctx.fillStyle = dent;
      ctx.beginPath();
      ctx.ellipse(hx, hy, r, r * (ry / rx), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Dalgalar: vurulan noktadan deri boyunca yayılan iki halka
    for (const delay of [0, 90]) {
      const t = Math.min(1, Math.max(0, (age - delay) / 420));
      if (t <= 0 || t >= 1) continue;
      ctx.strokeStyle = `hsla(${hue}, 100%, 88%, ${0.85 * (1 - t) * (delay ? 0.6 : 1)})`;
      ctx.lineWidth = 2.5 * (1 - t) + 0.8;
      ctx.beginPath();
      ctx.ellipse(hx, hy, rx * 1.3 * t, ry * 1.3 * t, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  // Çember (üst)
  ctx.strokeStyle = "rgba(235,238,245,0.95)";
  ctx.lineWidth = Math.max(2, rx * 0.035);
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = "rgba(60,64,76,0.6)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * 0.955, ry * 0.94, 0, 0, Math.PI * 2);
  ctx.stroke();
}

/** Bas davul: önden görünen gövde ve ön deri. */
function drawKick(ctx: CanvasRenderingContext2D, pad: Pad, amt: number): void {
  const { cx, cy, hue } = pad;
  const r = pad.rx * (1 + 0.035 * amt);
  const shell = ctx.createRadialGradient(cx, cy, r * 0.8, cx, cy, r);
  shell.addColorStop(0, `hsl(${hue}, 60%, 34%)`);
  shell.addColorStop(1, `hsl(${hue}, 55%, 16%)`);
  ctx.fillStyle = shell;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  const head = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.3, r * 0.05, cx, cy, r * 0.86);
  head.addColorStop(0, "#1d2130");
  head.addColorStop(1, "#0b0d14");
  ctx.fillStyle = head;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
  ctx.fill();
  if (amt > 0) {
    ctx.fillStyle = `hsla(${hue}, 95%, 60%, ${0.45 * amt})`;
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(235,238,245,0.9)";
  ctx.lineWidth = Math.max(2, r * 0.035);
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.88, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = `rgba(255,255,255,${0.75 + 0.25 * amt})`;
  ctx.font = `800 ${Math.max(11, r * 0.24)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("sukull", cx, cy);
}

/** Zil: sehpa, pirinç yüzey, oluklar, çan; vurulunca sallanır. */
function drawCymbal(ctx: CanvasRenderingContext2D, pad: Pad, amt: number, age: number, now: number): void {
  const { cx, cy, rx, ry, hue } = pad;
  // Sehpa
  ctx.strokeStyle = "rgba(170,175,188,0.75)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy + rx * 1.15);
  ctx.stroke();
  const wobble = amt > 0 ? Math.sin(age / 55) * amt : 0;
  const isHat = pad.id === "hihat";
  const layers = isHat ? [3, 0] : [0];
  for (const dy of layers) {
    ctx.save();
    ctx.translate(cx, cy - dy);
    ctx.rotate(wobble * 0.09);
    const ry2 = ry * (1 + 0.3 * wobble);
    const g = ctx.createRadialGradient(-rx * 0.25, -ry2 * 0.4, rx * 0.04, 0, 0, rx);
    g.addColorStop(0, "#fff1c2");
    g.addColorStop(0.35, "#e1b65a");
    g.addColorStop(0.8, "#b4832e");
    g.addColorStop(1, "#7a5517");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, Math.max(2, ry2), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,236,180,0.2)";
    ctx.lineWidth = 1;
    for (const k of [0.38, 0.55, 0.72, 0.88]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * k, Math.max(1, ry2 * k), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Çan
    ctx.fillStyle = "#f3d98f";
    ctx.beginPath();
    ctx.ellipse(0, -ry2 * 0.12, rx * 0.17, Math.max(1.5, ry2 * 0.3), 0, 0, Math.PI * 2);
    ctx.fill();
    if (amt > 0) {
      ctx.fillStyle = `hsla(${hue}, 100%, 70%, ${0.45 * amt})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, Math.max(2, ry2), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Parlama
    const sh = 0.5 + 0.5 * Math.sin(now / 700 + cx);
    ctx.strokeStyle = `rgba(255,255,255,${0.25 + 0.2 * sh})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.97, Math.max(1, ry2 * 0.97), 0, Math.PI * 1.1, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();
  }
}

function drawTargetGlow(ctx: CanvasRenderingContext2D, pad: Pad, closeness: number, now: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(now / 110);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = `hsla(${pad.hue}, 95%, 60%, ${0.08 + 0.28 * closeness * (0.6 + 0.4 * pulse)})`;
  ctx.beginPath();
  if (pad.kind === "kick") ctx.arc(pad.cx, pad.cy, pad.rx, 0, Math.PI * 2);
  else ctx.ellipse(pad.cx, pad.cy, pad.rx * 1.05, pad.ry * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawPadLabel(ctx: CanvasRenderingContext2D, pad: Pad, amt: number): void {
  const def = PIECES[pad.id];
  const y = pad.kind === "kick" ? pad.cy + pad.ry + 14 : pad.kind === "cymbal" ? pad.cy - pad.ry - 12 : pad.cy + pad.depth + pad.ry + 14;
  ctx.save();
  ctx.font = "700 12px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const text = def.key.trim() ? `${def.label} · ${def.key}` : `${def.label} · Boşluk`;
  const w = ctx.measureText(text).width + 14;
  ctx.fillStyle = `rgba(8,10,24,${0.55 + 0.3 * amt})`;
  ctx.beginPath();
  roundRect(ctx, pad.cx - w / 2, y - 10, w, 20, 10);
  ctx.fill();
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  ctx.fillText(text, pad.cx, y + 0.5);
  ctx.restore();
}

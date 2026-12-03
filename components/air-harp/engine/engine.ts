/**
 * Air Harp motoru: kamera + el takibi + teller + ses + çizim döngüsü.
 *
 * Etkileşim kuralları (referans videodan çıkarıldı):
 *  1. İki el aynı anda çimdik → arada kesikli önizleme. Çimdiklerden biri
 *     bırakılınca tel o konumda havada kalır ve bir kez çalar.
 *  2. Parmak ucu teli bir yandan öbür yana geçerse tel çalar. Hız = şiddet,
 *     telin neresine dokunulduğu = tını ve dalga biçimi.
 *  3. Telin bir ucunu çimdikle tutup sürükle → tel uzar/kısalır, perde
 *     değişir; her nota basamağında yumuşak bir "tık" çalar.
 *  4. Teli çok kısaltıp bırakmak ya da ucunu ekran dışına atmak teli siler.
 *
 * Bu kurallar "Serbest" modda geçerli. Arp / Akor / Eğitim modlarında teller
 * hazır gelir ve yalnızca çalınır (bkz. modes.ts).
 */

import type { HarpAudio } from "./audio";
import { HandSet, PLUCK_TIPS, type Point, type TrackedHand, type ViewMapping } from "./hands";
import { Sparks } from "./particles";
import { DepthGate, type DepthStatus } from "./depth";
import { computeLayout, drawAim, drawDepthCursor, drawGrabHint, drawHand, drawPreview, drawString, drawVideo, type Layout } from "./renderer";
import type { ChordKey } from "./chords";
import { ChordMode, createMode, DepthHarpMode, LearnMode, type Mode, type ModeController, type ModeHost, type ModeSettings, type ModeStatus } from "./modes";
import { lengthToMidi, midiToHue, noteName, SCALES, type ScaleId } from "./scale";
import { HarpString, distToSegment, sideOf } from "./strings";
import type { HandTracker } from "./tracker";

export type { Mode } from "./modes";

export interface EngineSettings {
  mode: Mode;
  /** Serbest moddaki gam (referans videodaki gibi Hirajoshi). */
  scale: ScaleId;
  /** Arp modunun gamı. */
  harpScale: ScaleId;
  root: number;
  chordKey: ChordKey;
  chordPad: boolean;
  songId: string;
  /** Derinlik ile çal (deneysel): el öne itilince çalar. */
  depthMode: boolean;
  /** 0..1 — ne kadar öne itmek gerektiği */
  depthSensitivity: number;
  showSkeleton: boolean;
  showNotes: boolean;
  dimVideo: boolean;
}

export interface EngineStatus {
  stringCount: number;
  handsVisible: number;
  /** Son birkaç saniyede el görülmedi. */
  noHands: boolean;
  canUndo: boolean;
  fps: number;
  lowPower: boolean;
  mode: Mode;
  chord?: string;
  lesson?: ModeStatus["lesson"];
  depth?: DepthStatus;
}

type UndoAction =
  | { kind: "create"; string: HarpString }
  | { kind: "move"; string: HarpString; a: Point; b: Point; midi: number }
  | { kind: "delete"; items: { string: HarpString; a: Point; b: Point; midi: number }[] };

interface Grab {
  string: HarpString;
  end: "a" | "b";
  startA: Point;
  startB: Point;
  startMidi: number;
  lastTickAt: number;
}

const MAX_STRINGS = 18;
const SIDE_DEADZONE = 4;
/** Nişanlı çalmada yalnızca işaret parmağı çalar. */
const AIM_TIPS = [8];
/** Sabit tellerde el dururken titremesiyle çalmasın diye biraz daha geniş. */
const FIXED_SIDE_DEADZONE = 7;
/** Parmağın bir sonraki karede teli geçeceği öngörülürse sesi hemen çal:
 *  kamera + el takibi gecikmesinin bir kısmını gizler. */
const PREDICT_FACTOR = 0.7;
const PREDICT_MIN_SPEED = 0.55; // ekranın kısa kenarı / saniye
const PREDICT_UNDO_MS = 160;
/** Nişanlı çalma (eğitim): parmak telin yakınında bu kadar süre yavaş durursa tel "hazır" olur. */
const AIM_DWELL_MS = 110;
/** Bu hızın altı "duruyor" sayılır (ekranın kısa kenarı / saniye). */
const AIM_SLOW = 0.32;
/** Hazır tel bu süre içinde çalınmazsa nişan bozulur. */
const AIM_TIMEOUT_MS = 1400;

interface Aim {
  stringId: number;
  dwell: number;
  lastT: number;
  armed: boolean;
  armedAt: number;
}
const PLUCK_COOLDOWN_MS = 55;
const RELEASE_COOLDOWN_MS = 320;
// Aynı yönde tekrar geçiş ancak önce ters yönde geri geçerek olur (o da ayrı
// bir vuruştur); bu yüzden pencere uzun tutulabilir.
const SAME_HAND_REPLUCK_MS = 450;

export class AirHarpEngine implements ModeHost {
  private readonly ctx: CanvasRenderingContext2D;
  layout: Layout;
  private dpr = 1;
  private readonly hands = new HandSet();
  readonly sparks = new Sparks();
  strings: HarpString[] = [];
  /** Serbest moddan çıkınca teller kaybolmasın. */
  private freeStrings: HarpString[] = [];
  private controller: ModeController | null = null;
  /** Öngörüyle çalınan geçişler: parmak geçmeden dönerse sessizce düzelt. */
  private predicted = new Map<string, number>();
  /** Nişanlı çalma durumu: "elId:parmak" → hangi tele nişan alındı. */
  private aims = new Map<string, Aim>();
  private readonly depth = new DepthGate();
  private undoStack: UndoAction[] = [];

  private grabs = new Map<number, Grab>();
  private creation: { a: number; b: number } | null = null;
  /** stringId → (elId:parmak → hangi tarafta) */
  private sides = new Map<number, Map<string, number>>();
  private lastPluckAt = new Map<number, number>();
  /** Tel bırakıldıktan/oluşturulduktan hemen sonra o elin parmakları teli
   *  sıyırıp istemeden çalmasın diye kısa bekleme süresi. */
  private handCooldown = new Map<number, number>();
  private handPluck = new Map<string, { t: number; dir: number }>();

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

  settings: EngineSettings = {
    mode: "free",
    scale: "hirajoshi",
    harpScale: "pentatonic",
    root: 0,
    chordKey: "major",
    chordPad: true,
    songId: "ode-to-joy",
    depthMode: false,
    depthSensitivity: 0.5,
    showSkeleton: true,
    showNotes: false,
    dimVideo: false,
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
    private readonly tracker: HandTracker,
    readonly audio: HarpAudio,
    private readonly onStatus: (s: EngineStatus) => void,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("Canvas 2D desteklenmiyor");
    this.ctx = ctx;
    this.layout = computeLayout(1, 1, video.videoWidth, video.videoHeight);
    this.resize();
    this.warmAudio();
  }

  // ---------------------------------------------------------------- yaşam döngüsü

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameAt = performance.now();
    this.lastHandSeenAt = this.lastFrameAt;
    const loop = (now: number) => {
      if (!this.running) return;
      this.frame(now);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const maxDpr = this.lowPower ? 1 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);

    const old = this.layout;
    this.layout = computeLayout(w, h, this.video.videoWidth, this.video.videoHeight);
    // Teller ekranla birlikte ölçeklensin.
    if (old.width > 1 && (old.width !== w || old.height !== h)) {
      const sx = w / old.width;
      const sy = h / old.height;
      const free = this.controller ? this.freeStrings : this.strings;
      for (const s of free) {
        s.a = { x: s.a.x * sx, y: s.a.y * sy };
        s.b = { x: s.b.x * sx, y: s.b.y * sy };
        s.midi = this.midiFor(s.length);
      }
    }
    this.controller?.build(this, performance.now());
    this.hands.remap(this.view());
    this.sides.clear();
  }

  get modeSettings(): ModeSettings {
    const { harpScale, root, chordKey, chordPad, showNotes, depthSensitivity } = this.settings;
    return { harpScale, root, chordKey, chordPad, showNotes, depthSensitivity };
  }

  updateSettings(patch: Partial<EngineSettings>): void {
    const prev = this.settings;
    this.settings = { ...prev, ...patch };
    const next = this.settings;
    this.depth.sensitivity = next.depthSensitivity;
    if (next.depthMode && !prev.depthMode) this.depth.reset();
    if (next.mode !== prev.mode) {
      this.switchMode(prev.mode, next.mode);
    } else if (next.songId !== prev.songId && this.controller instanceof LearnMode) {
      this.controller.setSong(next.songId);
      this.strings = [];
      this.controller.build(this, performance.now());
      this.sides.clear();
    } else if (
      this.controller &&
      (next.harpScale !== prev.harpScale ||
        next.root !== prev.root ||
        next.chordKey !== prev.chordKey ||
        next.chordPad !== prev.chordPad ||
        next.showNotes !== prev.showNotes ||
        next.depthSensitivity !== prev.depthSensitivity)
    ) {
      this.controller.build(this, performance.now());
    }
    if (next.scale !== prev.scale || next.root !== prev.root) {
      const free = this.controller ? this.freeStrings : this.strings;
      for (const s of free) s.midi = this.midiFor(s.length);
    }
    if (next.scale !== prev.scale || next.root !== prev.root || next.harpScale !== prev.harpScale || next.mode !== prev.mode) {
      this.warmAudio();
    }
    this.pushStatus(true);
  }

  private switchMode(from: Mode, to: Mode): void {
    this.cancelInteractions();
    this.sides.clear();
    this.predicted.clear();
    this.aims.clear();
    if (this.controller) {
      this.controller.dispose?.(this);
      this.controller = null;
    }
    if (from === "free") this.freeStrings = this.strings.filter((s) => s.dying === null);
    const now = performance.now();
    if (to === "free") {
      this.strings = this.freeStrings;
      this.freeStrings = [];
    } else {
      this.strings = [];
      this.controller = createMode(to, this.settings.songId);
      this.controller.build(this, now);
      // Teller belirirken kısa bir ışık yağmuru.
      for (const s of this.strings) this.sparks.emitAlong(s.a.x, s.a.y, s.b.x, s.b.y, 10, s.hue, 120);
    }
  }

  // ---------------------------------------------------------------- mod komutları

  /** Derinlik ile çalmada rahat duruşu yeniden ölç. */
  recalibrateDepth(): void {
    this.depth.reset();
    this.pushStatus(true);
  }

  /** Akor modunda akoru seç (klavye 1–6). */
  selectChord(i: number): void {
    if (this.controller instanceof ChordMode) this.controller.select(this, i, performance.now());
  }

  /** Eğitim modu: "Dinle" (demo) aç/kapat. */
  toggleDemo(): void {
    const c = this.controller;
    if (!(c instanceof LearnMode)) return;
    if (c.status(performance.now()).lesson?.demo) c.stopDemo(this);
    else c.startDemo(this, performance.now());
  }

  /** Eğitim modu: baştan başla. */
  restartLesson(): void {
    const c = this.controller;
    if (!(c instanceof LearnMode)) return;
    c.reset();
    this.pushStatus(true);
  }

  playString(s: HarpString, velocity: number): void {
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    this.pluckString(s, 0.5, velocity, Math.random() < 0.5 ? -1 : 1, mid, undefined, true);
  }

  notify(): void {
    this.pushStatus(true);
  }

  handDepth(hand: TrackedHand): number | null {
    return this.depth.ratio(hand);
  }

  /** Derinlik ölçümü gerekiyor mu: ayar açık ya da mod (3B Arp) istiyor. */
  private get depthActive(): boolean {
    return this.settings.depthMode || !!this.controller?.needsDepth;
  }

  // ---------------------------------------------------------------- kullanıcı komutları

  undo(): void {
    if (this.controller) return;
    const action = this.undoStack.pop();
    if (!action) return;
    this.cancelInteractions();
    if (action.kind === "create") {
      this.removeString(action.string, true);
    } else if (action.kind === "move") {
      action.string.a = { ...action.a };
      action.string.b = { ...action.b };
      action.string.midi = action.midi;
      this.sides.delete(action.string.id);
    } else {
      for (const it of action.items) {
        const s = it.string;
        s.dying = null;
        s.a = { ...it.a };
        s.b = { ...it.b };
        s.midi = it.midi;
        if (!this.strings.includes(s)) this.strings.push(s);
      }
    }
    this.pushStatus(true);
  }

  clear(): void {
    if (this.controller || !this.strings.length) return;
    this.cancelInteractions();
    const removed = this.strings.filter((s) => s.dying === null);
    this.undoStack.push({ kind: "delete", items: removed.map((s) => ({ string: s, a: { ...s.a }, b: { ...s.b }, midi: s.midi })) });
    for (const s of removed) this.removeString(s, false);
    this.pushStatus(true);
  }

  /** Tüm telleri sırayla, soldan sağa tarar (demo / "strum"). */
  strumAll(): void {
    const sorted = [...this.strings].filter((s) => s.dying === null).sort((p, q) => (p.a.x + p.b.x) - (q.a.x + q.b.x));
    sorted.forEach((s, i) => {
      window.setTimeout(() => this.pluckString(s, 0.5, 0.55, 1, s.a, undefined, true), i * 70);
    });
  }

  snapshot(): Promise<Blob | null> {
    return new Promise((resolve) => this.canvas.toBlob((b) => resolve(b), "image/png"));
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  dispose(): void {
    this.stop();
    this.controller?.dispose?.(this);
    this.controller = null;
    this.hands.clear();
    this.strings = [];
  }

  // ---------------------------------------------------------------- ana döngü

  private frame(now: number): void {
    const dt = Math.min(0.05, (now - this.lastFrameAt) / 1000);
    this.lastFrameAt = now;
    this.trackPerformance(dt, now);

    const video = this.video;
    if (video.readyState >= 2 && video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = video.currentTime;
      if (this.layout.videoW !== video.videoWidth || this.layout.videoH !== video.videoHeight) this.resize();
      try {
        const res = this.tracker.detect(video, now);
        const lost = this.hands.update(res.landmarks ?? [], now, this.view());
        for (const h of lost) this.onHandLost(h);
        this.interact(now);
      } catch {
        /* tek karelik takip hatası döngüyü durdurmasın */
      }
    }

    // Silinme animasyonları ve bakım
    for (const s of this.strings) {
      if (s.dying !== null) s.dying = Math.min(1, s.dying + dt * 3.2);
      s.prune(now);
    }
    this.strings = this.strings.filter((s) => s.dying === null || s.dying < 1);
    this.sparks.update(dt);
    this.controller?.tick?.(this, now);

    this.render(now);
    this.pushStatus(false, now);
  }

  private trackPerformance(dt: number, now: number): void {
    if (dt <= 0) return;
    this.fpsAvg = this.fpsAvg * 0.95 + (1 / dt) * 0.05;
    if (!this.lowPower) {
      if (this.fpsAvg < 34) {
        if (!this.slowSince) this.slowSince = now;
        else if (now - this.slowSince > 3000) {
          this.lowPower = true;
          this.sparks.density = 0.45;
          this.resize();
        }
      } else {
        this.slowSince = 0;
      }
    }
  }

  // ---------------------------------------------------------------- etkileşim

  private interact(now: number): void {
    const visible = this.hands.hands.filter((h) => h.visible);
    if (visible.length) this.lastHandSeenAt = now;
    this.updateProximity(visible);
    if (this.depthActive) {
      this.depth.adapt = !this.controller?.needsDepth;
      const wasCalibrating = this.depth.calibrating;
      this.depth.update(this.hands.hands, now);
      if (wasCalibrating !== this.depth.calibrating) this.pushStatus(true);
    }

    if (this.controller) {
      // Sabit modlar: tel kurma/tutma yok, yalnızca çalma.
      this.controller.update?.(this, visible, now);
      if (this.aimed) this.updateAims(visible, now);
      for (const hand of visible) {
        if (hand.prevPts) this.detectPlucks(hand, now, this.depthAllows(hand, now));
      }
      return;
    }

    // 1) Devam eden oluşturma: biri bıraktıysa teli yerleştir.
    if (this.creation) {
      const ha = this.handById(this.creation.a);
      const hb = this.handById(this.creation.b);
      if (!ha || !hb) {
        this.creation = null;
      } else if (!ha.pinching || !hb.pinching) {
        this.finishCreation(ha.pinching ? ha.pinchPoint : ha.heldPoint, hb.pinching ? hb.pinchPoint : hb.heldPoint, now);
        this.creation = null;
        this.handCooldown.set(ha.id, now + RELEASE_COOLDOWN_MS);
        this.handCooldown.set(hb.id, now + RELEASE_COOLDOWN_MS);
      }
    }

    // 2) Tutulan uçlar: sürükle veya bırak.
    for (const [handId, grab] of Array.from(this.grabs)) {
      const hand = this.handById(handId);
      if (!hand) continue;
      if (!hand.pinching) {
        this.releaseGrab(handId, grab);
        this.handCooldown.set(handId, now + RELEASE_COOLDOWN_MS);
        continue;
      }
      if (!hand.visible) continue;
      this.dragGrab(grab, hand.pinchPoint, now);
    }

    // 3) Yeni çimdikler: uca yakınsa tut, değilse diğer elle tel oluştur.
    for (const hand of visible) {
      if (!hand.pinchStarted || this.isEngaged(hand.id)) continue;
      const near = this.nearestEndpoint(hand.pinchPoint);
      if (near) {
        this.startGrab(hand, near.string, near.end, now);
        continue;
      }
      const partner = this.hands.hands.find(
        (o) => o.id !== hand.id && o.pinching && !this.isEngaged(o.id),
      );
      if (partner && !this.creation) {
        this.creation = { a: partner.id, b: hand.id };
      }
    }

    // 4) Parmak ucu geçişleri → vuruş. Taraf bilgisi her el için her karede
    //    güncellenir (bayatlamasın); yalnızca serbest eller çalabilir.
    for (const hand of visible) {
      if (!hand.prevPts) continue;
      const canPluck =
        !this.isEngaged(hand.id) &&
        !hand.pinching &&
        now >= (this.handCooldown.get(hand.id) ?? 0) &&
        this.depthAllows(hand, now);
      this.detectPlucks(hand, now, canPluck);
    }
  }

  private isEngaged(handId: number): boolean {
    return this.grabs.has(handId) || (this.creation !== null && (this.creation.a === handId || this.creation.b === handId));
  }

  private handById(id: number): TrackedHand | undefined {
    return this.hands.hands.find((h) => h.id === id);
  }

  private onHandLost(hand: TrackedHand): void {
    const grab = this.grabs.get(hand.id);
    if (grab) this.releaseGrab(hand.id, grab);
    if (this.creation && (this.creation.a === hand.id || this.creation.b === hand.id)) {
      // El kaybolduysa yanlışlıkla tel oluşturma: iptal.
      this.creation = null;
    }
  }

  private cancelInteractions(): void {
    this.grabs.forEach((grab) => grab.string.grabbedEnds.clear());
    this.grabs.clear();
    this.creation = null;
  }

  private minLength(): number {
    return Math.max(36, Math.min(this.layout.width, this.layout.height) * 0.07);
  }

  private grabRadius(): number {
    return Math.max(30, Math.min(this.layout.width, this.layout.height) * 0.055);
  }

  private midiFor(lengthPx: number): number {
    const norm = lengthPx / Math.max(this.layout.width, this.layout.height);
    return lengthToMidi(norm, this.settings.scale, this.settings.root);
  }

  private finishCreation(p1: Point, p2: Point, now: number): void {
    const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (len < this.minLength()) {
      this.sparks.emit((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, 10, { hue: 0, speed: 120 });
      return;
    }
    if (this.strings.filter((s) => s.dying === null).length >= MAX_STRINGS) {
      const oldest = this.strings.find((s) => s.dying === null);
      if (oldest) this.removeString(oldest, false);
    }
    const s = new HarpString(p1, p2, this.midiFor(len), now);
    this.strings.push(s);
    this.undoStack.push({ kind: "create", string: s });
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.sparks.emitAlong(p1.x, p1.y, p2.x, p2.y, 40, s.hue, 200);
    this.pluckString(s, 0.5, 0.62, 1, { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 });
    this.pushStatus(true);
  }

  private nearestEndpoint(p: Point): { string: HarpString; end: "a" | "b"; dist: number } | null {
    const R = this.grabRadius();
    let best: { string: HarpString; end: "a" | "b"; dist: number } | null = null;
    for (const s of this.strings) {
      if (s.dying !== null) continue;
      for (const end of ["a", "b"] as const) {
        if (s.grabbedEnds.has(end)) continue;
        const q = s[end];
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < R && (!best || d < best.dist)) best = { string: s, end, dist: d };
      }
    }
    return best;
  }

  private startGrab(hand: TrackedHand, s: HarpString, end: "a" | "b", now: number): void {
    s.grabbedEnds.add(end);
    this.grabs.set(hand.id, {
      string: s,
      end,
      startA: { ...s.a },
      startB: { ...s.b },
      startMidi: s.midi,
      lastTickAt: now,
    });
    const p = s[end];
    this.sparks.emit(p.x, p.y, 14, { hue: s.hue, speed: 160 });
  }

  private dragGrab(grab: Grab, p: Point, now: number): void {
    const s = grab.string;
    s[grab.end] = { x: p.x, y: p.y };
    const midi = this.midiFor(s.length);
    if (midi !== s.midi) {
      s.midi = midi;
      if (now - grab.lastTickAt > 35) {
        grab.lastTickAt = now;
        const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
        this.audio.tick(midi, this.panAt(mid.x));
        s.pluck(0.5, 4, Math.random() < 0.5 ? -1 : 1, 0.55, now);
        this.sparks.emit(p.x, p.y, 6, { hue: s.hue, speed: 140 });
      }
    }
  }

  private releaseGrab(handId: number, grab: Grab): void {
    this.grabs.delete(handId);
    const s = grab.string;
    s.grabbedEnds.delete(grab.end);
    this.sides.delete(s.id);
    if (s.grabbedEnds.size > 0) return; // diğer ucu hâlâ tutuluyor

    const hand = this.handById(handId);
    if (hand) s[grab.end] = { ...hand.heldPoint };
    const p = s[grab.end];
    const m = 24;
    const offscreen = p.x < -m || p.y < -m || p.x > this.layout.width + m || p.y > this.layout.height + m;
    if (s.length < this.minLength() || offscreen) {
      // Silme: geri alınabilir.
      this.undoStack.push({ kind: "delete", items: [{ string: s, a: grab.startA, b: grab.startB, midi: grab.startMidi }] });
      this.sparks.emit(p.x, p.y, 40, { hue: s.hue, speed: 320 });
      this.removeString(s, false);
      this.pushStatus(true);
      return;
    }
    const moved =
      Math.hypot(s.a.x - grab.startA.x, s.a.y - grab.startA.y) + Math.hypot(s.b.x - grab.startB.x, s.b.y - grab.startB.y);
    if (moved > 6) {
      this.undoStack.push({ kind: "move", string: s, a: grab.startA, b: grab.startB, midi: grab.startMidi });
      // Bırakınca yeni notayla bir kez çal.
      this.pluckString(s, 0.5, 0.45, 1, p);
    }
    this.pushStatus(true);
  }

  private removeString(s: HarpString, instant: boolean): void {
    if (instant) this.strings = this.strings.filter((x) => x !== s);
    else s.dying = 0;
    this.sides.delete(s.id);
    this.grabs.forEach((g, hid) => {
      if (g.string === s) this.grabs.delete(hid);
    });
    const a = s.a;
    const b = s.b;
    this.sparks.emitAlong(a.x, a.y, b.x, b.y, 24, s.hue, 140);
  }

  /** Derinlik modunda yalnızca öne itilmiş el çalar; kalibrasyon sürerken hiçbiri. */
  private depthAllows(hand: TrackedHand, now: number): boolean {
    // 3B Arp: doğru katman kontrolünü mod yapar; burada yalnızca kalibrasyon beklenir.
    if (this.controller?.needsDepth) return !this.depth.calibrating;
    return !this.settings.depthMode || this.depth.canPluck(hand, now);
  }

  /** Nişanlı çalma; derinlik modunda gerekmez (çakışmayı derinlik çözer). */
  private get aimed(): boolean {
    return !this.depthActive && this.controller?.pluckStyle === "aimed";
  }

  private aimZone(): number {
    return Math.max(26, Math.min(60, Math.min(this.layout.width, this.layout.height) * 0.07));
  }

  /**
   * Nişanlı çalma: işaret parmağı ucu bir telin yakınında kısa bir an yavaş
   * kalırsa o tel "hazır" olur. Yalnızca hazır tel, parmak onu geçince çalar.
   * Böylece bir telden diğerine giderken yoldaki teller ses çıkarmaz.
   */
  private updateAims(visible: TrackedHand[], now: number): void {
    const zone = this.aimZone();
    const minDim = Math.min(this.layout.width, this.layout.height);
    const live = new Set<string>();
    for (const hand of visible) {
      const key = `${hand.id}:8`;
      live.add(key);
      const p = hand.pts[8];
      const prev = hand.prevPts?.[8];
      const speed = prev ? Math.hypot(p.x - prev.x, p.y - prev.y) / Math.max(0.001, hand.dt) / minDim : 0;
      const aim = this.aims.get(key);

      if (aim?.armed) {
        const s = this.strings.find((x) => x.id === aim.stringId);
        if (!s || distToSegment(p, s.a, s.b) > zone * 2 || now - aim.armedAt > AIM_TIMEOUT_MS) this.aims.delete(key);
        continue;
      }

      let best: HarpString | null = null;
      let bestD = Infinity;
      for (const s of this.strings) {
        const { s: along } = sideOf(p, s.a, s.b);
        if (along < -0.05 || along > 1.05) continue;
        const d = distToSegment(p, s.a, s.b);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      if (!best || bestD > zone) {
        this.aims.delete(key);
        continue;
      }
      const cur = aim && aim.stringId === best.id ? aim : { stringId: best.id, dwell: 0, lastT: now, armed: false, armedAt: 0 };
      if (speed < AIM_SLOW) cur.dwell += Math.min(80, now - cur.lastT);
      else cur.dwell = Math.max(0, cur.dwell - (now - cur.lastT) * 2);
      cur.lastT = now;
      if (cur.dwell >= AIM_DWELL_MS) {
        cur.armed = true;
        cur.armedAt = now;
      }
      this.aims.set(key, cur);
    }
    this.aims.forEach((_, k) => {
      if (!live.has(k)) this.aims.delete(k);
    });
    // Hazır tellerin parlaklığı
    for (const s of this.strings) {
      let armed = false;
      this.aims.forEach((a) => {
        if (a.armed && a.stringId === s.id) armed = true;
      });
      s.ready += ((armed ? 1 : 0) - s.ready) * 0.45;
    }
  }

  /** Parmak ucu tele yaklaştıkça tel hafifçe parlar: nişan almak kolaylaşır. */
  private updateProximity(visible: TrackedHand[]): void {
    const reach = Math.max(28, Math.min(this.layout.width, this.layout.height) * 0.06);
    for (const s of this.strings) {
      let best = Infinity;
      for (const h of visible) {
        for (const tip of PLUCK_TIPS) best = Math.min(best, distToSegment(h.pts[tip], s.a, s.b));
      }
      const target = best < reach ? 1 - best / reach : 0;
      s.proximity += (target - s.proximity) * 0.4;
    }
  }

  private detectPlucks(hand: TrackedHand, now: number, canPluck: boolean): void {
    const prev = hand.prevPts!;
    const cur = hand.pts;
    const maxJump = Math.max(this.layout.width, this.layout.height) * 0.3;
    const fixed = this.controller !== null;
    const deadzone = fixed ? FIXED_SIDE_DEADZONE : SIDE_DEADZONE;
    const minS = fixed ? -0.06 : 0.03;
    const maxS = fixed ? 1.06 : 0.97;
    const minDim = Math.min(this.layout.width, this.layout.height);

    for (const s of this.strings) {
      if (s.dying !== null || s.grabbedEnds.size) continue;
      let map = this.sides.get(s.id);
      if (!map) {
        map = new Map();
        this.sides.set(s.id, map);
      }
      for (const tip of this.aimed || this.controller?.needsDepth ? AIM_TIPS : PLUCK_TIPS) {
        const p0 = prev[tip];
        const p1 = cur[tip];
        const key = `${hand.id}:${tip}`;
        const { dist, s: along } = sideOf(p1, s.a, s.b);
        let side = dist > deadzone ? 1 : dist < -deadzone ? -1 : 0;
        const before = map.get(key);
        const predKey = `${key}:${s.id}`;
        let crossPoint = p1;

        if (side !== 0 && before !== undefined && before !== side) {
          // Gerçek geçiş. Az önce öngörüyle çalınmış ve parmak geri döndüyse sessiz düzeltme.
          const predAt = this.predicted.get(predKey);
          if (predAt !== undefined) {
            this.predicted.delete(predKey);
            if (now - predAt < PREDICT_UNDO_MS) {
              map.set(key, side);
              continue;
            }
          }
        } else if (before !== undefined && (side === 0 || side === before)) {
          // Öngörülen geçiş gerçekleşti: kaydı temizle.
          if (side === before) this.predicted.delete(predKey);
          // Henüz geçmedi: bir sonraki karede geçecek mi?
          const vx = p1.x - p0.x;
          const vy = p1.y - p0.y;
          const speed = Math.hypot(vx, vy) / Math.max(0.001, hand.dt);
          if (!canPluck || speed < PREDICT_MIN_SPEED * minDim) continue;
          const ahead = { x: p1.x + vx * PREDICT_FACTOR, y: p1.y + vy * PREDICT_FACTOR };
          const pd = sideOf(ahead, s.a, s.b).dist;
          const pside = pd > deadzone ? 1 : pd < -deadzone ? -1 : 0;
          if (pside === 0 || pside === before) continue;
          side = pside;
          crossPoint = ahead;
          this.predicted.set(predKey, now);
        } else {
          if (side !== 0) map.set(key, side);
          continue;
        }
        map.set(key, side);
        if (!canPluck) continue;

        const jump = Math.hypot(crossPoint.x - p0.x, crossPoint.y - p0.y);
        if (jump > maxJump) continue;
        // Geçiş noktası telin üzerinde mi? (önceki ve şimdiki izdüşümün ortalaması)
        const along0 = sideOf(p0, s.a, s.b).s;
        const along1 = crossPoint === p1 ? along : sideOf(crossPoint, s.a, s.b).s;
        const crossAt = (along1 + along0) / 2;
        // Uç kapaklarının hemen yanı sayılmaz: orada genelde teli tutan el durur.
        if (crossAt < minS || crossAt > maxS) continue;
        if (distToSegment({ x: (p0.x + crossPoint.x) / 2, y: (p0.y + crossPoint.y) / 2 }, s.a, s.b) > jump + 20) continue;

        const last = this.lastPluckAt.get(s.id) ?? 0;
        if (now - last < PLUCK_COOLDOWN_MS) continue;
        // Hız gerçek harekete göre (öngörülen nokta değil).
        const speedPx = Math.hypot(p1.x - p0.x, p1.y - p0.y) / Math.max(0.001, hand.dt);
        if (this.controller?.allowPluck && !this.controller.allowPluck(this, s, hand, now)) continue;
        if (this.aimed) {
          // Yalnızca nişan alınmış tel çalar; çalınca nişan tüketilir.
          const aim = this.aims.get(key);
          if (!aim || !aim.armed || aim.stringId !== s.id) continue;
          this.aims.delete(key);
        }
        // Aynı el aynı yönde kısa sürede ikinci kez (örn. işaret + orta parmak) çalmasın.
        const handKey = `${hand.id}:${s.id}`;
        const prevHit = this.handPluck.get(handKey);
        if (prevHit && prevHit.dir === side && now - prevHit.t < SAME_HAND_REPLUCK_MS) continue;
        this.handPluck.set(handKey, { t: now, dir: side });

        const speed = speedPx;
        const ref = Math.min(this.layout.width, this.layout.height) * 1.6;
        const velocity = Math.min(1, Math.max(0.12, speed / ref));
        const at = Math.min(0.97, Math.max(0.03, crossAt));
        const contact = {
          x: s.a.x + (s.b.x - s.a.x) * at,
          y: s.a.y + (s.b.y - s.a.y) * at,
        };
        this.pluckString(s, at, velocity, side, contact, { x: p1.x - p0.x, y: p1.y - p0.y });
      }
    }
  }

  private pluckString(
    s: HarpString,
    at: number,
    velocity: number,
    dir: number,
    contact: Point,
    motion?: Point,
    programmatic = false,
  ): void {
    const now = performance.now();
    this.lastPluckAt.set(s.id, now);
    const amp = Math.min(44, 7 + velocity * 40) * Math.min(1, s.length / 260);
    s.pluck(at, amp, dir, 0.35 + 0.65 * velocity, now);
    this.audio.pluck({ midi: s.midi, velocity, pan: this.panAt(contact.x), position: at });
    const count = 8 + Math.round(velocity * 26);
    if (motion && (motion.x || motion.y)) {
      this.sparks.emit(contact.x, contact.y, count, { hue: s.hue, speed: 180 + velocity * 260, dirX: motion.x, dirY: motion.y, spread: 1.6 });
    } else {
      this.sparks.emit(contact.x, contact.y, count, { hue: s.hue, speed: 160 + velocity * 200 });
    }
    this.controller?.onPluck?.(this, s, velocity, now, programmatic);
  }

  private panAt(x: number): number {
    return Math.max(-1, Math.min(1, (x / this.layout.width) * 2 - 1)) * 0.8;
  }

  // ---------------------------------------------------------------- çizim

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

  private render(now: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.video.readyState >= 2) {
      drawVideo(ctx, this.video, L, this.settings.dimVideo ? 0.45 : 0.08);
    } else {
      ctx.fillStyle = "#05060f";
      ctx.fillRect(0, 0, L.width, L.height);
    }

    // Hangi uç tutulabilir? (çimdik yapmadan önce ipucu)
    const hoverEnds: { p: Point; hue: number; s: HarpString }[] = [];
    for (const hand of this.hands.hands) {
      if (this.controller || !hand.visible || this.isEngaged(hand.id) || hand.pinchStrength < 0.35) continue;
      const near = this.nearestEndpoint(hand.pinchPoint);
      if (near) hoverEnds.push({ p: near.string[near.end], hue: near.string.hue, s: near.string });
    }

    this.controller?.drawBack?.(ctx, this, now);
    const fixed = this.controller !== null;
    for (const s of this.strings) {
      const grabbed = s.grabbedEnds.size > 0;
      drawString(ctx, s, now, {
        showNote: !fixed && this.settings.showNotes,
        hover: grabbed || hoverEnds.some((h) => h.s === s),
        ticks: !fixed,
      });
    }
    for (const h of hoverEnds) drawGrabHint(ctx, h.p, now, h.hue);

    if (this.creation) {
      const ha = this.handById(this.creation.a);
      const hb = this.handById(this.creation.b);
      if (ha && hb) {
        const p1 = ha.pinchPoint;
        const p2 = hb.pinchPoint;
        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const valid = len >= this.minLength();
        const midi = this.midiFor(len);
        drawPreview(ctx, p1, p2, now, valid ? noteName(midi) : "Çok kısa", midiToHue(midi), valid);
        if (valid && Math.random() < 0.5) {
          const p = Math.random() < 0.5 ? p1 : p2;
          this.sparks.emit(p.x, p.y, 2, { hue: midiToHue(midi) + 60, speed: 90 });
        }
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    this.sparks.draw(ctx);
    ctx.restore();
    this.controller?.drawFront?.(ctx, this, now);

    for (const hand of this.hands.hands) drawHand(ctx, hand, this.settings.showSkeleton, this.isEngaged(hand.id));
    if (this.controller instanceof DepthHarpMode) {
      this.controller.drawHandLabels(ctx, this, this.hands.hands);
    } else if (this.settings.depthMode && !this.depth.calibrating) {
      for (const hand of this.hands.hands) {
        if (!hand.visible) continue;
        drawDepthCursor(ctx, hand.pts[8], this.depth.progress(hand), this.depth.isInside(hand), now);
      }
    }
    if (this.aimed) {
      this.aims.forEach((aim, key) => {
        const hand = this.handById(Number(key.split(":")[0]));
        const s = this.strings.find((x) => x.id === aim.stringId);
        if (!hand || !hand.visible || !s || (!aim.armed && aim.dwell < 15)) return;
        drawAim(ctx, hand.pts[8], aim.dwell / AIM_DWELL_MS, aim.armed, s.hue, now);
      });
    }
  }

  private warmAudio(): void {
    // Önce ekrandaki teller, sonra serbest modun gamı.
    const notes: number[] = [];
    for (const s of this.strings) if (!notes.includes(s.midi)) notes.push(s.midi);
    const { scale, root } = this.settings;
    const steps = SCALES[scale].steps;
    for (let m = 40; m <= 90; m++) if (steps.includes((((m - root) % 12) + 12) % 12) && !notes.includes(m)) notes.push(m);
    this.audio.warm(notes);
  }

  private pushStatus(force: boolean, now = performance.now()): void {
    if (!force && now - this.lastStatusAt < 250) return;
    this.lastStatusAt = now;
    const status: EngineStatus = {
      stringCount: this.strings.filter((s) => s.dying === null).length,
      handsVisible: this.hands.hands.filter((h) => h.visible).length,
      noHands: now - this.lastHandSeenAt > 3500,
      canUndo: !this.controller && this.undoStack.length > 0,
      fps: Math.round(this.fpsAvg),
      lowPower: this.lowPower,
      mode: this.settings.mode,
      ...(this.controller?.status?.(now) ?? {}),
      ...(this.depthActive ? { depth: this.depth.status() } : {}),
    };
    const key = JSON.stringify({ ...status, fps: Math.round(status.fps / 5) });
    if (key === this.statusKey && !force) return;
    this.statusKey = key;
    this.onStatus(status);
  }
}

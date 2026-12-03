/**
 * Air Piano motoru: kamera + el takibi + basma algılama + klavye + ses + çizim.
 *
 * Akış:
 *  1. Kalibrasyon: kullanıcı ellerini "teslim olur gibi" kaldırır ve bir an
 *     tutar. Parmakların rahat duruşu ve parmaklar arası mesafe ölçülür;
 *     "Otomatik" klavye genişliği buna göre seçilir (her parmak ayrı tuşa).
 *  2. Çalma: parmak ucunun altındaki tuş, o parmak bükülünce çalar; parmak
 *     düzelince bırakılır (pedal açıksa çınlamaya devam eder).
 *  3. Eğitim: düşen notalar (lesson.ts).
 */

import { HandSet, HAND_CONNECTIONS, type TrackedHand, type ViewMapping } from "@/components/air-harp/engine/hands";
import { Sparks } from "@/components/air-harp/engine/particles";
import { computeLayout, drawLabel, drawVideo, type Layout } from "@/components/air-harp/engine/renderer";
import { noteName } from "@/components/air-harp/engine/scale";
import { getSong, SONGS } from "@/components/air-harp/engine/songs";
import type { HandTracker } from "@/components/air-harp/engine/tracker";
import { buildKeyboard, isBlack, keyAt, keyByMidi, octavesForFingerGap, overKeys, padRangeToWhites, rangePlacing, rangeForNotes, whitesForFingerGap, rangeForOctaves, type KeyboardLayout, type PianoKey } from "./keyboard";
import { FallingLesson, LEAD_IN, type Judgement, type LearnStyle, type LessonStatus } from "./lesson";
import type { PianoAudio } from "./piano-audio";
import { FINGERS, PressDetector, type PressEvent } from "./press";

export type PianoMode = "free" | "learn";
export type OctaveSetting = "auto" | 1 | 2 | 3 | 4;
/** Klavyenin dikey yeri. Oto: kalibrasyonda parmak uçlarının hizası. */
export type KeyboardPos = "auto" | "high" | "mid" | "low";
const POS_FRAC: Record<Exclude<KeyboardPos, "auto" | "low">, number> = { high: 0.3, mid: 0.46 };

export interface PianoSettings {
  mode: PianoMode;
  octaves: OctaveSetting;
  /** Oktav kaydırma (−2..+2) */
  shift: number;
  kbPos: KeyboardPos;
  showBlack: boolean;
  sustain: boolean;
  /** 0..1 — ne kadar bükmek gerektiği */
  sensitivity: number;
  thumb: boolean;
  showSkeleton: boolean;
  showNotes: boolean;
  dimVideo: boolean;
  songId: string;
  learnStyle: LearnStyle;
  speed: number;
}

export interface PianoStatus {
  handsVisible: number;
  noHands: boolean;
  calibrating: boolean;
  calibProgress: number;
  octaves: number;
  range: { lo: number; hi: number };
  fps: number;
  lowPower: boolean;
  /** El kameraya çok yakın: bilek kadraj dışında (algılama zorlaşır). */
  tooClose: boolean;
  lesson?: LessonStatus;
}

/** Parmak renkleri: baş, işaret, orta, yüzük, serçe */
export const FINGER_HUES = [8, 42, 150, 200, 285];

const CALIB_FRAMES = 36;
/** Kalibrasyon en az bu kadar sürer: yönerge okunabilsin, duruş otursun. */
const CALIB_MIN_MS = 1500;
const CALIB_STILL = 0.3;

interface ActiveNote {
  midi: number;
  voice: number;
  hue: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  hue: number;
  at: number;
}

export function pcHue(midi: number): number {
  return ((((midi % 12) + 12) % 12) * 30 + 200) % 360;
}

export class PianoEngine {
  private readonly ctx: CanvasRenderingContext2D;
  private layout: Layout;
  private dpr = 1;
  private readonly hands = new HandSet();
  private readonly sparks = new Sparks();
  private readonly detector = new PressDetector();
  private kb: KeyboardLayout;
  private autoOctaves = 3;

  private calibrating = true;
  private calibSamples: number[] = [];
  private calibStartedAt = 0;
  private calibTips: number[] = [];
  /** Kalibrasyonda ölçülen parmak ucu yüksekliği (ekran yüksekliğine oranı) */
  private tipFrac: number | null = null;
  /**
   * Oto konumda klavyenin bağlı olduğu parmak ucu hizası (piksel). Eller
   * yukarı/aşağı kayınca klavye yumuşakça izler: tuşlar hep parmakların altında.
   */
  private tipLine: number | null = null;
  private followSince = 0;
  private following = false;
  private lastHintAt = 0;
  private lastInteractAt = 0;
  private calibWrist = new Map<number, { x: number; y: number; t: number }>();

  /** "elId:parmak" → çalan nota */
  private active = new Map<string, ActiveNote>();
  /** midi → basılı sayısı + renk */
  private down = new Map<number, { count: number; hue: number; at: number }>();
  /** Son basılan tuşlar: ışık sütunu için */
  private flashes: { midi: number; hue: number; at: number; v: number }[] = [];
  private popups: Popup[] = [];
  private demoOff: { at: number; voice: number; midi: number }[] = [];

  private lesson: FallingLesson | null = null;

  private raf = 0;
  private running = false;
  private lastVideoTime = -1;
  private lastFrameAt = 0;
  private lastHandSeenAt = 0;
  /** Bileğin kadraj dışında kaldığı an (0 = görünüyor) */
  private wristOutSince = 0;
  /** Kalibrasyonda ölçülen komşu parmak uçları arası (px); 0 = bilinmiyor */
  private fingerGap = 0;
  /** Kalibrasyonda ellerin parmak ucu x konumları (ekran, soldan sağa) */
  private calibHands: number[][] = [];
  private fpsAvg = 60;
  private slowSince = 0;
  private lowPower = false;
  private lastStatusAt = 0;
  private statusKey = "";

  settings: PianoSettings = {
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
  };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
    private readonly tracker: HandTracker,
    private readonly audio: PianoAudio,
    private readonly onStatus: (s: PianoStatus) => void,
  ) {
    const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
    if (!ctx) throw new Error("Canvas 2D desteklenmiyor");
    this.ctx = ctx;
    this.layout = computeLayout(1, 1, video.videoWidth, video.videoHeight);
    this.kb = buildKeyboard(48, 84, 1, 1, { showBlack: false });
    this.resize();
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
    this.releaseAll();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, this.lowPower ? 1 : 2);
    if (this.tipLine !== null && this.layout.height > 0) this.tipLine *= h / this.layout.height;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.layout = computeLayout(w, h, this.video.videoWidth, this.video.videoHeight);
    this.hands.remap(this.view());
    this.rebuildKeyboard();
  }

  updateSettings(patch: Partial<PianoSettings>): void {
    const prev = this.settings;
    this.settings = { ...prev, ...patch };
    const s = this.settings;
    this.detector.sensitivity = s.sensitivity;
    this.detector.thumb = s.thumb;
    this.audio.setSustain(s.sustain);
    if (s.mode !== prev.mode || s.songId !== prev.songId || s.learnStyle !== prev.learnStyle) this.resetLesson();
    if (this.lesson) this.lesson.speed = s.speed;
    this.rebuildKeyboard();
    this.pushStatus(true);
  }

  /** Kalibrasyonu yeniden başlat (otomatik klavye genişliği de yenilenir). */
  recalibrate(): void {
    this.calibrating = true;
    this.calibSamples = [];
    this.calibTips = [];
    this.calibWrist.clear();
    this.detector.reset();
    this.releaseAll();
    this.pushStatus(true);
  }

  skipCalibration(): void {
    this.calibrating = false;
    // Ölçüm yok: ortadan başla, klavye ellerin yüksekliğine kendisi kayar.
    if (this.tipLine === null) this.tipLine = this.layout.height * 0.5;
    this.rebuildKeyboard();
    this.pushStatus(true);
  }

  restartLesson(): void {
    this.resetLesson();
    this.pushStatus(true);
  }

  toggleDemo(): void {
    if (this.settings.mode !== "learn") return;
    const wasDemo = this.lesson?.demo;
    this.resetLesson();
    if (this.lesson && !wasDemo) {
      this.lesson.demo = true;
      this.lesson.time = -1;
    }
    this.pushStatus(true);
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

  private resetLesson(): void {
    this.releaseAll();
    this.lesson = null;
    if (this.settings.mode === "learn") {
      const song = getSong(this.settings.songId) ?? SONGS[0];
      this.lesson = new FallingLesson(song, this.settings.learnStyle);
      this.lesson.speed = this.settings.speed;
    }
    this.rebuildKeyboard();
  }

  private releaseAll(): void {
    this.active.forEach((a) => this.audio.noteOff(a.voice));
    this.active.clear();
    this.down.clear();
    for (const d of this.demoOff) this.audio.noteOff(d.voice);
    this.demoOff = [];
  }

  /** Şu an geçerli oktav sayısı. */
  private get octaves(): number {
    return this.settings.octaves === "auto" ? this.autoOctaves : this.settings.octaves;
  }

  private rebuildKeyboard(): void {
    const L = this.layout;
    let range = rangeForOctaves(this.octaves, this.settings.shift);
    let showBlack = this.settings.showBlack;
    if (this.lesson) {
      const midis = this.lesson.notes.map((n) => n.midi);
      range = rangeForNotes(midis);
      // Tuşlar parmak aralığına uysun: gerekirse iki yandan tuş ekle.
      // Şarkının kendi aralığından başlanır, gereksiz boş oktav eklenmez.
      if (this.fingerGap > 0) {
        const want = whitesForFingerGap(L.width, this.fingerGap);
        const placed = this.placeSong(Math.min(...midis), Math.max(...midis), want);
        const tight = placed ?? padRangeToWhites(Math.min(...midis), Math.max(...midis), want);
        if (placed || tight.hi - tight.lo >= range.hi - range.lo) range = tight;
      }
      if (midis.some(isBlack)) showBlack = true;
    }
    const minTop = this.lesson ? L.height * 0.3 : undefined;
    this.kb = this.anchored()
      ? buildKeyboard(range.lo, range.hi, L.width, L.height, { showBlack, bottomInset: 6, tipLine: this.tipLine!, minTop })
      : buildKeyboard(range.lo, range.hi, L.width, L.height, { showBlack, bottomInset: 6, top: this.keyboardTop() });
    this.audio.range = { lo: this.kb.lo, hi: this.kb.hi };
  }

  /**
   * Şarkıyı ellerin altına yerleştir: iki elin arasındaki boşluğa düşen
   * notalar el çevirmeyi gerektirir. Kısa aralıklı şarkı (≤ 6 beyaz tuş) sağ
   * elin parmaklarının tam altına gelir, el kaydırmadan çalınır. Daha geniş
   * şarkılar iki elin ortasına ortalanır.
   */
  private placeSong(lo: number, hi: number, whites: number): { lo: number; hi: number } | null {
    if (!this.calibHands.length) return null;
    const L = this.layout;
    const margin = Math.max(8, L.width * 0.015);
    const whiteW = (L.width - margin * 2) / whites;
    let songWhites = 0;
    for (let m = lo; m <= hi; m++) if (!isBlack(m)) songWhites++;
    const right = this.calibHands[this.calibHands.length - 1];
    let targetX: number;
    if (songWhites <= 6) {
      // Sağ elin içteki (sol) parmağından başla
      targetX = Math.min(...right);
    } else {
      const all = this.calibHands.flat();
      const mid = (Math.min(...all) + Math.max(...all)) / 2;
      targetX = mid - (songWhites * whiteW) / 2;
    }
    return rangePlacing(lo, hi, whites, Math.floor((targetX - margin) / whiteW));
  }

  /**
   * Oto konum: klavye parmak uçlarına bağlı. Parmak uçları tuşların üst
   * kısmına oturur; basmak için parmak gerçekten tuşun üstünde olmalı.
   * Avuç ve bilek klavyenin altında, kadrajda kalır.
   */
  private anchored(): boolean {
    return this.settings.kbPos === "auto" && this.tipLine !== null;
  }

  /** Elle seçilmiş konumlar (Yukarı / Orta / Aşağı) ya da henüz ölçülmemiş oto. */
  private keyboardTop(): number | undefined {
    const H = this.layout.height;
    const pos = this.settings.kbPos;
    if (pos === "low") return undefined;
    const top = pos === "auto" ? H * POS_FRAC.mid : H * POS_FRAC[pos];
    return this.lesson ? Math.max(top, H * 0.3) : top;
  }

  /**
   * Klavye ellerin yüksekliğini izler. Dinlenen (bükülmemiş) işaret, orta ve
   * yüzük parmak uçlarının ortalaması, klavyenin bağlı olduğu hizadan belirgin
   * biçimde ayrılırsa klavye yumuşakça oraya kayar. Basılı parmak varken durur.
   */
  private followHands(now: number, dt: number): void {
    if (!this.anchored()) return;
    let sum = 0;
    let n = 0;
    let busy = false;
    for (const h of this.hands.hands) {
      if (!h.visible) continue;
      for (const i of [1, 2, 3]) {
        const v = this.detector.view(h.id, i);
        if (v?.pressed) busy = true;
        if (!v || v.score > 0.3) continue;
        sum += h.pts[FINGERS[i].tip].y;
        n++;
      }
    }
    if (!n || busy) {
      this.followSince = 0;
      return;
    }
    const target = sum / n;
    const diff = target - this.tipLine!;
    const kbH = this.kb.height;
    if (!this.following) {
      if (Math.abs(diff) < kbH * 0.16) {
        this.followSince = 0;
        return;
      }
      if (!this.followSince) this.followSince = now;
      if (now - this.followSince < 500) return;
      this.following = true;
    }
    if (Math.abs(diff) < kbH * 0.03) {
      this.following = false;
      this.followSince = 0;
      return;
    }
    this.tipLine! += diff * Math.min(1, dt / 0.35);
    this.rebuildKeyboard();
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
        this.hands.update(res.landmarks ?? [], now, this.view());
        this.interact(now);
      } catch {
        /* tek karelik takip hatası döngüyü durdurmasın */
      }
    }

    if (this.lesson && !this.calibrating) {
      const wasFinished = this.lesson.finished;
      for (const n of this.lesson.tick(dt)) this.demoPlay(n.midi, n.dur, now);
      if (this.lesson.finished !== wasFinished) this.pushStatus(true);
    }
    // Dinle modunda süresi dolan notaları bırak.
    this.demoOff = this.demoOff.filter((d) => {
      if (now < d.at) return true;
      this.audio.noteOff(d.voice);
      this.keyUp(d.midi);
      return false;
    });

    this.sparks.update(dt);
    this.render(now);
    this.pushStatus(false, now);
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
    const wristOut = visible.some((h) => h.norm[0].y > 0.97 || h.norm[0].x < 0.01 || h.norm[0].x > 0.99);
    if (!wristOut) this.wristOutSince = 0;
    else if (!this.wristOutSince) this.wristOutSince = now;
    const L = this.layout;

    if (this.calibrating) {
      this.calibrate(visible, now);
      // Taban değerler kalibrasyonda da öğrenilsin; olaylar yok sayılır.
      this.detector.update(this.hands.hands, now, L.videoW, L.videoH);
      return;
    }
    const events = this.detector.update(this.hands.hands, now, L.videoW, L.videoH);
    for (const e of events) this.handle(e, now);
    this.followHands(now, Math.min(0.1, (now - this.lastInteractAt) / 1000));
    this.lastInteractAt = now;
  }

  private calibrate(visible: TrackedHand[], now: number): void {
    for (const h of visible) {
      const w = h.norm[0];
      const prev = this.calibWrist.get(h.id);
      this.calibWrist.set(h.id, { x: w.x, y: w.y, t: now });
      if (!prev) continue;
      const sp = Math.hypot(w.x - prev.x, w.y - prev.y) / Math.max(0.001, (now - prev.t) / 1000);
      if (sp > CALIB_STILL) continue;
      // Komşu parmak uçları arası ortalama yatay mesafe (işaret → serçe / 3)
      const gap = Math.abs(h.pts[8].x - h.pts[20].x) / 3;
      if (gap > 4) {
        if (!this.calibSamples.length) this.calibStartedAt = now;
        this.calibSamples.push(gap);
        // İşaret, orta, yüzük parmak uçlarının ortalama yüksekliği
        this.calibTips.push((h.pts[8].y + h.pts[12].y + h.pts[16].y) / 3);
      }
    }
    if (this.calibSamples.length >= CALIB_FRAMES && now - this.calibStartedAt >= CALIB_MIN_MS) {
      const sorted = [...this.calibSamples].sort((a, b) => a - b);
      const gap = sorted[Math.floor(sorted.length / 2)];
      this.autoOctaves = octavesForFingerGap(this.layout.width, gap);
      this.fingerGap = gap;
      const tips = [...this.calibTips].sort((a, b) => a - b);
      this.tipFrac = tips[Math.floor(tips.length / 2)] / Math.max(1, this.layout.height);
      this.tipLine = tips[Math.floor(tips.length / 2)];
      // Ellerin son duruşu: dinlenen parmak uçlarının x konumları
      this.calibHands = visible
        .map((h) => FINGERS.map((def, i) => (i === 0 && !this.settings.thumb ? null : h.pts[def.tip].x)).filter((x): x is number => x !== null))
        .filter((xs) => xs.length > 0)
        .sort((a, b) => a[0] + a[a.length - 1] - (b[0] + b[b.length - 1]));
      this.calibrating = false;
      this.rebuildKeyboard();
      this.pushStatus(true);
    }
  }

  private handle(e: PressEvent, now: number): void {
    const id = `${e.handId}:${e.finger}`;
    if (e.type === "up") {
      const a = this.active.get(id);
      if (!a) return;
      this.active.delete(id);
      if (e.cancel) this.audio.cancel(a.voice);
      else this.audio.noteOff(a.voice);
      this.keyUp(a.midi);
      return;
    }
    const key = keyAt(this.kb, e.x, this.anchored() ? e.y : undefined);
    if (!key) return;
    // Gerçek piyano gibi: parmak tuşun üstünde değilse ses yok.
    if (this.anchored() && !overKeys(this.kb, e.y)) {
      if (now - this.lastHintAt > 1800) {
        this.lastHintAt = now;
        this.popups.push({ x: e.x, y: Math.max(40, e.y - 28), text: "Tuşun üstünde bas", hue: 200, at: now });
      }
      return;
    }
    const hue = FINGER_HUES[e.finger];
    const voice = this.audio.noteOn(key.midi, e.velocity);
    const old = this.active.get(id);
    if (old) {
      this.audio.noteOff(old.voice);
      this.keyUp(old.midi);
    }
    this.active.set(id, { midi: key.midi, voice, hue });
    this.keyDown(key, hue, e.velocity, now);

    if (this.lesson) {
      const j = this.lesson.press(key.midi);
      if (j) this.judge(j, key, now);
      this.pushStatus(true);
    }
  }

  private keyDown(key: PianoKey, hue: number, velocity: number, now: number): void {
    const d = this.down.get(key.midi);
    this.down.set(key.midi, { count: (d?.count ?? 0) + 1, hue, at: now });
    this.flashes.push({ midi: key.midi, hue, at: now, v: velocity });
    if (this.flashes.length > 24) this.flashes.shift();
    const cx = key.x + key.w / 2;
    this.sparks.emit(cx, this.kb.top, 10 + Math.round(velocity * 18), { hue, speed: 160 + velocity * 220, dirX: 0, dirY: -1, spread: 1.2 });
  }

  private keyUp(midi: number): void {
    const d = this.down.get(midi);
    if (!d) return;
    if (d.count <= 1) this.down.delete(midi);
    else d.count--;
  }

  private demoPlay(midi: number, dur: number, now: number): void {
    const key = keyByMidi(this.kb, midi);
    if (!key) return;
    const voice = this.audio.noteOn(midi, 0.62);
    const hue = pcHue(midi);
    this.keyDown(key, hue, 0.6, now);
    this.demoOff.push({ at: now + (dur / Math.max(0.1, this.settings.speed)) * 1000, voice, midi });
  }

  private judge(j: Judgement, key: PianoKey, now: number): void {
    const text = { perfect: "Mükemmel!", good: "İyi", miss: "Kaçtı", wrong: "" }[j];
    if (!text) return;
    const hue = j === "perfect" ? 140 : j === "good" ? 50 : 0;
    this.popups.push({ x: key.x + key.w / 2, y: this.kb.top - 30, text, hue, at: now });
    if (this.popups.length > 8) this.popups.shift();
  }

  // ---------------------------------------------------------------- çizim

  private render(now: number): void {
    const ctx = this.ctx;
    const L = this.layout;
    const kb = this.kb;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.video.readyState >= 2) drawVideo(ctx, this.video, L, this.settings.dimVideo ? 0.5 : 0.15);
    else {
      ctx.fillStyle = "#05060f";
      ctx.fillRect(0, 0, L.width, L.height);
    }

    this.drawLanes(ctx);
    if (this.lesson) this.drawFalling(ctx, now);
    this.drawBeams(ctx, now);
    this.drawKeyboard(ctx, now);
    this.drawFingerMarkers(ctx);

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    this.sparks.draw(ctx);
    ctx.restore();

    for (const h of this.hands.hands) this.drawHand(ctx, h);
    this.drawPopups(ctx, now);
    if (this.lesson) this.drawCountdown(ctx);
    void kb;
  }

  /** Tuş şeritleri: hangi parmağın hangi tuşa düştüğünü görmeyi kolaylaştırır. */
  private drawLanes(ctx: CanvasRenderingContext2D): void {
    const kb = this.kb;
    ctx.save();
    for (const k of kb.keys) {
      if (k.black) {
        ctx.fillStyle = "rgba(0,0,0,0.16)";
        ctx.fillRect(k.x, 0, k.w, kb.top);
      }
    }
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const k of kb.keys) {
      if (k.black) continue;
      ctx.moveTo(Math.round(k.x) + 0.5, 0);
      ctx.lineTo(Math.round(k.x) + 0.5, kb.top);
      // Do tuşlarında oktav çizgisi biraz daha belirgin
    }
    ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.beginPath();
    for (const k of kb.keys) {
      if (k.black || k.midi % 12 !== 0) continue;
      ctx.moveTo(Math.round(k.x) + 0.5, 0);
      ctx.lineTo(Math.round(k.x) + 0.5, kb.top);
    }
    ctx.stroke();
    ctx.restore();
  }

  /** Basılan tuştan yukarı doğru sönen ışık sütunu. */
  private drawBeams(ctx: CanvasRenderingContext2D, now: number): void {
    const kb = this.kb;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    this.flashes = this.flashes.filter((f) => now - f.at < 700);
    for (const f of this.flashes) {
      const key = keyByMidi(kb, f.midi);
      if (!key) continue;
      const t = (now - f.at) / 700;
      const held = this.down.has(f.midi);
      const a = (held ? 0.45 : 0.45 * (1 - t)) * (0.5 + 0.5 * f.v);
      const h = kb.top * (0.35 + 0.25 * f.v);
      const g = ctx.createLinearGradient(0, kb.top, 0, kb.top - h);
      g.addColorStop(0, `hsla(${f.hue}, 100%, 65%, ${a})`);
      g.addColorStop(1, `hsla(${f.hue}, 100%, 65%, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(key.x + 2, kb.top - h, key.w - 4, h);
    }
    // Basma çizgisi
    const g2 = ctx.createLinearGradient(0, kb.top - 10, 0, kb.top);
    g2.addColorStop(0, "rgba(120,220,255,0)");
    g2.addColorStop(1, "rgba(120,220,255,0.35)");
    ctx.fillStyle = g2;
    ctx.fillRect(kb.x0, kb.top - 10, kb.x1 - kb.x0, 10);
    ctx.restore();
  }

  /**
   * 3 boyutlu klavye: arkada keçeli ray, tuşların üst yüzü ve önde kalınlık
   * (dudak). Basılan tuş aşağı iner, dudağı incelir, komşu tuşlar üzerine
   * gölge düşürür. Parmak büküldükçe altındaki tuş kademeli iner.
   */
  private drawKeyboard(ctx: CanvasRenderingContext2D, now: number): void {
    const kb = this.kb;
    const upcoming = new Map<number, number>();
    if (this.lesson && !this.lesson.demo) {
      for (const n of this.lesson.upcoming(0.7)) {
        const closeness = 1 - Math.max(0, n.start - this.lesson.time) / 0.7;
        upcoming.set(n.midi, Math.max(upcoming.get(n.midi) ?? 0, closeness));
      }
    }
    const hover = this.hoverMap();
    const raised = kb.top + kb.height < this.layout.height - 20;
    const H = kb.height;
    const rail = Math.max(8, H * 0.09);
    const lipRest = Math.max(8, H * 0.13);
    const travel = Math.max(5, H * 0.08);
    const caseH = this.anchored() ? Math.max(10, H * 0.16) : 0;
    const pulse = 0.5 + 0.5 * Math.sin(now / 140);
    const depthOf = (midi: number) => (this.down.has(midi) ? 1 : (hover.get(midi)?.amount ?? 0));

    ctx.save();
    // Yukarıdayken hafif saydam: tuşun arkasındaki parmak görünsün.
    ctx.globalAlpha = this.anchored() ? 0.7 : raised ? 0.84 : 1;

    // Gövde ve altındaki gölge
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = "#0b0c12";
    roundRectAll(ctx, kb.x0 - 5, kb.top - rail, kb.x1 - kb.x0 + 10, H + rail + 5 + caseH, 8);
    ctx.fill();
    ctx.restore();
    // Ön gövde (kapak): cilalı koyu ahşap, üstünde ışık çizgisi
    if (caseH) {
      const cy = kb.top + H + 2;
      const cg = ctx.createLinearGradient(0, cy, 0, cy + caseH);
      cg.addColorStop(0, "#2b2f3d");
      cg.addColorStop(0.18, "#161821");
      cg.addColorStop(1, "#07080c");
      ctx.fillStyle = cg;
      roundRectBottom(ctx, kb.x0 - 5, cy, kb.x1 - kb.x0 + 10, caseH, 8);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(kb.x0 - 3, cy + 1, kb.x1 - kb.x0 + 6, 1);
    }
    // Arka ray: koyu cila ve keçe şeridi
    const rg = ctx.createLinearGradient(0, kb.top - rail, 0, kb.top);
    rg.addColorStop(0, "#2a2d39");
    rg.addColorStop(0.55, "#14161e");
    rg.addColorStop(1, "#0a0b10");
    ctx.fillStyle = rg;
    roundRectAll(ctx, kb.x0 - 5, kb.top - rail, kb.x1 - kb.x0 + 10, rail, 6);
    ctx.fill();
    ctx.fillStyle = "rgba(160,30,50,0.85)";
    ctx.fillRect(kb.x0, kb.top - 2.5, kb.x1 - kb.x0, 2.5);
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(kb.x0 - 4, kb.top - rail + 1, kb.x1 - kb.x0 + 8, 1);

    const r = Math.min(6, kb.whiteW * 0.14);
    for (const k of kb.keys) {
      if (k.black) continue;
      const d = this.down.get(k.midi);
      const p = depthOf(k.midi);
      const x = k.x + 0.75;
      const w = k.w - 1.5;
      const lip = lipRest * (1 - 0.65 * p);
      const yTop = kb.top + travel * p;
      const yLip = kb.top + H - lip;
      const faceH = yLip - yTop;

      // Üst yüz
      const g = ctx.createLinearGradient(0, yTop, 0, yLip);
      if (d) {
        g.addColorStop(0, `hsl(${d.hue}, 55%, 46%)`);
        g.addColorStop(0.15, `hsl(${d.hue}, 80%, 64%)`);
        g.addColorStop(1, `hsl(${d.hue}, 85%, 72%)`);
      } else {
        g.addColorStop(0, "#d9dce4");
        g.addColorStop(0.08, "#f3f4f7");
        g.addColorStop(0.9, "#ffffff");
        g.addColorStop(1, "#eceef3");
      }
      ctx.fillStyle = g;
      ctx.fillRect(x, yTop, w, faceH);

      const hov = hover.get(k.midi);
      if (!d && hov && hov.amount > 0.03) {
        ctx.fillStyle = `hsla(${hov.hue}, 90%, 60%, ${0.12 + 0.4 * hov.amount})`;
        ctx.fillRect(x, yTop, w, faceH);
      }
      const up = upcoming.get(k.midi);
      if (up !== undefined && !d) {
        ctx.fillStyle = `hsla(${pcHue(k.midi)}, 90%, 60%, ${0.25 + 0.45 * up * (0.6 + 0.4 * pulse)})`;
        ctx.fillRect(x, yTop, w, faceH);
      }
      // İnen tuşa komşuların ve rayın düşürdüğü gölge
      if (p > 0.02) {
        const sg = ctx.createLinearGradient(0, yTop, 0, yTop + H * 0.2);
        sg.addColorStop(0, `rgba(0,0,0,${0.5 * p})`);
        sg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sg;
        ctx.fillRect(x, yTop, w, H * 0.2);
        const side = Math.max(2, w * 0.1);
        for (const [sx, dir] of [
          [x, 1],
          [x + w, -1],
        ] as const) {
          const hg = ctx.createLinearGradient(sx, 0, sx + side * dir, 0);
          hg.addColorStop(0, `rgba(0,0,0,${0.22 * p})`);
          hg.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = hg;
          ctx.fillRect(Math.min(sx, sx + side * dir), yTop, side, faceH);
        }
      }
      // Ön kenar parlaması
      ctx.fillStyle = d ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.9)";
      ctx.fillRect(x + 1, yLip - 1.5, w - 2, 1.5);

      // Ön yüz (dudak)
      const lg = ctx.createLinearGradient(0, yLip, 0, yLip + lip);
      if (d) {
        lg.addColorStop(0, `hsl(${d.hue}, 60%, 50%)`);
        lg.addColorStop(1, `hsl(${d.hue}, 55%, 36%)`);
      } else {
        lg.addColorStop(0, "#c9ccd6");
        lg.addColorStop(1, "#9a9eac");
      }
      ctx.fillStyle = lg;
      roundRectBottom(ctx, x, yLip, w, lip, r);
      ctx.fill();

      if (this.settings.showNotes && (k.midi % 12 === 0 || kb.whiteW >= 34)) {
        ctx.fillStyle = d ? "#fff" : k.midi % 12 === 0 ? "rgba(20,24,40,0.85)" : "rgba(20,24,40,0.45)";
        ctx.font = `${k.midi % 12 === 0 ? 700 : 600} ${Math.max(9, Math.min(13, kb.whiteW * 0.28))}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(k.midi % 12 === 0 ? noteName(k.midi) : noteName(k.midi).replace(/-?\d+$/, ""), x + w / 2, yLip - 5);
      }
    }

    for (const k of kb.keys) {
      if (!k.black) continue;
      const d = this.down.get(k.midi);
      const p = depthOf(k.midi);
      const bh = kb.blackHeight - travel * 0.5 * p;
      const y = kb.top + travel * 0.6 * p;
      // Gövde (yanlar) ve beyaz tuşlara düşen gölge
      ctx.fillStyle = "rgba(0,0,0,0.35)";
      ctx.fillRect(k.x + k.w * 0.1, y, k.w, bh + H * 0.04);
      const body = ctx.createLinearGradient(k.x, 0, k.x + k.w, 0);
      const base = d ? `hsl(${d.hue}, 65%, 30%)` : "#0c0d12";
      body.addColorStop(0, base);
      body.addColorStop(0.5, d ? `hsl(${d.hue}, 65%, 36%)` : "#1a1c25");
      body.addColorStop(1, base);
      ctx.fillStyle = body;
      roundRectBottom(ctx, k.x, y, k.w, bh, Math.min(4, k.w * 0.15));
      ctx.fill();
      // Üst yüz (içe çekilmiş) ve ön eğim
      const inset = k.w * 0.13;
      const topH = bh * (0.86 - 0.08 * p);
      const tg = ctx.createLinearGradient(0, y, 0, y + topH);
      if (d) {
        tg.addColorStop(0, `hsl(${d.hue}, 80%, 48%)`);
        tg.addColorStop(1, `hsl(${d.hue}, 85%, 60%)`);
      } else {
        tg.addColorStop(0, "#22242f");
        tg.addColorStop(0.85, "#3a3d4b");
        tg.addColorStop(1, "#4a4e5e");
      }
      ctx.fillStyle = tg;
      roundRectBottom(ctx, k.x + inset, y, k.w - inset * 2, topH, Math.min(3, k.w * 0.1));
      ctx.fill();
      const up = upcoming.get(k.midi);
      if (up !== undefined && !d) {
        ctx.fillStyle = `hsla(${pcHue(k.midi)}, 90%, 60%, ${0.3 + 0.5 * up * (0.6 + 0.4 * pulse)})`;
        roundRectBottom(ctx, k.x + inset, y, k.w - inset * 2, topH, Math.min(3, k.w * 0.1));
        ctx.fill();
      }
      ctx.fillStyle = "rgba(255,255,255,0.18)";
      ctx.fillRect(k.x + inset + 1, y + topH - 1.5, k.w - inset * 2 - 2, 1.5);
    }
    ctx.restore();
  }

  /** Basılmamış parmakların bükülme miktarı, üzerinde durdukları tuşa göre. */
  private hoverMap(): Map<number, { amount: number; hue: number }> {
    const map = new Map<number, { amount: number; hue: number }>();
    for (const h of this.hands.hands) {
      if (!h.visible) continue;
      FINGERS.forEach((def, i) => {
        if (i === 0 && !this.settings.thumb) return;
        const v = this.detector.view(h.id, i);
        // Küçük titremeler tuşu oynatmasın.
        if (!v || v.pressed || v.blocked || v.score < 0.2) return;
        const tip = v.aim ?? h.pts[def.tip];
        if (this.anchored() && !overKeys(this.kb, tip.y)) return;
        const key = keyAt(this.kb, tip.x, this.anchored() ? tip.y : undefined);
        if (!key) return;
        const amount = Math.min(0.85, (v.score - 0.2) * 1.06);
        const cur = map.get(key.midi);
        if (!cur || cur.amount < amount) map.set(key.midi, { amount, hue: FINGER_HUES[i] });
      });
    }
    return map;
  }

  /** Her parmağın şu an hangi tuşun üzerinde olduğunu gösteren renkli nokta. */
  private drawFingerMarkers(ctx: CanvasRenderingContext2D): void {
    const kb = this.kb;
    // Klavyeye bağlıyken parmak zaten tuşun üstünde: ayrıca nokta gerekmez.
    if (this.anchored()) return;
    ctx.save();
    for (const h of this.hands.hands) {
      if (!h.visible) continue;
      FINGERS.forEach((def, i) => {
        if (i === 0 && !this.settings.thumb) return;
        const v = this.detector.view(h.id, i);
        if (v?.pressed) return;
        const key = keyAt(kb, h.pts[def.tip].x);
        if (!key) return;
        const cx = key.x + key.w / 2;
        const cy = key.black ? kb.top + kb.blackHeight - 10 : kb.top + kb.height * 0.42;
        ctx.fillStyle = `hsla(${FINGER_HUES[i]}, 95%, 55%, 0.9)`;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(3.5, Math.min(7, key.w * 0.16)), 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  private drawHand(ctx: CanvasRenderingContext2D, hand: TrackedHand): void {
    const pts = hand.pts;
    if (pts.length < 21) return;
    ctx.save();
    ctx.globalAlpha = hand.visible ? 1 : 0.35;
    if (this.settings.showSkeleton) {
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.beginPath();
      for (const [i, j] of HAND_CONNECTIONS) {
        ctx.moveTo(pts[i].x, pts[i].y);
        ctx.lineTo(pts[j].x, pts[j].y);
      }
      ctx.stroke();
    }
    // Parmak uçları: basma ilerlemesi halkası (dolunca basılır).
    FINGERS.forEach((def, i) => {
      if (i === 0 && !this.settings.thumb) return;
      const p = pts[def.tip];
      const v = this.detector.view(hand.id, i);
      const hue = FINGER_HUES[i];
      const r = 9;
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (v?.pressed && !v.blocked) {
        ctx.fillStyle = `hsla(${hue}, 95%, 60%, 0.95)`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (v && v.score > 0.08 && !v.blocked) {
        ctx.strokeStyle = `hsla(${hue}, 95%, 62%, 0.95)`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, v.score));
        ctx.stroke();
      }
      ctx.fillStyle = `hsla(${hue}, 95%, 70%, 0.95)`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
      // Bükülürken hedef: parmağın bükülmeden önceki yeri (basılacak tuş)
      if (v?.aim && !v.blocked && (v.pressed || v.score > 0.15) && Math.hypot(v.aim.x - p.x, v.aim.y - p.y) > 6) {
        const a = v.pressed ? 0.8 : Math.min(0.8, v.score * 0.8);
        ctx.strokeStyle = `hsla(${hue}, 95%, 65%, ${a})`;
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(v.aim.x, v.aim.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(v.aim.x, v.aim.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    ctx.restore();
  }

  /** Düşen notalar. */
  private drawFalling(ctx: CanvasRenderingContext2D, now: number): void {
    const lesson = this.lesson!;
    const kb = this.kb;
    const hitY = kb.top;
    // Klavye yukarıdayken düşüş alanı kısalır: notalar okunabilir hızda kalsın.
    // Üst çubuk (+ dar ekranda ders şeridi) altından başla.
    const top0 = this.layout.width >= 1280 ? 70 : 122;
    const lookahead = Math.max(1.6, Math.min(3.2, (hitY - top0) / 110));
    const pps = (hitY - top0) / lookahead;
    const pulse = 0.5 + 0.5 * Math.sin(now / 130);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top0 - 10, this.layout.width, hitY - top0 + 14);
    ctx.clip();
    for (const n of lesson.notes) {
      const key = keyByMidi(kb, n.midi);
      if (!key) continue;
      const bottom = hitY - (n.start - lesson.time) * pps;
      const top = bottom - Math.max(16, n.dur * pps);
      if (bottom < top0 - 10 || top > hitY + 4) continue;
      if (n.state === "hit" && bottom > hitY + 40) continue;
      const hue = pcHue(n.midi);
      const x = key.x + (key.black ? 1 : 3);
      const w = key.w - (key.black ? 2 : 6);
      const clippedBottom = Math.min(bottom, hitY);
      const h = clippedBottom - top;
      if (h <= 0) continue;
      const waitingHere = lesson.waiting && n.state === "pending" && Math.abs(n.start - lesson.time) < 0.01;
      let alpha = 0.92;
      if (n.state === "hit") alpha = 0.35;
      if (n.state === "missed") alpha = 0.25;
      ctx.globalAlpha = alpha;
      const g = ctx.createLinearGradient(0, top, 0, clippedBottom);
      const sat = n.state === "missed" ? 10 : 90;
      g.addColorStop(0, `hsl(${hue}, ${sat}%, 68%)`);
      g.addColorStop(1, `hsl(${hue}, ${sat}%, 52%)`);
      ctx.fillStyle = g;
      roundRect(ctx, x, top, w, h, Math.min(8, w * 0.3));
      ctx.fill();
      ctx.lineWidth = waitingHere ? 3 + 2 * pulse : 1.5;
      ctx.strokeStyle = waitingHere ? `rgba(255,255,255,${0.7 + 0.3 * pulse})` : `hsla(${hue}, 100%, 85%, 0.9)`;
      ctx.stroke();
      if (h > 20 && w > 18) {
        ctx.globalAlpha = Math.min(1, alpha + 0.1);
        ctx.fillStyle = "#fff";
        ctx.font = `700 ${Math.max(9, Math.min(13, w * 0.32))}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(noteName(n.midi).replace(/-?\d+$/, ""), x + w / 2, clippedBottom - 4);
      }
    }
    ctx.restore();
  }

  private drawPopups(ctx: CanvasRenderingContext2D, now: number): void {
    this.popups = this.popups.filter((p) => now - p.at < 800);
    for (const p of this.popups) {
      const t = (now - p.at) / 800;
      drawLabel(this.ctx, p.x, p.y - t * 36, p.text, p.hue, 1 - t);
    }
    void ctx;
  }

  private drawCountdown(ctx: CanvasRenderingContext2D): void {
    const lesson = this.lesson!;
    if (lesson.time >= 0 || lesson.time < -LEAD_IN) return;
    const n = Math.ceil(-lesson.time);
    const frac = -lesson.time - Math.floor(-lesson.time);
    const L = this.layout;
    ctx.save();
    ctx.globalAlpha = 0.35 + 0.65 * frac;
    ctx.fillStyle = "#fff";
    ctx.font = `800 ${Math.round(Math.min(L.width, L.height) * 0.16)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(n), L.width / 2, this.kb.top * 0.45);
    ctx.restore();
  }

  // ---------------------------------------------------------------- durum

  private pushStatus(force: boolean, now = performance.now()): void {
    if (!force && now - this.lastStatusAt < 250) return;
    this.lastStatusAt = now;
    const status: PianoStatus = {
      handsVisible: this.hands.hands.filter((h) => h.visible).length,
      noHands: now - this.lastHandSeenAt > 3500,
      calibrating: this.calibrating,
      calibProgress: this.calibSamples.length
        ? Math.min(this.calibSamples.length / CALIB_FRAMES, (now - this.calibStartedAt) / CALIB_MIN_MS, 1)
        : 0,
      octaves: this.octaves,
      range: { lo: this.kb.lo, hi: this.kb.hi },
      fps: Math.round(this.fpsAvg),
      lowPower: this.lowPower,
      tooClose: this.wristOutSince > 0 && now - this.wristOutSince > 1500,
      lesson: this.lesson?.status(this.settings.songId),
    };
    const key = JSON.stringify({ ...status, fps: Math.round(status.fps / 5) });
    if (key === this.statusKey && !force) return;
    this.statusKey = key;
    this.onStatus(status);
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Yalnızca alt köşeleri yuvarlak (tuş biçimi). */
function roundRectAll(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function roundRectBottom(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.closePath();
}

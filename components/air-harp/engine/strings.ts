/**
 * Havada asılı teller.
 *
 * Görsel titreşim gerçek bir telin duran dalga modlarıyla hesaplanır:
 *   y(s, t) = Σ bₙ · sin(nπs) · cos(ωₙ t) · e^(−t/τₙ)
 * Tele s₀ noktasından çekilince üçgen biçimli bir başlangıç şekli oluşur;
 * bₙ katsayıları o şeklin Fourier açılımıdır. Bu yüzden tele ortasından
 * vurmak geniş, ucundan vurmak dar/titrek bir dalga üretir — gerçek tel gibi.
 *
 * Gerçek ses frekansları (100–2000 Hz) ekranda görülemez; görsel titreşim
 * yavaşlatılmış ama notaya göre ölçeklenmiş bir frekansla çizilir.
 */

import type { Point } from "./hands";
import { midiToHue } from "./scale";

const MODES = 6;
const MAX_EXCITATIONS = 5;

interface Excitation {
  t0: number;
  /** Mod katsayıları (piksel). */
  b: Float32Array;
}

let nextStringId = 1;

export class HarpString {
  readonly id = nextStringId++;
  a: Point;
  b: Point;
  midi: number;
  readonly createdAt: number;
  /** Son vuruş zamanı ve şiddeti: parlama/renk için. */
  lastPluck = -Infinity;
  lastPluckStrength = 0;
  private excitations: Excitation[] = [];
  /** Tutulan uçlar (sürükleme sırasında). */
  grabbedEnds = new Set<"a" | "b">();
  /** Silinme animasyonu (0..1), null = canlı. */
  dying: number | null = null;
  /** Sabit modlarda renk (verilmezse notadan hesaplanır). */
  hueOverride: number | null = null;
  /** Parmak ucunun tele yakınlığı (0..1): nişan almayı kolaylaştıran parlama. */
  proximity = 0;
  /** Nişan alındı: hafif kaydırmayla çalmaya hazır (0..1, yumuşak geçiş). */
  ready = 0;
  /** Kısa vurgu parlaması (eğitimde doğru/yanlış). */
  flashAt = -Infinity;
  flashHue = 0;
  /** Sabit modlarda telin altında yazan etiket. */
  label: string | null = null;

  constructor(a: Point, b: Point, midi: number, now: number) {
    this.a = { ...a };
    this.b = { ...b };
    this.midi = midi;
    this.createdAt = now;
  }

  get length(): number {
    return Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y);
  }

  get hue(): number {
    return this.hueOverride ?? midiToHue(this.midi);
  }

  flash(hue: number, now: number): void {
    this.flashHue = hue;
    this.flashAt = now;
  }

  /** Görsel temel açısal frekans: pes nota yavaş, tiz nota hızlı salınır. */
  private omega1(): number {
    return 2 * Math.PI * (5 + (this.midi - 36) * 0.18);
  }

  /** s₀ noktasından, `dir` yönünde (+1/−1), `amp` piksel genlikle çek. */
  pluck(s0: number, amp: number, dir: number, strength: number, now: number): void {
    const s = Math.min(0.97, Math.max(0.03, s0));
    const b = new Float32Array(MODES);
    // Üçgen başlangıç şeklinin sinüs serisi katsayıları.
    const k = (2 * amp * dir) / (Math.PI * Math.PI * s * (1 - s));
    for (let n = 1; n <= MODES; n++) b[n - 1] = (k * Math.sin(n * Math.PI * s)) / (n * n);
    this.excitations.push({ t0: now, b });
    if (this.excitations.length > MAX_EXCITATIONS) this.excitations.shift();
    const remaining = this.energyAt(now);
    this.lastPluck = now;
    this.lastPluckStrength = Math.min(1, strength + remaining * 0.5);
  }

  /** Telin s ∈ [0,1] noktasındaki dik sapması (piksel). */
  displacement(s: number, now: number): number {
    if (!this.excitations.length) return 0;
    const w1 = this.omega1();
    let y = 0;
    for (const e of this.excitations) {
      const t = (now - e.t0) / 1000;
      if (t > 4) continue;
      for (let n = 1; n <= MODES; n++) {
        const tau = 1.1 / (1 + 0.45 * (n - 1));
        const env = Math.exp(-t / tau);
        if (env < 0.003) continue;
        y += e.b[n - 1] * Math.sin(n * Math.PI * s) * Math.cos(n * w1 * t) * env;
      }
    }
    return y;
  }

  /** 0..1 arası parlama (vuruştan sonra söner). */
  energyAt(now: number): number {
    const t = (now - this.lastPluck) / 1000;
    if (t < 0) return 0;
    return this.lastPluckStrength * Math.exp(-t / 0.9);
  }

  /** Eski uyarımları temizle (bellek). */
  prune(now: number): void {
    this.excitations = this.excitations.filter((e) => now - e.t0 < 4000);
  }
}

/** p noktasının a→b doğrusuna göre işaretli uzaklığı ve izdüşüm konumu s. */
export function sideOf(p: Point, a: Point, b: Point): { dist: number; s: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const s = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  const cross = (dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.sqrt(len2);
  return { dist: cross, s };
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const { s } = sideOf(p, a, b);
  const t = Math.min(1, Math.max(0, s));
  return Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t));
}

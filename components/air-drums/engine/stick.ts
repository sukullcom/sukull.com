/**
 * Sanal baget ve vuruş algılama.
 *
 * Bageti görüntüden takip etmeyiz: elde kalem olsa da olmasa da elin
 * kendisi takip edilir. Baget, baş parmak ile işaret parmağının kökleri
 * arasından (tutuş noktası) başlar; yönü bilek → orta parmak kökü
 * doğrultusudur, biraz içe (ekranın ortasına) yatırılır. Ucu, avuç boyunun
 * birkaç katı ileridedir. Böylece küçük bir bilek kırılması uçta büyük bir
 * hareket yapar: gerçek bateri gibi bilekten çalınır, vuruş net algılanır.
 *
 * Vuruş = baget ucu bir parçanın üzerindeyken yeterince hızlı aşağı inmesi.
 * Hız avuç boyuna bölünür (avuç/saniye): kameraya yakın ya da uzak durmak
 * eşiği değiştirmez. Kamera gecikmesini biraz telafi etmek için uç, hızına
 * göre birkaç milisaniye ileri tahmin edilir. Bir vuruştan sonra baget
 * yeniden kalkmadan ikinci vuruş olmaz (titreme çift ses üretmesin); kalkış
 * payı küçük tutulur ki hızlı tremolo ve trampet rulosu çalınabilsin.
 */

import type { Point } from "@/components/air-harp/engine/hands";

export type InputMode = "stick" | "finger";

export interface StickPose {
  grip: Point;
  tip: Point;
  /** Birim yön (grip → tip) */
  dir: Point;
  len: number;
  /**
   * 0 = baget ekran düzleminde (tam boy), 1 = kameraya doğru eğik (kısa).
   * Çizimde perspektif için: eğik bagetin ucu kameraya yakın, iri görünür.
   */
  depth?: number;
}

export interface StickOptions {
  mode: InputMode;
  /** Baget boyu (avuç boyu katı) */
  length: number;
  /** İçe yatırma (radyan). Pozitif: ucu ekranın ortasına doğru. */
  tilt: number;
  /** Ekranın yatay ortası (içe yatırma yönü için) */
  centerX: number;
}

export const STICK_LENGTHS = { short: 1.25, medium: 1.7, long: 2.2 } as const;
export type StickLength = keyof typeof STICK_LENGTHS;
export const DEFAULT_TILT = 0.28;

/** Bagetin dikeyden en çok sapabileceği açı (rad): uç hiçbir zaman tutuşun altına inmez. */
export const MAX_LEAN = 1.15;
/** Parmak kökleri genişliği → avuç boyu çarpanı (öne bükülmeyle kısalmayan ölçü). */
const KNUCKLE_TO_PALM = 1.25;

/** Açıyı dikey-yukarı ekseninden ±MAX_LEAN içine sıkıştırır (0 = tam yukarı). */
function clampLean(a: number): number {
  return Math.max(-MAX_LEAN, Math.min(MAX_LEAN, a));
}

/** Yön vektöründen yukarıya göre açı (sağa yatış pozitif). */
function leanOf(x: number, y: number): number {
  return Math.atan2(x, -y);
}

function dirOf(lean: number): Point {
  return { x: Math.sin(lean), y: -Math.cos(lean) };
}

interface RawStick {
  grip: Point;
  /** Bilek → orta parmak kökü (ekranda) */
  axis: number;
  /** Öne bükülmeyle kısalmayan avuç ölçüsü */
  scale: number;
  /** İçe yatırılmış, sıkıştırılmamış açı */
  lean: number;
}

function rawStick(pts: Point[], opts: StickOptions): RawStick {
  const wrist = pts[0];
  const mid = pts[9];
  const ax = mid.x - wrist.x;
  const ay = mid.y - wrist.y;
  const axis = Math.max(1, Math.hypot(ax, ay));
  const knuckles = Math.hypot(pts[17].x - pts[5].x, pts[17].y - pts[5].y);
  const grip = { x: (pts[2].x + pts[5].x) / 2, y: (pts[2].y + pts[5].y) / 2 };
  // El ekranın solundaysa uç sağa (ortaya), sağındaysa sola yatar.
  const side = grip.x < opts.centerX ? 1 : -1;
  return { grip, axis, scale: Math.max(12, axis, knuckles * KNUCKLE_TO_PALM), lean: leanOf(ax, ay) + opts.tilt * side };
}

function fingerPose(pts: Point[]): StickPose {
  const tip = pts[8];
  const base = pts[5];
  const dx = tip.x - base.x;
  const dy = tip.y - base.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  return { grip: base, tip, dir: { x: dx / len, y: dy / len }, len };
}

/**
 * 21 noktalık elden baget konumu (ekran pikseli), tek karelik.
 * Uç her zaman tutuşun üstündedir (yatay ya da ters dönmez).
 */
export function stickPose(pts: Point[], opts: StickOptions): StickPose {
  if (opts.mode === "finger") return fingerPose(pts);
  const r = rawStick(pts, opts);
  const dir = dirOf(clampLean(r.lean));
  const len = Math.max(12, r.axis) * opts.length;
  return { grip: r.grip, tip: { x: r.grip.x + dir.x * len, y: r.grip.y + dir.y * len }, dir, len };
}

interface TrackState {
  lean: number;
  scale: number;
  at: number;
  /** Tutuşun yumuşatılmış dikey hızı (avuç/s, aşağı pozitif) */
  gv: number;
  gy: number;
  /** Bilek kırma payı: 0 dik … 1 tam öne eğik */
  lead: number;
}

/** Bilek kırma: tutuş bu hızın (avuç/s) üstünde inerken baget öne eğilmeye başlar. */
const LEAD_START = 1.2;
/** Bu kadar hız eklenince tam eğik. */
const LEAD_RANGE = 7;
/** Tam eğikte bagetin görünen boyu ne kadar kısalır. */
const LEAD_SHORTEN = 0.4;
/** Eğiklikten geri dönüş süresi (s): baget hemen dikilmez, hafifçe geri kalkar. */
const LEAD_RELEASE = 0.07;

/**
 * Bagetin kareler arası kararlı hâli. Videoda görülen sorunlar için:
 *  - Bilek kameraya doğru bükülünce el ekranda kısalır ve bilek → parmak
 *    yönü gürültüye döner: baget yana savrulur, yatay olur, ters döner.
 *    Burada yön, elin ne kadar "net" göründüğüyle ağırlıklandırılır; el
 *    kısaldıkça eski yön korunur. Açı yukarı bakan bir koni içinde kalır.
 *  - Kısalma ise baget için doğaldır (kameraya doğru eğilen çubuk kısa
 *    görünür, ucu aşağı iner): boy, kararlı avuç ölçüsü × kısalma oranıdır.
 *  - Hız eşiği kararlı avuç ölçüsüne bölünür; kısalan el hızı şişirmez.
 */
export class StickTracker {
  private readonly states = new Map<number, TrackState>();

  forget(id: number): void {
    this.states.delete(id);
  }

  reset(): void {
    this.states.clear();
  }

  /** Bagetin kararlı avuç ölçüsü (px); hız eşiği için. */
  scaleOf(id: number): number | undefined {
    return this.states.get(id)?.scale;
  }

  update(id: number, pts: Point[], opts: StickOptions, now: number): StickPose {
    if (opts.mode === "finger") return fingerPose(pts);
    const r = rawStick(pts, opts);
    let s = this.states.get(id);
    if (!s || now - s.at > 400) {
      s = { lean: clampLean(r.lean), scale: r.scale, at: now, gv: 0, gy: r.grip.y, lead: 0 };
      this.states.set(id, s);
    }
    const dt = Math.max(0.001, Math.min(0.1, (now - s.at) / 1000));
    s.at = now;
    // Bilek kırma (3B): gerçek bagette el biraz inerken bilek kırılır ve baget
    // öne (kameraya / davula) eğilir; uç elden çok daha hızlı iner. Kamera
    // bileği çoğu zaman göremez; elin iniş hızından tahmin edilir. Uç önden
    // gittiği için vuruş da daha erken algılanır.
    const rawGv = (r.grip.y - s.gy) / dt / Math.max(12, s.scale);
    s.gy = r.grip.y;
    s.gv = s.gv * 0.35 + rawGv * 0.65;
    const target = Math.max(0, Math.min(1, (s.gv - LEAD_START) / LEAD_RANGE));
    s.lead = target > s.lead ? target : s.lead + (target - s.lead) * (1 - Math.exp(-dt / LEAD_RELEASE));
    // Avuç ölçüsü yavaş değişir (kameraya yaklaşma/uzaklaşma), titremez.
    s.scale += (r.scale - s.scale) * (1 - Math.exp(-dt * 4));
    // Elin ne kadar kısaldığı: 1 = düz, küçük = kameraya doğru bükük.
    const fore = Math.max(0.3, Math.min(1, r.axis / s.scale));
    // Yön güvenilirliği: kısalmış elde yön ölçümü gürültülüdür.
    const trust = Math.max(0, Math.min(1, (fore - 0.45) / 0.3));
    let d = clampLean(r.lean) - s.lean;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    // Uyarlanır süzgeç: hızlı dönüşte az gecikme, yavaşta titreme yok.
    const cutoff = 2.5 + 3 * Math.abs(d) / dt;
    const alpha = (1 - Math.exp(-dt * 2 * Math.PI * Math.min(30, cutoff))) * trust;
    s.lean = clampLean(s.lean + d * alpha);
    const dir = dirOf(s.lean);
    // El kalkarken baget hafifçe geriye yatar (kurma), tam boyunu gösterir.
    const cock = Math.max(0, Math.min(1, -s.gv / LEAD_RANGE));
    const full = s.scale * opts.length;
    const len = full * fore * (1 - LEAD_SHORTEN * s.lead) * (1 + 0.06 * cock);
    const depth = Math.max(0, Math.min(1, 1 - len / full));
    return { grip: r.grip, tip: { x: r.grip.x + dir.x * len, y: r.grip.y + dir.y * len }, dir, len, depth };
  }
}

// ---------------------------------------------------------------- vuruş

export interface StrikeEvent {
  stickId: number;
  /** Vuruş anındaki (tahmin edilmiş) uç */
  x: number;
  y: number;
  /** 0..1 */
  velocity: number;
  /** Ölçülen tepe hız (avuç/saniye) */
  speed: number;
  pad: string;
}

/** Uç bir parçanın üstünde mi: parçanın kimliği ya da null. */
export type PadLookup = (p: Point) => string | null;

/** Duyarlılık 0.5'teki en düşük vuruş hızı (avuç/saniye). */
const MIN_SPEED = 2.9;
/** Bu hız ve üstü en güçlü vuruş. */
const MAX_SPEED = 16;
/** Kalkış: vuruştan sonra uç bu kadar (avuç) yükselince yeniden vurabilir. */
const REARM_RISE = 0.18;
/** Vuruştan sonra en az bu kadar (ms) yeni vuruş yok: tek darbede çift ses olmasın. */
const REFRACTORY = 55;
/** Uç bu kadar (ms) ileri tahmin edilir. */
const LOOKAHEAD = 24;
/** Tepe hızın ölçüldüğü pencere (ms). */
const PEAK_WINDOW = 90;
/** El bu süre (ms) görünmezse durum sıfırlanır. */
const STALE = 180;

interface StickState {
  prev: Point | null;
  prevAt: number;
  /** Yumuşatılmış hız (px/s) */
  vx: number;
  vy: number;
  armed: boolean;
  hitAt: number;
  /** Son vuruştan beri en alçak uç (y, piksel; büyük = aşağı) */
  lowest: number;
  /** Son birkaç karenin dikey hızı (avuç/s) */
  recent: { t: number; v: number }[];
  pad: string | null;
}

export class StrikeDetector {
  /** 0..1: yüksek = hafif vuruş da sayılır */
  sensitivity = 0.5;
  private readonly states = new Map<number, StickState>();

  private minSpeed(): number {
    // 0 → 1.5×, 1 → 0.55×
    return MIN_SPEED * (1.5 - 0.95 * Math.min(1, Math.max(0, this.sensitivity)));
  }

  reset(): void {
    this.states.clear();
  }

  forget(stickId: number): void {
    this.states.delete(stickId);
  }

  /** Bu karedeki uç hızı (avuç/s, aşağı pozitif). Çizim için. */
  speedOf(stickId: number, palm: number): number {
    const s = this.states.get(stickId);
    return s ? s.vy / Math.max(1, palm) : 0;
  }

  armed(stickId: number): boolean {
    return this.states.get(stickId)?.armed ?? true;
  }

  /**
   * Bir bagetin yeni ucu. `palm`: avuç boyu (px). Vuruş olduysa olayı döndürür.
   */
  update(stickId: number, tip: Point, palm: number, now: number, padAt: PadLookup): StrikeEvent | null {
    let s = this.states.get(stickId);
    if (!s || now - s.prevAt > STALE) {
      s = { prev: null, prevAt: now, vx: 0, vy: 0, armed: true, hitAt: 0, lowest: tip.y, recent: [], pad: null };
      this.states.set(stickId, s);
    }
    const P = Math.max(12, palm);
    if (!s.prev) {
      s.prev = tip;
      s.prevAt = now;
      s.lowest = tip.y;
      return null;
    }
    const dt = Math.max(1 / 240, (now - s.prevAt) / 1000);
    const rvx = (tip.x - s.prev.x) / dt;
    const rvy = (tip.y - s.prev.y) / dt;
    // Hafif yumuşatma: tek karelik sıçramalar hız sayılmasın ama gecikme olmasın.
    const k = 0.65;
    s.vx = s.vx * (1 - k) + rvx * k;
    s.vy = s.vy * (1 - k) + rvy * k;
    s.prev = tip;
    s.prevAt = now;

    const vyP = s.vy / P;
    s.recent.push({ t: now, v: vyP });
    while (s.recent.length && now - s.recent[0].t > PEAK_WINDOW) s.recent.shift();

    // Yeniden kurma: vuruştan sonra uç biraz kalktıysa.
    if (!s.armed) {
      s.lowest = Math.max(s.lowest, tip.y);
      if (now - s.hitAt >= REFRACTORY && s.lowest - tip.y >= REARM_RISE * P) s.armed = true;
      // Baget parçadan tamamen çıktıysa (yana kaydıysa) da kur.
      else if (now - s.hitAt >= REFRACTORY * 2 && padAt(tip) !== s.pad && vyP < 0.5) s.armed = true;
      if (!s.armed) return null;
    }

    const min = this.minSpeed();
    if (vyP < min) return null;
    const ahead = { x: tip.x + s.vx * (LOOKAHEAD / 1000), y: tip.y + s.vy * (LOOKAHEAD / 1000) };
    const pad = padAt(tip) ?? padAt(ahead);
    if (!pad) return null;

    const peak = Math.max(vyP, ...s.recent.map((r) => r.v));
    const velocity = Math.min(1, Math.max(0.08, (peak - min * 0.8) / (MAX_SPEED - min * 0.8)));
    s.armed = false;
    s.hitAt = now;
    s.lowest = tip.y;
    s.pad = pad;
    return { stickId, x: ahead.x, y: ahead.y, velocity, speed: peak, pad };
  }
}

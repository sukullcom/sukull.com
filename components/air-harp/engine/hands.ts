/**
 * El durumu: kimlik takibi, yumuşatma, çimdik (pinch) algılama.
 *
 * MediaPipe her karede elleri sırasız döndürür; sol/sağ etiketi de ayna
 * görüntüde güvenilmez. Bu yüzden elleri bilek konumuna göre bir önceki
 * kareyle eşleştirip sabit bir kimlik veriyoruz. Kısa süreli kayıplarda
 * (hızlı hareket, bulanıklık) el hemen silinmez; LOST_GRACE_MS kadar beklenir.
 */

import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import { OneEuroFilter } from "./one-euro";

export interface Point {
  x: number;
  y: number;
}

/** Normalize video koordinatı → ekran pikseli (ayna + "cover" yerleşim). */
export interface ViewMapping {
  map(nx: number, ny: number): Point;
  /** Video pikselleri cinsinden en-boy (3B mesafeler için). */
  videoW: number;
  videoH: number;
}

/** Tel çalabilen parmak uçları: işaret ve orta parmak. Kıvrık parmaklar 2B
 *  görüntüde de teli "geçiyor" görünür ve istenmeyen çift vuruş üretir. */
export const PLUCK_TIPS = [8, 12] as const;
export const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const PINCH_ON = 0.3;
const PINCH_OFF = 0.46;
const LOST_GRACE_MS = 220;
const MATCH_DIST = 0.22;

/** One Euro ayarları. Varsayılan arp/piyano içindir; bateri daha çevik ister. */
export interface HandFilterParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}
export const DEFAULT_HAND_FILTER: HandFilterParams = { minCutoff: 1.4, beta: 9, dCutoff: 1 };

export class TrackedHand {
  readonly id: number;
  /** Yumuşatılmış normalize noktalar (x, y, z). */
  readonly norm: { x: number; y: number; z: number }[] = [];
  /** Ekran pikselleri. */
  pts: Point[] = [];
  prevPts: Point[] | null = null;
  visible = true;
  lastSeen: number;
  readonly firstSeen: number;
  dt = 1 / 30;

  pinching = false;
  /** 0 = açık, 1 = tam çimdik (arayüz halkası için). */
  pinchStrength = 0;
  pinchPoint: Point = { x: 0, y: 0 };
  /** Çimdik sürerkenki son nokta. Parmaklar açılırken pinchPoint birkaç kare
   *  kayar; tel ucu bırakma anında buraya yerleşir. */
  heldPoint: Point = { x: 0, y: 0 };
  /** Bu karede çimdik başladı/bitti mi. */
  pinchStarted = false;
  pinchEnded = false;
  /** Ekran pikseli cinsinden avuç boyu. */
  palmPx = 100;
  /**
   * Elin görünen büyüklüğü (video pikseli). Avucun dört "kemiğinin" 3B
   * uzunluklarının ortalaması: el döndüğünde pek değişmez, kameraya
   * yaklaştıkça büyür. Derinlik ile çalmada kullanılır.
   */
  size = 0;

  private readonly filters: OneEuroFilter[] = [];

  constructor(id: number, now: number, filter: HandFilterParams = DEFAULT_HAND_FILTER) {
    this.id = id;
    this.lastSeen = now;
    this.firstSeen = now;
    for (let i = 0; i < 21 * 3; i++) this.filters.push(new OneEuroFilter(filter.minCutoff, filter.beta, filter.dCutoff));
  }

  ingest(lm: NormalizedLandmark[], now: number, view: ViewMapping): void {
    this.dt = Math.max(1 / 120, Math.min(0.2, (now - this.lastSeen) / 1000));
    const wasVisible = this.visible;
    this.visible = true;
    this.lastSeen = now;

    // El bir süre kaybolup döndüyse eski konumdan "ışınlanmasın": filtreyi sıfırla.
    if (!wasVisible) this.filters.forEach((f) => f.reset());

    for (let i = 0; i < 21; i++) {
      const p = lm[i];
      this.norm[i] = {
        x: this.filters[i * 3].filter(p.x, now),
        y: this.filters[i * 3 + 1].filter(p.y, now),
        z: this.filters[i * 3 + 2].filter(p.z, now),
      };
    }
    this.prevPts = wasVisible && this.pts.length ? this.pts : null;
    this.pts = this.norm.map((n) => view.map(n.x, n.y));

    // 3B mesafe oranı: el yana döndüğünde de kararlı çalışır.
    const d3 = (a: number, b: number) => {
      const A = this.norm[a];
      const B = this.norm[b];
      const dx = (A.x - B.x) * view.videoW;
      const dy = (A.y - B.y) * view.videoH;
      const dz = (A.z - B.z) * view.videoW;
      return Math.hypot(dx, dy, dz);
    };
    const palm = Math.max(1e-3, d3(0, 9));
    const ratio = d3(4, 8) / palm;
    this.palmPx = Math.hypot(this.pts[0].x - this.pts[9].x, this.pts[0].y - this.pts[9].y);
    const size = (d3(0, 5) + palm + d3(0, 17) + d3(5, 17)) / 4;
    this.size = this.size && wasVisible ? this.size * 0.6 + size * 0.4 : size;

    const was = this.pinching;
    if (!was && ratio < PINCH_ON) this.pinching = true;
    else if (was && ratio > PINCH_OFF) this.pinching = false;
    this.pinchStarted = !was && this.pinching;
    this.pinchEnded = was && !this.pinching;
    this.pinchStrength = Math.min(1, Math.max(0, (0.95 - ratio) / (0.95 - PINCH_ON)));

    const t = this.pts[4];
    const ix = this.pts[8];
    this.pinchPoint = { x: (t.x + ix.x) / 2, y: (t.y + ix.y) / 2 };
    if (this.pinching) this.heldPoint = this.pinchPoint;
  }

  /** Görünür olmadığı karede çağrılır. */
  markMissing(): void {
    this.visible = false;
    this.pinchStarted = false;
    this.pinchEnded = false;
    this.prevPts = null;
  }

  /** Ekran yeniden boyutlandığında piksel konumlarını yeniden hesaplar. */
  remap(view: ViewMapping): void {
    if (!this.norm.length) return;
    this.pts = this.norm.map((n) => view.map(n.x, n.y));
    this.prevPts = null;
    this.pinchPoint = { x: (this.pts[4].x + this.pts[8].x) / 2, y: (this.pts[4].y + this.pts[8].y) / 2 };
    this.heldPoint = this.pinchPoint;
  }
}

export class HandSet {
  hands: TrackedHand[] = [];
  private nextId = 1;

  constructor(private readonly filter: HandFilterParams = DEFAULT_HAND_FILTER) {}

  /** Bir tespit sonucunu işler; kaybolan ellerin listesini döndürür. */
  update(landmarks: NormalizedLandmark[][], now: number, view: ViewMapping): TrackedHand[] {
    const unmatched = new Set(this.hands);
    const assigned = new Map<number, TrackedHand>();

    // Açgözlü eşleştirme: en yakın bilek çiftleri önce.
    const pairs: { d: number; det: number; hand: TrackedHand }[] = [];
    landmarks.forEach((lm, det) => {
      for (const hand of this.hands) {
        const w = hand.norm[0];
        if (!w) continue;
        pairs.push({ d: Math.hypot(lm[0].x - w.x, lm[0].y - w.y), det, hand });
      }
    });
    pairs.sort((a, b) => a.d - b.d);
    for (const p of pairs) {
      if (p.d > MATCH_DIST) break;
      if (assigned.has(p.det) || !unmatched.has(p.hand)) continue;
      assigned.set(p.det, p.hand);
      unmatched.delete(p.hand);
    }

    landmarks.forEach((lm, det) => {
      let hand = assigned.get(det);
      if (!hand) {
        hand = new TrackedHand(this.nextId++, now, this.filter);
        this.hands.push(hand);
      }
      hand.ingest(lm, now, view);
    });

    const lost: TrackedHand[] = [];
    unmatched.forEach((hand) => {
      hand.markMissing();
      if (now - hand.lastSeen > LOST_GRACE_MS) lost.push(hand);
    });
    if (lost.length) this.hands = this.hands.filter((h) => !lost.includes(h));
    return lost;
  }

  remap(view: ViewMapping): void {
    this.hands.forEach((h) => h.remap(view));
  }

  clear(): void {
    this.hands = [];
  }
}

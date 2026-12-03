/**
 * Bateri seti: parçalar ve ekrandaki yerleşim.
 *
 * Görüntü ayna gibidir: kullanıcının sol eli ekranın solunda görünür. Set de
 * bateriste göre kurulur: hi-hat ve crash solda, floor tom ve ride sağda,
 * trampet sol elin önünde, tomlar ortada yukarıda, bas davul en altta.
 *
 * Kalibrasyonda bagetlerin dinlenme hizası ve iki elin arası ölçülür; set
 * bu ölçüye göre ölçeklenir. Trampetin yüzeyi baget uçlarının biraz altına
 * gelir: elini kaldırmadan, bilekten vurarak trampet çalınır.
 */

import type { Point } from "@/components/air-harp/engine/hands";

export type PieceId = "kick" | "snare" | "hihat" | "tom1" | "tom2" | "floor" | "crash" | "ride";
export type PieceKind = "drum" | "cymbal" | "kick";

export interface PieceDef {
  id: PieceId;
  label: string;
  /** Not satırı için kısa ad */
  short: string;
  kind: PieceKind;
  hue: number;
  /** Klavye kısayolu */
  key: string;
}

export const PIECES: Record<PieceId, PieceDef> = {
  crash: { id: "crash", label: "Crash", short: "CR", kind: "cymbal", hue: 46, key: "1" },
  hihat: { id: "hihat", label: "Hi-hat", short: "HH", kind: "cymbal", hue: 190, key: "2" },
  snare: { id: "snare", label: "Trampet", short: "SN", kind: "drum", hue: 350, key: "3" },
  tom1: { id: "tom1", label: "Tom 1", short: "T1", kind: "drum", hue: 28, key: "4" },
  tom2: { id: "tom2", label: "Tom 2", short: "T2", kind: "drum", hue: 140, key: "5" },
  floor: { id: "floor", label: "Floor tom", short: "FT", kind: "drum", hue: 265, key: "6" },
  ride: { id: "ride", label: "Ride", short: "RD", kind: "cymbal", hue: 60, key: "7" },
  kick: { id: "kick", label: "Bas davul", short: "BD", kind: "kick", hue: 215, key: " " },
};

/** Not satırında yukarıdan aşağı sıra (nota yazımındaki gibi). */
export const LANE_ORDER: PieceId[] = ["crash", "ride", "hihat", "tom1", "tom2", "snare", "floor", "kick"];

export type KitSize = "basic" | "full";
export const KIT_PIECES: Record<KitSize, PieceId[]> = {
  basic: ["hihat", "snare", "tom1", "floor", "crash", "kick"],
  full: ["hihat", "snare", "tom1", "tom2", "floor", "crash", "ride", "kick"],
};

export interface Pad {
  id: PieceId;
  kind: PieceKind;
  hue: number;
  label: string;
  /** Üst yüzeyin (deri / zil) elips merkezi ve yarıçapları */
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Davul gövdesinin yüksekliği (px) */
  depth: number;
}

/** Kalibrasyon ölçüsü. */
export interface KitAnchor {
  /** Ellerin ortası (x) */
  cx: number;
  /** Dinlenen baget uçlarının yüksekliği (y) */
  restY: number;
  /** İki elin tutuş noktaları arası (px); tek elde 0 */
  span: number;
  /** Avuç boyu (px) */
  palm: number;
}

/**
 * Parça yerleşimi (birim: set genişliğinin onda biri). dy, trampetin
 * merkezine göre; eksi = yukarı.
 */
const PLACE: Record<PieceId, { dx: number; dy: number; rx: number; ry: number; depth?: number }> = {
  hihat: { dx: -3.55, dy: -0.7, rx: 1.2, ry: 0.36 },
  snare: { dx: -1.35, dy: 0, rx: 1.3, ry: 0.52, depth: 0.55 },
  tom1: { dx: -0.6, dy: -1.75, rx: 1.0, ry: 0.42, depth: 0.7 },
  tom2: { dx: 1.35, dy: -1.75, rx: 1.05, ry: 0.44, depth: 0.75 },
  floor: { dx: 2.45, dy: 0.15, rx: 1.45, ry: 0.58, depth: 1.0 },
  // Ziller eskiden çok yüksekteydi: uçlar kadrajdan çıkıyordu. Tomların hemen üstünde.
  crash: { dx: -3.0, dy: -2.8, rx: 1.5, ry: 0.42 },
  ride: { dx: 3.55, dy: -2.35, rx: 1.65, ry: 0.46 },
  // Bas davul bagetle çalınmaz (Boşluk / otomatik); yalnızca gösterge.
  kick: { dx: 0.45, dy: 1.8, rx: 0.95, ry: 0.95 },
};

/** Temel sette tom 1 ortaya kayar (tek tom). */
const BASIC_OVERRIDE: Partial<Record<PieceId, { dx: number }>> = { tom1: { dx: 0.35 } };

export interface KitOptions {
  size: KitSize;
  /** Üstte araç çubuğu payı (px) */
  topInset?: number;
}

export function buildKit(width: number, height: number, anchor: KitAnchor | null, opts: KitOptions): Pad[] {
  const ids = KIT_PIECES[opts.size];
  const topInset = opts.topInset ?? 64;
  let K: number;
  let cx: number;
  let snareY: number;
  if (anchor) {
    K = anchor.span > 0 ? anchor.span * 2.05 : width * 0.8;
    K = Math.max(width * 0.55, Math.min(width * 0.96, K));
    cx = anchor.cx;
    const u = K / 10;
    // Trampet yüzeyinin üstü, dinlenen ucun biraz altında.
    snareY = anchor.restY + anchor.palm * 0.45 + PLACE.snare.ry * u;
  } else {
    K = Math.min(width * 0.9, height * 1.55);
    cx = width / 2;
    // Eller genelde göğüs hizasında, kadrajın altında durur: set aşağıda.
    snareY = height * 0.66;
  }

  const make = (scale: number, ox: number, oy: number): Pad[] => {
    const u = (K * scale) / 10;
    return ids.map((id) => {
      const p = { ...PLACE[id], ...(opts.size === "basic" ? BASIC_OVERRIDE[id] : undefined) };
      const def = PIECES[id];
      return {
        id,
        kind: def.kind,
        hue: def.hue,
        label: def.label,
        cx: cx + ox + p.dx * u,
        cy: snareY + oy + p.dy * u,
        rx: p.rx * u,
        ry: p.ry * u,
        depth: (p.depth ?? 0) * u,
      };
    });
  };

  // Ekrana sığdır: önce küçült, sonra kaydır.
  let scale = 1;
  let pads = make(scale, 0, 0);
  for (let i = 0; i < 6; i++) {
    const b = bounds(pads);
    const sx = (width - 16) / Math.max(1, b.x1 - b.x0);
    const sy = (height - topInset - 8) / Math.max(1, b.y1 - b.y0);
    const f = Math.min(1, sx, sy);
    if (f >= 0.999) break;
    scale *= f * 0.98;
    pads = make(scale, 0, 0);
  }
  const b = bounds(pads);
  let ox = 0;
  let oy = 0;
  if (b.x0 < 8) ox = 8 - b.x0;
  else if (b.x1 > width - 8) ox = width - 8 - b.x1;
  if (b.y0 < topInset) oy = topInset - b.y0;
  else if (b.y1 > height - 4) oy = height - 4 - b.y1;
  return ox || oy ? make(scale, ox, oy) : pads;
}

function bounds(pads: Pad[]): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const p of pads) {
    x0 = Math.min(x0, p.cx - p.rx);
    x1 = Math.max(x1, p.cx + p.rx);
    y0 = Math.min(y0, p.cy - p.ry);
    y1 = Math.max(y1, p.cy + p.ry + p.depth);
  }
  return { x0, x1, y0, y1 };
}

/**
 * Bu noktadaki parça. Vuruş alanı elipsten biraz geniştir (yukarı doğru
 * daha çok: baget yukarıdan iner). Örtüşmede merkezine en yakın parça.
 */
export function padAt(pads: Pad[], p: Point, slack = 1.18): Pad | null {
  let best: Pad | null = null;
  let bestD = Infinity;
  for (const pad of pads) {
    const ry = pad.kind === "kick" ? pad.ry : pad.ry * 1.6;
    const dx = (p.x - pad.cx) / (pad.rx * slack);
    // Yüzeyin üstü için daha geniş, altı için gövde kadar pay.
    const below = p.y > pad.cy;
    const dy = (p.y - pad.cy) / ((below ? ry + pad.depth * 0.5 : ry * 1.25) * slack);
    const d = dx * dx + dy * dy;
    if (d <= 1 && d < bestD) {
      best = pad;
      bestD = d;
    }
  }
  return best;
}

export function padById(pads: Pad[], id: PieceId): Pad | undefined {
  return pads.find((p) => p.id === id);
}

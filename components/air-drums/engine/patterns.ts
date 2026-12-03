/**
 * Eğitim ritimleri. Hepsi bu uygulama için yazılmış temel bateri
 * alıştırmalarıdır (belirli bir şarkının kaydı değil).
 *
 * Her ölçü, parça başına bir dizi: "x" vuruş, "X" vurgulu vuruş, "-" es.
 * Dizinin her karakteri bir adımdır (ör. 8 adım = sekizlik notalar).
 */

import type { PieceId } from "./kit";

export type Bar = Partial<Record<PieceId, string>>;

export interface Pattern {
  id: string;
  title: string;
  subtitle: string;
  level: 1 | 2 | 3;
  /** Vuruş (beat) / dakika */
  bpm: number;
  stepsPerBar: number;
  stepsPerBeat: number;
  /** Metronomun tıkladığı adımlar (ölçü içinde); ilki vurgulu. Varsayılan: her vuruş. */
  clicks?: number[];
  bars: Bar[];
}

const rock: Bar = { hihat: "xxxxxxxx", snare: "--x---x-", kick: "x---x---" };

export const PATTERNS: Pattern[] = [
  {
    id: "ilk-vuruslar",
    title: "İlk vuruşlar",
    subtitle: "Dörtlükler: trampet, sonra tomlar",
    level: 1,
    bpm: 72,
    stepsPerBar: 4,
    stepsPerBeat: 1,
    bars: [{ snare: "xxxx" }, { snare: "xxxx" }, { tom1: "xxxx" }, { floor: "xxxx" }, { snare: "xxxx" }, { crash: "x---", kick: "x---" }],
  },
  {
    id: "hihat-trampet",
    title: "Hi-hat ve trampet",
    subtitle: "İki el birlikte: 2 ve 4'te trampet",
    level: 1,
    bpm: 78,
    stepsPerBar: 4,
    stepsPerBeat: 1,
    bars: [
      { hihat: "xxxx", snare: "-x-x" },
      { hihat: "xxxx", snare: "-x-x" },
      { hihat: "xxxx", snare: "-x-x" },
      { hihat: "xxxx", snare: "-x-x" },
      { crash: "x---", kick: "x---" },
    ],
  },
  {
    id: "temel-rock",
    title: "Temel rock ritmi",
    subtitle: "Sekizlik hi-hat, bas davul 1 ve 3'te",
    level: 1,
    bpm: 84,
    stepsPerBar: 8,
    stepsPerBeat: 2,
    bars: [rock, rock, rock, rock, { crash: "x-------", kick: "x-------" }],
  },
  {
    id: "rock-gecis",
    title: "Rock ve tom geçişi",
    subtitle: "Üç ölçü ritim, bir ölçü tomlarda dolgu",
    level: 2,
    bpm: 88,
    stepsPerBar: 8,
    stepsPerBeat: 2,
    bars: [
      rock,
      rock,
      rock,
      { snare: "xx------", tom1: "--xx----", tom2: "----xx--", floor: "------xx" },
      { crash: "x-------", kick: "x---x---", hihat: "--xxxxxx", snare: "--x---x-" },
      rock,
      rock,
      { snare: "xxxx----", floor: "----xxxx" },
      { crash: "x-------", kick: "x-------" },
    ],
  },
  {
    id: "disko",
    title: "Disko",
    subtitle: "Her vuruşta bas davul, arada hi-hat",
    level: 2,
    bpm: 104,
    stepsPerBar: 8,
    stepsPerBeat: 2,
    bars: Array.from({ length: 4 }, () => ({ hihat: "-x-x-x-x", snare: "--x---x-", kick: "x-x-x-x-" } as Bar)).concat([
      { crash: "x-------", kick: "x-------" },
    ]),
  },
  {
    id: "ride-ritmi",
    title: "Ride ritmi",
    subtitle: "Sağ el ride'a, crash ile açılış",
    level: 2,
    bpm: 96,
    stepsPerBar: 8,
    stepsPerBeat: 2,
    bars: [
      { crash: "x-------", ride: "--x-x-x-", snare: "----x---", kick: "x-----x-" },
      { ride: "x-x-x-x-", snare: "--x---x-", kick: "x----x--" },
      { ride: "x-x-x-x-", snare: "--x---x-", kick: "x-----x-" },
      { ride: "x-x-x-x-", snare: "--x---xx", kick: "x----x--" },
      { crash: "x-------", kick: "x-------" },
    ],
  },
  {
    id: "funk-16",
    title: "On altılık funk",
    subtitle: "Sık hi-hat, kaydırılmış trampet",
    level: 3,
    bpm: 80,
    stepsPerBar: 16,
    stepsPerBeat: 4,
    bars: [
      { hihat: "x-x-x-x-x-x-x-x-", snare: "----x-----x-x---", kick: "x-x----x--x-----" },
      { hihat: "x-x-x-x-x-x-x-x-", snare: "----x--x----x---", kick: "x-x-------x--x--" },
      { hihat: "x-x-x-x-x-x-x-x-", snare: "----x-----x-x---", kick: "x-x----x--x-----" },
      { hihat: "x-x-x-x-x-x-x-x-", snare: "----x--x----xxxx", kick: "x-x-------x-----" },
      { crash: "x---------------", kick: "x---------------" },
    ],
  },
  {
    id: "dokuz-sekiz",
    title: "Dokuz sekizlik",
    subtitle: "2+2+2+3 aksak ritim",
    level: 3,
    bpm: 200,
    stepsPerBar: 9,
    stepsPerBeat: 1,
    clicks: [0, 2, 4, 6],
    bars: [
      { hihat: "x-x-x-x--", snare: "--x---x-x", kick: "x---x----" },
      { hihat: "x-x-x-x--", snare: "--x---x-x", kick: "x---x----" },
      { hihat: "x-x-x-x--", snare: "--x---x-x", kick: "x---x----" },
      { tom1: "x-x------", floor: "----x-x-x", kick: "x---x----" },
      { crash: "x--------", kick: "x--------" },
    ],
  },
];

export function getPattern(id: string): Pattern | undefined {
  return PATTERNS.find((p) => p.id === id);
}

export interface PatternHit {
  piece: PieceId;
  /** Saniye (tempo uygulanmış) */
  t: number;
  accent: boolean;
}

export interface PatternClick {
  t: number;
  accent: boolean;
}

/** Bir adımın süresi (s). */
export function stepSeconds(p: Pattern, speed = 1): number {
  return 60 / (p.bpm * speed) / p.stepsPerBeat;
}

export function barSeconds(p: Pattern, speed = 1): number {
  return stepSeconds(p, speed) * p.stepsPerBar;
}

/** Ritmin vuruşları, zamana göre sıralı. */
export function patternHits(p: Pattern, speed = 1): PatternHit[] {
  const step = stepSeconds(p, speed);
  const out: PatternHit[] = [];
  p.bars.forEach((bar, b) => {
    for (const [piece, s] of Object.entries(bar) as [PieceId, string][]) {
      for (let i = 0; i < s.length && i < p.stepsPerBar; i++) {
        const c = s[i];
        if (c === "x" || c === "X") out.push({ piece, t: (b * p.stepsPerBar + i) * step, accent: c === "X" });
      }
    }
  });
  return out.sort((a, b) => a.t - b.t || a.piece.localeCompare(b.piece));
}

/** Metronom tıkları: önce bir ölçü sayım (eksi zaman), sonra ritim boyunca. */
export function patternClicks(p: Pattern, speed = 1, countIn = true): PatternClick[] {
  const step = stepSeconds(p, speed);
  const clicks = p.clicks ?? Array.from({ length: Math.round(p.stepsPerBar / p.stepsPerBeat) }, (_, i) => i * p.stepsPerBeat);
  const out: PatternClick[] = [];
  const firstBar = countIn ? -1 : 0;
  for (let b = firstBar; b < p.bars.length; b++) {
    clicks.forEach((s, i) => out.push({ t: (b * p.stepsPerBar + s) * step, accent: i === 0 }));
  }
  return out;
}

/** Ritimde geçen parçalar. */
export function patternPieces(p: Pattern): PieceId[] {
  const set = new Set<PieceId>();
  for (const bar of p.bars) for (const [k, s] of Object.entries(bar)) if (s && /[xX]/.test(s)) set.add(k as PieceId);
  return Array.from(set);
}

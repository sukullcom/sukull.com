/**
 * Eğitim modu: ritim dersi.
 *
 * Saat ses saatidir (AudioContext): motor her karede geçen ses süresini
 * verir, görüntü ile ses birbirinden kaymaz. Önce bir ölçü metronom sayımı.
 *
 *  - "wait" (Bekle): sıradaki vuruş grubuna gelince akış durur; o gruptaki
 *    bütün parçalara vurulunca devam eder. Öğrenmek için.
 *  - "flow" (Ritim): akış durmaz; zamanında vuruşlar "Mükemmel" / "İyi",
 *    kaçırılanlar "Kaçtı". Kamera gecikmesi `latency` kadar düşülür.
 *  - Dinle (demo): bütün vuruşları motor çalar.
 *
 * Bas davul ayakla çalınır; kamerada ayak görünmediği için varsayılan
 * olarak otomatik çalar (autoKick). Kapatılırsa Boşluk tuşu ya da ekrandaki
 * bas davul ile çalınır.
 */

import type { PieceId } from "./kit";
import { barSeconds, patternClicks, patternHits, type Pattern } from "./patterns";

export type LearnStyle = "wait" | "flow";
export type Judgement = "perfect" | "good" | "miss" | "wrong";

export const PERFECT = 0.07;
export const GOOD = 0.15;
/** Bekle modunda biraz erken vurmaya izin (s). */
const WAIT_EARLY = 0.3;
/** Aynı grup sayılan vuruşlar arası en fazla (s). */
const GROUP_EPS = 0.001;

export interface DrumNote {
  piece: PieceId;
  t: number;
  accent: boolean;
  /** Motor çalar (demo ya da otomatik bas davul) */
  auto: boolean;
  state: "pending" | "hit" | "missed";
  /** Zamanlama farkı (s): eksi erken, artı geç */
  offset?: number;
}

export interface LessonEvent {
  kind: "note" | "click";
  piece?: PieceId;
  accent: boolean;
  /** Ders zamanı (s) */
  t: number;
}

export interface LessonStatus {
  patternId: string;
  title: string;
  bpm: number;
  index: number;
  total: number;
  perfect: number;
  good: number;
  missed: number;
  wrong: number;
  finished: boolean;
  demo: boolean;
  style: LearnStyle;
  /** Sayımda kalan vuruş (4,3,2,1) ya da null */
  countdown: number | null;
  waiting: boolean;
  /** Ortalama zamanlama farkı (ms, + geç) — Ritim modunda */
  meanOffsetMs: number | null;
}

export class DrumLesson {
  readonly notes: DrumNote[];
  readonly clicks: { t: number; accent: boolean }[];
  readonly leadIn: number;
  readonly end: number;
  time: number;
  perfect = 0;
  good = 0;
  missed = 0;
  wrong = 0;
  waiting = false;
  /** Kamera + işleme gecikmesi (s): Ritim modunda vuruş zamanından düşülür. */
  latency = 0.06;
  /** Sayım tıklarından sonra da metronom çalsın mı */
  metronome = true;
  /** Zamanlanan son olayın zamanı */
  private scheduledUntil: number;
  private offsets: number[] = [];

  constructor(
    readonly pattern: Pattern,
    readonly style: LearnStyle,
    readonly opts: { speed: number; autoKick: boolean; demo: boolean },
  ) {
    const hits = patternHits(pattern, opts.speed);
    this.notes = hits.map((h) => ({ ...h, auto: opts.demo || (opts.autoKick && h.piece === "kick"), state: "pending" as const }));
    this.clicks = patternClicks(pattern, opts.speed, true);
    this.leadIn = barSeconds(pattern, opts.speed);
    this.time = -this.leadIn - 0.25;
    this.scheduledUntil = this.time - 1e-6;
    const last = hits.length ? hits[hits.length - 1].t : 0;
    this.end = last + Math.min(1.2, barSeconds(pattern, opts.speed) / 2);
  }

  get demo(): boolean {
    return this.opts.demo;
  }

  /** Oyuncunun vurması gereken notalar. */
  get required(): DrumNote[] {
    return this.notes.filter((n) => !n.auto);
  }

  get finished(): boolean {
    if (this.time < this.end) return false;
    return this.style === "flow" || this.demo || this.required.every((n) => n.state !== "pending");
  }

  /** Bekle modunda akışı durduran zaman (sıradaki vurulmamış grup). */
  blockAt(): number {
    if (this.style !== "wait" || this.demo) return Infinity;
    const next = this.notes.find((n) => !n.auto && n.state === "pending");
    return next ? next.t : Infinity;
  }

  /** Ses saatinde geçen süre kadar ilerle (dt: s). */
  advance(dt: number): void {
    if (this.finished) return;
    const block = this.blockAt();
    const next = this.time + Math.max(0, dt);
    if (next >= block) {
      this.time = block;
      this.waiting = true;
    } else {
      this.time = next;
      this.waiting = false;
    }
    if (this.style === "flow" && !this.demo) {
      for (const n of this.notes) {
        if (n.auto || n.state !== "pending") continue;
        if (n.t < this.time - this.latency - GOOD) {
          n.state = "missed";
          this.missed++;
        }
      }
    }
  }

  /**
   * [scheduledUntil, until] aralığındaki çalınacak olaylar (otomatik notalar
   * ve metronom). Bekle modunda durulan grubun ötesi zamanlanmaz; grup
   * tamamlanınca o andaki otomatik notalar hemen çalar.
   */
  due(lookahead: number): LessonEvent[] {
    const block = this.blockAt();
    const until = Math.min(this.time + lookahead, block - 1e-6);
    if (until <= this.scheduledUntil) return [];
    const from = this.scheduledUntil;
    this.scheduledUntil = until;
    const out: LessonEvent[] = [];
    for (const c of this.clicks) {
      if (c.t <= from || c.t > until) continue;
      const inCountIn = c.t < 0;
      if (inCountIn || (this.metronome && this.style === "flow" && !this.demo)) out.push({ kind: "click", accent: c.accent, t: c.t });
    }
    for (const n of this.notes) {
      if (!n.auto || n.t <= from || n.t > until) continue;
      out.push({ kind: "note", piece: n.piece, accent: n.accent, t: n.t });
    }
    return out.sort((a, b) => a.t - b.t);
  }

  /** Oyuncunun vuruşu. `at`: ders zamanı (verilmezse şimdi). */
  press(piece: PieceId, at = this.time): Judgement | null {
    if (this.demo || this.time < -0.05 - (this.style === "wait" ? WAIT_EARLY : GOOD)) return null;
    if (this.style === "wait") {
      const block = this.blockAt();
      if (!Number.isFinite(block) || block - this.time > WAIT_EARLY) {
        this.wrong++;
        return "wrong";
      }
      const n = this.notes.find((x) => !x.auto && x.state === "pending" && x.piece === piece && Math.abs(x.t - block) <= GROUP_EPS);
      if (!n) {
        this.wrong++;
        return "wrong";
      }
      n.state = "hit";
      this.good++;
      return "good";
    }
    const t = at - this.latency;
    let best: DrumNote | null = null;
    for (const n of this.notes) {
      if (n.auto || n.state !== "pending" || n.piece !== piece) continue;
      if (Math.abs(n.t - t) > GOOD) continue;
      if (!best || Math.abs(n.t - t) < Math.abs(best.t - t)) best = n;
    }
    if (!best) {
      this.wrong++;
      return "wrong";
    }
    best.state = "hit";
    best.offset = t - best.t;
    this.offsets.push(best.offset);
    if (Math.abs(best.offset) <= PERFECT) {
      this.perfect++;
      return "perfect";
    }
    this.good++;
    return "good";
  }

  /** Görüntü için: yaklaşan (henüz vurulmamış) notalar. */
  upcoming(window: number): DrumNote[] {
    return this.notes.filter((n) => n.state === "pending" && n.t >= this.time - GOOD && n.t <= this.time + window);
  }

  status(title: string, id: string, bpm: number): LessonStatus {
    const req = this.required;
    const done = req.filter((n) => n.state !== "pending").length;
    const perBar = Math.max(1, this.pattern.clicks?.length ?? Math.round(this.pattern.stepsPerBar / this.pattern.stepsPerBeat));
    const beat = this.leadIn / perBar;
    const countdown = this.time < 0 ? Math.min(perBar, Math.max(1, Math.ceil(-this.time / Math.max(0.05, beat)))) : null;
    const mean = this.offsets.length ? Math.round((this.offsets.reduce((a, b) => a + b, 0) / this.offsets.length) * 1000) : null;
    return {
      patternId: id,
      title,
      bpm,
      index: this.demo ? this.notes.filter((n) => n.t <= this.time).length : done,
      total: this.demo ? this.notes.length : req.length,
      perfect: this.perfect,
      good: this.good,
      missed: this.missed,
      wrong: this.wrong,
      finished: this.finished,
      demo: this.demo,
      style: this.style,
      countdown,
      waiting: this.waiting && this.time >= 0,
      meanOffsetMs: this.style === "flow" ? mean : null,
    };
  }
}

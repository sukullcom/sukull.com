/**
 * Eğitim modu: yukarıdan düşen notalar.
 *
 * Şarkının her notası, tuşunun şeridinde süresi kadar uzun renkli bir kutu
 * olarak yukarıdan klavyeye doğru akar. Kutu klavyeye değdiği an basılmalı.
 *
 *  - "wait" (Bekle): nota klavyeye gelince akış durur; doğru tuşa basılınca
 *    devam eder. Öğrenmek için.
 *  - "flow" (Ritim): akış durmaz; zamanında basılan notalar "Mükemmel" /
 *    "İyi", kaçırılanlar "Kaçtı" sayılır.
 *  - Dinle: şarkıyı motor kendisi çalar, kutular ve tuşlar yanar.
 */

import type { Song } from "@/components/air-harp/engine/songs";

export type LearnStyle = "wait" | "flow";

export interface FallingNote {
  midi: number;
  /** Şarkı zamanı (s) */
  start: number;
  dur: number;
  state: "pending" | "hit" | "missed";
  /** Dinle modunda çalındı mı */
  played?: boolean;
}

export type Judgement = "perfect" | "good" | "miss" | "wrong";

/** Saniye: önceden giriş (geri sayım) */
export const LEAD_IN = 3;
const PERFECT = 0.12;
const GOOD = 0.28;
/** Bekle modunda biraz erken basmaya izin. */
const WAIT_EARLY = 0.35;

export interface LessonStatus {
  songId: string;
  title: string;
  index: number;
  total: number;
  perfect: number;
  good: number;
  missed: number;
  wrong: number;
  finished: boolean;
  demo: boolean;
  style: LearnStyle;
  /** Geri sayım (3,2,1) ya da null */
  countdown: number | null;
  waiting: boolean;
}

export class FallingLesson {
  readonly notes: FallingNote[];
  time = -LEAD_IN;
  /** Tempo çarpanı */
  speed = 1;
  perfect = 0;
  good = 0;
  missed = 0;
  wrong = 0;
  finished = false;
  demo = false;
  waiting = false;
  readonly end: number;

  constructor(
    readonly song: Song,
    readonly style: LearnStyle,
  ) {
    const spb = 60 / song.bpm;
    let t = 0;
    const notes: FallingNote[] = [];
    for (const n of song.notes) {
      const dur = n.beats * spb;
      if (n.chord) {
        for (const c of n.chord) {
          notes.push({ midi: c.midi, start: t, dur: c.beats * spb * 0.92, state: "pending" });
        }
      }
      if (n.midi !== null) notes.push({ midi: n.midi, start: t, dur: dur * 0.92, state: "pending" });
      t += dur;
    }
    this.notes = notes;
    this.end = notes.reduce((acc, n) => Math.max(acc, n.start + n.dur), t);
  }

  get index(): number {
    return this.notes.filter((n) => n.state !== "pending").length;
  }

  /** Bekle modunda sıradaki (en erken bekleyen) nota. */
  private nextPending(): FallingNote | undefined {
    return this.notes.find((n) => n.state === "pending");
  }

  /**
   * Zamanı ilerlet. Dinle modunda çalınması gereken notaları döndürür
   * (motor sesini çalar ve süre sonunda bırakır).
   */
  tick(dt: number): FallingNote[] {
    if (this.finished) return [];
    const toPlay: FallingNote[] = [];
    let next = this.time + dt * this.speed;

    if (this.demo) {
      for (const n of this.notes) {
        if (!n.played && n.start <= next) {
          n.played = true;
          n.state = "hit";
          toPlay.push(n);
        }
      }
    } else if (this.style === "wait") {
      const p = this.nextPending();
      this.waiting = !!p && next >= p.start;
      if (p && next > p.start) next = p.start;
    } else {
      for (const n of this.notes) {
        if (n.state === "pending" && next > n.start + GOOD) {
          n.state = "missed";
          this.missed++;
        }
      }
    }
    this.time = next;
    if (!this.nextPending() && this.time >= this.end) this.finished = true;
    if (this.demo && this.time >= this.end + 0.8) this.finished = true;
    return toPlay;
  }

  /** Kullanıcı bir tuşa bastı. */
  press(midi: number): Judgement | null {
    if (this.finished || this.demo || this.time < -0.5) return null;
    if (this.style === "wait") {
      const p = this.nextPending();
      if (p && this.time >= p.start - WAIT_EARLY) {
        const match = this.notes.find(
          (n) => n.state === "pending" && Math.abs(n.start - p.start) < 0.01 && n.midi === midi,
        );
        if (match) {
          match.state = "hit";
          this.perfect++;
          const moreAtStart = this.notes.some(
            (n) => n.state === "pending" && Math.abs(n.start - p.start) < 0.01,
          );
          this.waiting = moreAtStart && this.time >= p.start;
          return "perfect";
        }
      }
      this.wrong++;
      return "wrong";
    }
    // Ritim: bu tuşun, zamanı en yakın bekleyen notası
    let best: FallingNote | null = null;
    for (const n of this.notes) {
      if (n.state !== "pending" || n.midi !== midi) continue;
      if (Math.abs(n.start - this.time) <= GOOD && (!best || Math.abs(n.start - this.time) < Math.abs(best.start - this.time))) best = n;
    }
    if (!best) {
      this.wrong++;
      return "wrong";
    }
    best.state = "hit";
    if (Math.abs(best.start - this.time) <= PERFECT) {
      this.perfect++;
      return "perfect";
    }
    this.good++;
    return "good";
  }

  /** Yakında basılacak notalar (tuş ipucu için). */
  upcoming(window = 0.6): FallingNote[] {
    return this.notes.filter((n) => n.state === "pending" && n.start - this.time <= window);
  }

  status(songId: string): LessonStatus {
    return {
      songId,
      title: this.song.title,
      index: this.index,
      total: this.notes.length,
      perfect: this.perfect,
      good: this.good,
      missed: this.missed,
      wrong: this.wrong,
      finished: this.finished,
      demo: this.demo,
      style: this.style,
      countdown: this.time < 0 ? Math.ceil(-this.time) : null,
      waiting: this.waiting,
    };
  }
}

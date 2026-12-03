/**
 * Çalma modları.
 *
 *  - Arp:    hazır teller, soldan sağa pesten tize, seçili gamda. Kurulum yok;
 *            elini tellerin üzerinden süpürmen yeterli.
 *  - Akor:   solda akor kutuları, sağda teller. Bir elin parmağı bir akorun
 *            üzerine gelince teller o akorun notalarına dönüşür; diğer elle
 *            süpürünce hep "doğru" notalar çıkar.
 *  - Eğitim: şarkıda geçen notalar kadar tel; sıradaki tel parlar, doğru
 *            tel çalınınca şarkı ilerler. "Dinle" ile önce şarkı çalınır.
 *
 * Serbest mod (havaya tel germe) motorun kendisinde kalır.
 */

import type { HarpAudio } from "./audio";
import { chordSet, padVoicing, voiceChord, type ChordDef, type ChordKey } from "./chords";
import type { Point, TrackedHand } from "./hands";
import type { Sparks } from "./particles";
import { drawDepthRuler, drawHarpFrame, drawLabel, drawLane, drawPads, drawTarget, type LaneNote, type Layout, type PadBox } from "./renderer";
import { ROOT_NAMES, SCALES, midiToHue, noteName, type ScaleId } from "./scale";
import { getSong, songPitches, SONGS, type Song } from "./songs";
import { HarpString } from "./strings";

export type Mode = "harp" | "chord" | "depth" | "learn" | "free";

export interface ModeSettings {
  harpScale: ScaleId;
  root: number;
  chordKey: ChordKey;
  chordPad: boolean;
  showNotes: boolean;
  /** 0..1 — 3B Arp'ta katmanlar arası mesafe (dar ↔ geniş) */
  depthSensitivity: number;
}

export interface ModeHost {
  readonly layout: Layout;
  readonly audio: HarpAudio;
  readonly sparks: Sparks;
  readonly modeSettings: ModeSettings;
  strings: HarpString[];
  /** Programla çal (demo, akor seçimi): eğitim sayacını etkilemez. */
  playString(s: HarpString, velocity: number): void;
  /** Durum bilgisini hemen arayüze gönder. */
  notify(): void;
  /** Elin rahat duruşa göre büyüklük oranı (>1 yakın); kalibrasyon sürerken null. */
  handDepth(hand: TrackedHand): number | null;
}

export interface LessonStatus {
  songId: string;
  title: string;
  index: number;
  total: number;
  mistakes: number;
  finished: boolean;
  demo: boolean;
  elapsedMs: number;
}

export interface ModeStatus {
  chord?: string;
  lesson?: LessonStatus;
}

export interface ModeController {
  readonly id: Exclude<Mode, "free">;
  /** Telleri (yeniden) kur: ilk girişte, ekran boyutu ve ayar değişince. */
  build(host: ModeHost, now: number): void;
  /** Her takip karesinde (el konumları güncellendiğinde). */
  update?(host: ModeHost, hands: TrackedHand[], now: number): void;
  /** Her çizim karesinde. */
  tick?(host: ModeHost, now: number): void;
  onPluck?(host: ModeHost, s: HarpString, velocity: number, now: number, programmatic: boolean): void;
  /**
   * "sweep": parmak teli geçince çalar (glissando yapılabilir).
   * "aimed": önce işaret parmağı telin yanında kısa bir an durup nişan alır,
   *          sonra hafif bir kaydırmayla çalar; yoldaki teller sessiz kalır.
   */
  readonly pluckStyle?: "sweep" | "aimed";
  /** Bu el bu teli şu an çalabilir mi (ör. 3B Arp'ta doğru derinlikte mi). */
  allowPluck?(host: ModeHost, s: HarpString, hand: TrackedHand, now: number): boolean;
  /** Mod derinlik ölçümüne ihtiyaç duyuyor mu (kalibrasyon). */
  readonly needsDepth?: boolean;
  drawBack?(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void;
  drawFront?(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void;
  status?(now: number): ModeStatus;
  dispose?(host: ModeHost): void;
}

// ---------------------------------------------------------------- yerleşim

export interface Region {
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

/**
 * Arp biçimli dikey teller: soldakiler uzun (pes), sağdakiler kısa (tiz).
 * Telin uzunluğu notayla uyumlu görünür; gerçek bir arp gibi.
 */
export function harpPositions(n: number, r: Region): { a: Point; b: Point }[] {
  const out: { a: Point; b: Point }[] = [];
  const h = r.bottom - r.top;
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0.5;
    const x = r.x0 + (r.x1 - r.x0) * t;
    const top = r.top + h * 0.2 * t;
    const bottom = r.bottom - h * 0.1 * t - h * 0.04 * Math.sin(Math.PI * t);
    out.push({ a: { x, y: top }, b: { x, y: bottom } });
  }
  return out;
}

/** Ekranın üst araç çubuğunu ve alt ipucu balonunu boş bırakan alan. */
function playRegion(L: Layout, x0f: number, x1f: number, topExtra = 0, bottomReserve = 96): Region {
  const top = Math.max(84 + topExtra, L.height * 0.14 + topExtra);
  const bottom = Math.min(L.height * 0.9, L.height - bottomReserve);
  return { x0: L.width * x0f, x1: L.width * x1f, top, bottom: Math.max(bottom, top + 120) };
}

/** Teller arası en fazla `maxGap` piksel olsun diye bölgeyi ortalayarak daralt. */
function capSpacing(r: Region, n: number, maxGap: number): Region {
  if (n < 2) return r;
  const width = r.x1 - r.x0;
  const capped = Math.min(width, maxGap * (n - 1));
  const cx = (r.x0 + r.x1) / 2;
  return { ...r, x0: cx - capped / 2, x1: cx + capped / 2 };
}

/**
 * Var olan telleri yeni konum/notalara taşı; sayı değiştiyse yeniden oluştur.
 * Telleri yeniden kullanmak titreşimlerin ve kimliklerin korunmasını sağlar.
 */
function syncStrings(host: ModeHost, positions: { a: Point; b: Point }[], midis: number[], now: number): HarpString[] {
  const strings = host.strings.length === positions.length ? host.strings : [];
  const out = positions.map((p, i) => {
    const s = strings[i] ?? new HarpString(p.a, p.b, midis[i], now);
    s.a = { ...p.a };
    s.b = { ...p.b };
    s.midi = midis[i];
    s.dying = null;
    return s;
  });
  host.strings = out;
  return out;
}

function stringCountFor(L: Layout, wide: number, medium: number, narrow: number): number {
  if (L.width >= 1000) return wide;
  if (L.width >= 640) return medium;
  return narrow;
}

/** Gamdan `start` ve üzerindeki ilk `n` nota. */
export function scaleNotes(scale: ScaleId, root: number, start: number, n: number): number[] {
  const steps = SCALES[scale].steps;
  const out: number[] = [];
  for (let m = start; out.length < n && m < 128; m++) {
    if (steps.includes((((m - root) % 12) + 12) % 12)) out.push(m);
  }
  return out;
}

function pcName(midi: number): string {
  return ROOT_NAMES[((midi % 12) + 12) % 12];
}

// ---------------------------------------------------------------- Arp

export class HarpMode implements ModeController {
  readonly id = "harp" as const;

  build(host: ModeHost, now: number): void {
    const L = host.layout;
    const { harpScale, root, showNotes } = host.modeSettings;
    const n = stringCountFor(L, 12, 10, 8);
    // 5 notalı gamlarda iki oktav Do3'ten, 7+ notalı gamlarda bir oktav yukarıdan.
    const start = 48 + root + (SCALES[harpScale].steps.length >= 7 ? 12 : 0);
    const midis = scaleNotes(harpScale, root, start, n);
    const region = capSpacing(playRegion(L, 0.1, 0.9), n, 120);
    const strings = syncStrings(host, harpPositions(n, region), midis, now);
    strings.forEach((s) => {
      s.hueOverride = null;
      s.label = showNotes ? pcName(s.midi) : null;
    });
  }

  drawBack(ctx: CanvasRenderingContext2D, host: ModeHost): void {
    drawHarpFrame(ctx, host.strings, 280);
  }
}

// ---------------------------------------------------------------- Akor

const PAD_DWELL_MS = 70;

export class ChordMode implements ModeController {
  readonly id = "chord" as const;
  private chords: ChordDef[] = [];
  active = 0;
  private pads: PadBox[] = [];
  private hoverIdx = -1;
  private hoverSince = 0;
  private padOn = false;

  build(host: ModeHost, now: number): void {
    const L = host.layout;
    const { chordKey, root, chordPad } = host.modeSettings;
    this.chords = chordSet(chordKey, root);
    if (this.active >= this.chords.length) this.active = 0;

    // Sol: akor kutuları
    const region = playRegion(L, 0, 1);
    const count = this.chords.length;
    const gap = 10;
    const padW = Math.min(190, Math.max(76, L.width * 0.19));
    const padH = Math.min(84, (region.bottom - region.top - gap * (count - 1)) / count);
    const totalH = padH * count + gap * (count - 1);
    const y0 = (region.top + region.bottom) / 2 - totalH / 2;
    const x = Math.max(12, L.width * 0.03);
    const prevPulse = this.pads.map((p) => p.pulseAt);
    this.pads = this.chords.map((c, i) => ({
      x,
      y: y0 + i * (padH + gap),
      w: padW,
      h: padH,
      label: c.label,
      hue: midiToHue(60 + c.root),
      active: i === this.active,
      hover: 0,
      pulseAt: prevPulse[i] ?? -Infinity,
    }));

    // Sağ: teller
    const n = stringCountFor(L, 10, 9, 7);
    const x0 = (x + padW + 36) / L.width;
    const strRegion = capSpacing(playRegion(L, Math.max(0.3, x0 + 0.04), 0.94), n, 110);
    syncStrings(host, harpPositions(n, strRegion), voiceChord(this.chords[this.active], n), now);
    this.relabel(host);

    this.padOn = chordPad;
    host.audio.setPad?.(chordPad ? padVoicing(this.chords[this.active]) : null);
  }

  private relabel(host: ModeHost): void {
    for (const s of host.strings) {
      s.hueOverride = null;
      s.label = host.modeSettings.showNotes ? pcName(s.midi) : null;
    }
  }

  select(host: ModeHost, i: number, now: number): void {
    if (i < 0 || i >= this.chords.length || i === this.active) return;
    this.active = i;
    const chord = this.chords[i];
    const midis = voiceChord(chord, host.strings.length);
    host.strings.forEach((s, k) => {
      if (s.midi !== midis[k]) {
        s.midi = midis[k];
        s.pluck(0.5, 3, k % 2 ? 1 : -1, 0.35, now);
      }
    });
    this.relabel(host);
    this.pads.forEach((p, k) => (p.active = k === i));
    const pad = this.pads[i];
    pad.pulseAt = now;
    host.sparks.emit(pad.x + pad.w / 2, pad.y + pad.h / 2, 18, { hue: pad.hue, speed: 200 });
    if (this.padOn) host.audio.setPad?.(padVoicing(chord));
    host.notify();
  }

  update(host: ModeHost, hands: TrackedHand[], now: number): void {
    let idx = -1;
    for (const h of hands) {
      if (!h.visible) continue;
      const tip = h.pts[8];
      const k = this.pads.findIndex((p) => tip.x >= p.x - 8 && tip.x <= p.x + p.w + 8 && tip.y >= p.y - 4 && tip.y <= p.y + p.h + 4);
      if (k >= 0) {
        idx = k;
        break;
      }
    }
    if (idx !== this.hoverIdx) {
      this.hoverIdx = idx;
      this.hoverSince = now;
    }
    this.pads.forEach((p, k) => {
      const target = k === idx ? 1 : 0;
      p.hover += (target - p.hover) * 0.35;
    });
    if (idx >= 0 && now - this.hoverSince >= PAD_DWELL_MS) this.select(host, idx, now);
  }

  drawBack(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void {
    drawHarpFrame(ctx, host.strings, this.pads[this.active]?.hue ?? 200);
    drawPads(ctx, this.pads, now);
  }

  status(): ModeStatus {
    return { chord: this.chords[this.active]?.label };
  }

  dispose(host: ModeHost): void {
    host.audio.setPad?.(null);
  }
}

// ---------------------------------------------------------------- 3B Arp

/**
 * Teller derinlikte dizilir: üstteki tel kameraya en yakın katmanda, alttaki
 * en uzak katmanda. Bir tel ancak parmak onu geçerken el o telin
 * derinliğindeyse çalar. Böylece yukarı-aşağı giderken yoldaki teller sessiz
 * kalır; tıpkı gerçek bir arpta teller arasında parmağı geri çekmek gibi.
 *
 * Derinlik, elin görüntüdeki büyüklüğünün rahat duruşa oranıyla ölçülür
 * (bkz. depth.ts). Katmanlar log ölçekte eşit aralıklıdır.
 */
export class DepthHarpMode implements ModeController {
  readonly id = "depth" as const;
  readonly needsDepth = true;
  /** el kimliği → bulunduğu katman (tel sırası) */
  private layerByHand = new Map<number, number>();
  /** el kimliği → 0 (yakın) .. 1 (uzak) gösterge konumu */
  private posByHand = new Map<number, number>();
  /** el kimliği → art arda kaç karedir başka bir katman aday */
  private pending = new Map<number, { layer: number; frames: number }>();
  private span = 1.25;

  /**
   * Kaç tel: derinlik ölçümü kaba olduğu için az ve ayırt edilebilir. Tek
   * sayı: rahat duruş tam ortadaki telin katmanına denk gelir.
   */
  static readonly COUNT = 5;

  build(host: ModeHost, now: number): void {
    const L = host.layout;
    const { harpScale, root, depthSensitivity } = host.modeSettings;
    // Yakın/uzak uç oranı: 5 katman için ~%12'lik adımlar (varsayılan).
    this.span = 1.18 + 0.22 * depthSensitivity;
    const n = DepthHarpMode.COUNT;
    const midis = scaleNotes(harpScale, root, 48 + root, n);
    const region = playRegion(L, 0, 1);
    const cx = L.width * 0.47;
    const positions: { a: Point; b: Point }[] = [];
    for (let i = 0; i < n; i++) {
      const t = n > 1 ? i / (n - 1) : 0.5;
      // Perspektif: yakın (üst) teller uzun, uzak (alt) teller kısa.
      const half = Math.min(L.width * 0.4, 560) * (1 - 0.42 * t);
      const y = region.top + 10 + (region.bottom - region.top - 10) * t;
      positions.push({ a: { x: cx - half, y }, b: { x: cx + half, y } });
    }
    const strings = syncStrings(host, positions, midis, now);
    strings.forEach((s, i) => {
      s.hueOverride = 20 + (i / Math.max(1, n - 1)) * 260;
      // Nota adları sağdaki derinlik göstergesinde ve parmak ucunda yazar.
      s.label = null;
    });
  }

  /** Katman i'nin log-oran merkezi: üst = +log(span), alt = −log(span). */
  private center(i: number, n: number): number {
    const t = n > 1 ? i / (n - 1) : 0.5;
    return Math.log(this.span) * (1 - 2 * t);
  }

  update(host: ModeHost, hands: TrackedHand[]): void {
    const n = host.strings.length;
    const band = n > 1 ? (2 * Math.log(this.span)) / (n - 1) : 1;
    const seen = new Set<number>();
    for (const h of hands) {
      const r = host.handDepth(h);
      if (r === null || !h.visible) continue;
      seen.add(h.id);
      const lr = Math.log(r);
      this.posByHand.set(h.id, (Math.log(this.span) - lr) / (2 * Math.log(this.span)));
      // En yakın katman; geçişte histerezis: ölçüm titreşince katman zıplamasın.
      let nearest = 0;
      for (let i = 1; i < n; i++) if (Math.abs(lr - this.center(i, n)) < Math.abs(lr - this.center(nearest, n))) nearest = i;
      const cur = this.layerByHand.get(h.id);
      // Katman değiştirmek için sınırı biraz aşmak (%68) ve bunun iki karedir
      // sürmesi gerekir: ölçüm titreşince katman zıplamaz.
      if (cur === undefined) {
        this.layerByHand.set(h.id, nearest);
      } else if (nearest !== cur && Math.abs(lr - this.center(cur, n)) > band * 0.68) {
        const p = this.pending.get(h.id);
        const frames = p && p.layer === nearest ? p.frames + 1 : 1;
        if (frames >= 2) {
          this.layerByHand.set(h.id, nearest);
          this.pending.delete(h.id);
        } else {
          this.pending.set(h.id, { layer: nearest, frames });
        }
      } else {
        this.pending.delete(h.id);
      }
    }
    this.layerByHand.forEach((_, id) => {
      if (!seen.has(id)) this.layerByHand.delete(id);
    });
    this.posByHand.forEach((_, id) => {
      if (!seen.has(id)) this.posByHand.delete(id);
    });
    // Elin bulunduğu katmandaki tel parlasın.
    host.strings.forEach((s, i) => {
      let active = false;
      this.layerByHand.forEach((layer) => {
        if (layer === i) active = true;
      });
      s.ready += ((active ? 1 : 0) - s.ready) * 0.35;
    });
  }

  allowPluck(host: ModeHost, s: HarpString, hand: TrackedHand): boolean {
    return this.layerByHand.get(hand.id) === host.strings.indexOf(s);
  }

  /** Test ve arayüz için: elin katmanı. */
  layerOf(handId: number): number | undefined {
    return this.layerByHand.get(handId);
  }

  drawFront(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void {
    const L = host.layout;
    const strings = host.strings;
    if (!strings.length) return;
    const top = strings[0].a.y;
    const bottom = strings[strings.length - 1].a.y;
    const active = new Set<number>();
    this.layerByHand.forEach((l) => active.add(l));
    const marks = strings.map((s, i) => ({
      pos: strings.length > 1 ? i / (strings.length - 1) : 0.5,
      hue: s.hue,
      label: pcName(s.midi),
      active: active.has(i),
    }));
    const cursors: { pos: number; hue: number }[] = [];
    this.posByHand.forEach((pos, id) => {
      const layer = this.layerByHand.get(id);
      cursors.push({ pos, hue: layer !== undefined ? strings[layer].hue : 200 });
    });
    drawDepthRuler(ctx, L.width - Math.max(34, L.width * 0.045), top, bottom, marks, cursors, now);
  }

  /** Parmak ucunun yanında hangi katmanda olduğunu yaz. */
  drawHandLabels(ctx: CanvasRenderingContext2D, host: ModeHost, hands: TrackedHand[]): void {
    for (const h of hands) {
      const layer = this.layerByHand.get(h.id);
      if (layer === undefined || !h.visible) continue;
      const s = host.strings[layer];
      if (!s) continue;
      const tip = h.pts[8];
      drawLabel(ctx, tip.x + 34, tip.y - 18, pcName(s.midi), s.hue, 0.95);
    }
  }
}

// ---------------------------------------------------------------- Eğitim

/** Doğru vuruştan hemen sonra yan tellere sürtmek hata sayılmasın. */
const FOLLOW_THROUGH_MS = 260;
/** Aynı nota art arda geliyorsa, tek hareketin iki kez sayılmaması için. */
const REPEAT_GAP_MS = 170;

interface Target {
  midi: number;
}

export class LearnMode implements ModeController {
  readonly id = "learn" as const;
  readonly pluckStyle = "aimed" as const;
  song: Song;
  private targets: Target[] = [];
  index = 0;
  mistakes = 0;
  finished = false;
  private startedAt: number | null = null;
  private finishedAt = 0;
  private lastHitAt = -Infinity;
  private demo: { start: number; next: number; times: number[]; cursor: number; end: number } | null = null;
  private hueByMidi = new Map<number, number>();
  private labelByMidi = new Map<number, string>();

  constructor(songId: string) {
    this.song = getSong(songId) ?? SONGS[0];
    this.reset();
  }

  setSong(songId: string): void {
    this.song = getSong(songId) ?? SONGS[0];
    this.reset();
  }

  reset(): void {
    this.targets = this.song.notes.filter((n) => n.midi !== null).map((n) => ({ midi: n.midi as number }));
    this.index = 0;
    this.mistakes = 0;
    this.finished = false;
    this.startedAt = null;
    this.lastHitAt = -Infinity;
    this.demo = null;
  }

  build(host: ModeHost, now: number): void {
    const L = host.layout;
    const pitches = songPitches(this.song);
    const n = pitches.length;
    // Üstte nota şeridine yer bırak.
    // Altta eğitim çubuğuna (şarkı adı, ilerleme, ipucu) yer bırak.
    const region = capSpacing(playRegion(L, 0.08, 0.92, 64, 150), n, 130);
    const strings = syncStrings(host, harpPositions(n, region), pitches, now);

    // Her tele ayrı, kolay ayırt edilen bir renk (gökkuşağı) ve ad.
    this.hueByMidi.clear();
    this.labelByMidi.clear();
    const pcCount = new Map<number, number>();
    pitches.forEach((m) => pcCount.set(m % 12, (pcCount.get(m % 12) ?? 0) + 1));
    strings.forEach((s, i) => {
      const hue = n > 1 ? 15 + (i / (n - 1)) * 285 : 200;
      s.hueOverride = hue;
      const name = (pcCount.get(s.midi % 12) ?? 0) > 1 ? noteName(s.midi) : pcName(s.midi);
      s.label = name;
      this.hueByMidi.set(s.midi, hue);
      this.labelByMidi.set(s.midi, name);
    });
  }

  private stringFor(host: ModeHost, midi: number): HarpString | undefined {
    return host.strings.find((s) => s.midi === midi);
  }

  startDemo(host: ModeHost, now: number): void {
    this.reset();
    const spb = 60 / this.song.bpm;
    const times: number[] = [];
    let t = 0.4;
    for (const n of this.song.notes) {
      times.push(t);
      t += n.beats * spb;
    }
    this.demo = { start: now, next: 0, times, cursor: 0, end: (t + 0.6) * 1000 };
    host.notify();
  }

  stopDemo(host: ModeHost): void {
    if (!this.demo) return;
    this.demo = null;
    this.reset();
    host.notify();
  }

  tick(host: ModeHost, now: number): void {
    const d = this.demo;
    if (!d) return;
    const notes = this.song.notes;
    while (d.next < notes.length && now >= d.start + d.times[d.next] * 1000) {
      const note = notes[d.next];
      if (note.midi !== null) {
        const s = this.stringFor(host, note.midi);
        if (s) host.playString(s, 0.6);
        d.cursor = notes.slice(0, d.next + 1).filter((x) => x.midi !== null).length - 1;
      }
      d.next++;
    }
    if (now >= d.start + d.end) {
      this.demo = null;
      this.reset();
      host.notify();
    }
  }

  onPluck(host: ModeHost, s: HarpString, _velocity: number, now: number, programmatic: boolean): void {
    if (programmatic || this.demo || this.finished) return;
    const target = this.targets[this.index];
    if (!target) return;
    if (this.startedAt === null) this.startedAt = now;
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };

    if (s.midi === target.midi) {
      const prev = this.targets[this.index - 1];
      if (prev && prev.midi === target.midi && now - this.lastHitAt < REPEAT_GAP_MS) return;
      this.lastHitAt = now;
      this.index++;
      s.flash(140, now);
      host.sparks.emit(mid.x, mid.y, 26, { hue: s.hue, speed: 260 });
      if (this.index >= this.targets.length) {
        this.finished = true;
        this.finishedAt = now;
        for (const t of host.strings) host.sparks.emitAlong(t.a.x, t.a.y, t.b.x, t.b.y, 22, t.hue, 260);
      }
      host.notify();
      return;
    }
    if (now - this.lastHitAt < FOLLOW_THROUGH_MS) return;
    this.mistakes++;
    s.flash(0, now);
    host.notify();
  }

  drawBack(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void {
    drawHarpFrame(ctx, host.strings, 200);
    const cur = this.demo ? this.targets[this.demo.cursor] : this.targets[this.index];
    if (!cur || this.finished) return;
    const s = this.stringFor(host, cur.midi);
    if (s) drawTarget(ctx, s, now, this.demo ? 0.55 : 1);
    if (!this.demo) {
      // Sıradaki farklı nota: soluk ön gösterim.
      const nxt = this.targets.slice(this.index + 1).find((t) => t.midi !== cur.midi);
      const ns = nxt && this.stringFor(host, nxt.midi);
      if (ns && ns !== s) drawTarget(ctx, ns, now, 0.25);
    }
  }

  drawFront(ctx: CanvasRenderingContext2D, host: ModeHost, now: number): void {
    if (this.finished) return;
    const L = host.layout;
    const pos = this.demo ? this.demo.cursor : this.index;
    const from = Math.max(0, pos - 2);
    const to = Math.min(this.targets.length, pos + 8);
    const lane: LaneNote[] = [];
    for (let i = from; i < to; i++) {
      const m = this.targets[i].midi;
      lane.push({
        label: this.labelByMidi.get(m) ?? noteName(m),
        hue: this.hueByMidi.get(m) ?? 200,
        state: i < pos ? "done" : i === pos ? "current" : "next",
      });
    }
    drawLane(ctx, lane, L.width / 2, Math.max(104, L.height * 0.14 + 22), now, L.width - 32);
  }

  status(now: number): ModeStatus {
    const end = this.finished ? this.finishedAt : now;
    return {
      lesson: {
        songId: this.song.id,
        title: this.song.title,
        index: this.demo ? this.demo.cursor : this.index,
        total: this.targets.length,
        mistakes: this.mistakes,
        finished: this.finished,
        demo: !!this.demo,
        elapsedMs: this.startedAt === null ? 0 : Math.max(0, end - this.startedAt),
      },
    };
  }
}

export function createMode(mode: Exclude<Mode, "free">, songId: string): ModeController {
  if (mode === "harp") return new HarpMode();
  if (mode === "depth") return new DepthHarpMode();
  if (mode === "chord") return new ChordMode();
  return new LearnMode(songId);
}

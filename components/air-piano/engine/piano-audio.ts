/**
 * Piyano sesi.
 *
 * Gerçek bir konser piyanosunun (Salamander Grand Piano, CC BY 3.0) her üç
 * yarım seste bir kaydedilmiş notası kullanılır; aradaki notalar en yakın
 * kaydın perdesi kaydırılarak (playbackRate) elde edilir. Tek bir vuruş
 * şiddeti katmanı olduğu için yumuşak basışlar hem kısık hem daha koyu
 * (alçak geçiren süzgeç) çalınır: gerçek piyanodaki gibi.
 *
 * Kayıtlar yüklenene kadar ya da yüklenemezse sentezlenmiş bir yedek piyano
 * sesi çalar; kullanıcı hiçbir zaman sessiz kalmaz.
 */

import { makeImpulseResponse } from "@/components/air-harp/engine/audio";
import { midiToFreq } from "@/components/air-harp/engine/scale";

export const SAMPLE_BASE = "/vendor/air-piano/salamander/";

/** [dosya adı, MIDI] — Do1'den La7'ye, her küçük üçlüde bir kayıt. */
export const SAMPLE_FILES: [string, number][] = (() => {
  const out: [string, number][] = [];
  const names: [string, number][] = [
    ["C", 0],
    ["Ds", 3],
    ["Fs", 6],
    ["A", 9],
  ];
  for (let o = 1; o <= 7; o++) for (const [n, pc] of names) out.push([`${n}${o}`, (o + 1) * 12 + pc]);
  return out;
})();

/** En yakın kayıt (eşitlikte alttaki: yukarı kaydırmak daha doğal duyulur). */
export function nearestSample(midi: number, available: number[]): number | null {
  let best: number | null = null;
  for (const s of available) {
    if (best === null || Math.abs(s - midi) < Math.abs(best - midi) || (Math.abs(s - midi) === Math.abs(best - midi) && s < best)) best = s;
  }
  return best;
}

// ---------------------------------------------------------------- önden indirme

const rawCache = new Map<string, Promise<ArrayBuffer>>();

function fetchRaw(name: string): Promise<ArrayBuffer> {
  let p = rawCache.get(name);
  if (!p) {
    p = fetch(`${SAMPLE_BASE}${name}.mp3`).then((r) => {
      if (!r.ok) throw new Error(`${name}: ${r.status}`);
      return r.arrayBuffer();
    });
    p.catch(() => rawCache.delete(name));
    rawCache.set(name, p);
  }
  return p;
}

/** Sıralama: verilen aralığa yakın kayıtlar önce. */
function ordered(lo: number, hi: number): [string, number][] {
  const mid = (lo + hi) / 2;
  return [...SAMPLE_FILES].sort((a, b) => {
    const da = a[1] >= lo - 3 && a[1] <= hi + 3 ? 0 : 1;
    const db = b[1] >= lo - 3 && b[1] <= hi + 3 ? 0 : 1;
    return da - db || Math.abs(a[1] - mid) - Math.abs(b[1] - mid);
  });
}

/** Giriş ekranındayken kayıtları indirmeye başla (çözümleme sonra). */
export function prefetchSamples(onProgress?: (ratio: number) => void): Promise<void> {
  const list = ordered(48, 84);
  let done = 0;
  return Promise.all(
    list.map(([name]) =>
      fetchRaw(name)
        .catch(() => undefined)
        .finally(() => onProgress?.(++done / list.length)),
    ),
  ).then(() => undefined);
}

// ---------------------------------------------------------------- ses motoru

interface Voice {
  id: number;
  midi: number;
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Parmak hâlâ basılı mı */
  held: boolean;
  releasing: boolean;
  startedAt: number;
}

const MAX_VOICES = 40;

export class PianoAudio {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private samples = new Map<number, AudioBuffer>();
  private synthCache = new Map<number, AudioBuffer>();
  private voices: Voice[] = [];
  private nextId = 1;
  private sustain = false;
  private muted = false;
  private volume = 0.85;
  /** Stereo için klavye aralığı. */
  range = { lo: 48, hi: 84 };

  constructor() {
    const Ctor: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor({ latencyHint: "interactive" });
    const ctx = this.ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.8;
    const dry = ctx.createGain();
    dry.gain.value = 0.92;
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulseResponse(ctx, 2.2);
    const wet = ctx.createGain();
    wet.gain.value = 0.2;
    const sendHp = ctx.createBiquadFilter();
    sendHp.type = "highpass";
    sendHp.frequency.value = 220;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.bus.connect(dry).connect(comp);
    this.bus.connect(sendHp).connect(conv).connect(wet).connect(comp);
    comp.connect(this.master).connect(ctx.destination);
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== "running") {
      try {
        await this.ctx.resume();
      } catch {
        /* kullanıcı etkileşimi gerekiyor */
      }
    }
  }

  /** Kayıtları indirip çöz; önce klavye aralığındakiler. */
  async load(onProgress?: (ratio: number) => void): Promise<void> {
    const list = ordered(this.range.lo, this.range.hi);
    let done = 0;
    await Promise.all(
      list.map(async ([name, midi]) => {
        try {
          const raw = await fetchRaw(name);
          // decodeAudioData ArrayBuffer'ı tüketir: kopyasını ver.
          const buf = await this.ctx.decodeAudioData(raw.slice(0));
          this.samples.set(midi, buf);
        } catch {
          /* bu nota için sentez yedeği çalar */
        } finally {
          onProgress?.(++done / list.length);
        }
      }),
    );
  }

  get loadedCount(): number {
    return this.samples.size;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyMaster();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    this.applyMaster();
  }

  private applyMaster(): void {
    this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
  }

  getRecordStream(): MediaStream {
    if (!this.recordDest) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.recordDest);
    }
    return this.recordDest.stream;
  }

  /** Notayı çal; dönen kimlikle `noteOff` çağrılır. */
  noteOn(midi: number, velocity: number): number {
    const ctx = this.ctx;
    if (ctx.state !== "running") return 0;
    const v = Math.min(1, Math.max(0.05, velocity));
    const t = ctx.currentTime;

    // Aynı tuşa tekrar basıldı: önceki ses hızla sönsün (gerçek piyano teli yeniden vurulur).
    for (const old of this.voices) if (old.midi === midi && !old.releasing) this.release(old, 0.03);

    let buffer: AudioBuffer;
    let rate = 1;
    const sampleMidi = nearestSample(midi, Array.from(this.samples.keys()));
    if (sampleMidi !== null && Math.abs(sampleMidi - midi) <= 4) {
      buffer = this.samples.get(sampleMidi)!;
      rate = Math.pow(2, (midi - sampleMidi) / 12);
    } else {
      buffer = this.synth(midi);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 700 + 11000 * Math.pow(v, 1.4);
    lp.Q.value = 0.5;
    const gain = ctx.createGain();
    gain.gain.value = (0.1 + 0.9 * Math.pow(v, 1.5)) * 0.9;
    const pan = ctx.createStereoPanner();
    const span = Math.max(1, this.range.hi - this.range.lo);
    pan.pan.value = Math.max(-0.6, Math.min(0.6, ((midi - this.range.lo) / span - 0.5) * 1.1));
    src.connect(lp).connect(gain).connect(pan).connect(this.bus);
    src.start(t);

    const voice: Voice = { id: this.nextId++, midi, src, gain, held: true, releasing: false, startedAt: t };
    src.onended = () => {
      pan.disconnect();
      this.voices = this.voices.filter((x) => x !== voice);
    };
    this.voices.push(voice);
    while (this.voices.filter((x) => !x.releasing).length > MAX_VOICES) {
      const oldest = this.voices.find((x) => !x.releasing);
      if (!oldest) break;
      this.release(oldest, 0.05);
    }
    return voice.id;
  }

  noteOff(id: number): void {
    const voice = this.voices.find((x) => x.id === id);
    if (!voice) return;
    voice.held = false;
    if (!this.sustain) this.release(voice);
  }

  /** Notayı pedaldan bağımsız, çok hızlı sustur. */
  cancel(id: number): void {
    const voice = this.voices.find((x) => x.id === id);
    if (voice) this.release(voice, 0.012);
  }

  /** Sürdürme pedalı: açıkken bırakılan tuşlar da çınlamaya devam eder. */
  setSustain(on: boolean): void {
    this.sustain = on;
    if (!on) for (const v of this.voices) if (!v.held && !v.releasing) this.release(v);
  }

  allNotesOff(): void {
    for (const v of this.voices) this.release(v, 0.05);
  }

  private release(voice: Voice, tc?: number): void {
    if (voice.releasing) return;
    voice.releasing = true;
    const t = this.ctx.currentTime;
    // Tiz notalarda gerçek piyanoda sönümleyici yoktur: daha uzun bırakış.
    const timeConst = tc ?? (voice.midi >= 89 ? 0.35 : 0.1);
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.setTargetAtTime(0, t, timeConst);
    try {
      voice.src.stop(t + timeConst * 8);
    } catch {
      /* zaten durmuş */
    }
  }

  /** Yedek: kısmi seslerden (hafif uyumsuz, gerçek tel gibi) sentez piyano. */
  private synth(midi: number): AudioBuffer {
    const hit = this.synthCache.get(midi);
    if (hit) return hit;
    const sr = this.ctx.sampleRate;
    const f0 = midiToFreq(midi);
    const dur = Math.max(1.5, Math.min(6, 9 - (midi - 36) * 0.09));
    const len = Math.round(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    const B = 0.0004;
    for (let n = 1; n <= 10; n++) {
      const fn = f0 * n * Math.sqrt(1 + B * n * n);
      if (fn > sr / 2.2) break;
      const amp = 0.5 / Math.pow(n, 1.2);
      const tau = (dur / 2.5) / (1 + 0.35 * (n - 1));
      const w = (2 * Math.PI * fn) / sr;
      for (let i = 0; i < len; i++) d[i] += amp * Math.sin(w * i) * Math.exp(-i / sr / tau);
    }
    // Çekiç vuruşu: çok kısa gürültü
    const clickLen = Math.round(sr * 0.006);
    for (let i = 0; i < clickLen; i++) d[i] += (Math.random() * 2 - 1) * 0.25 * (1 - i / clickLen);
    // Yumuşak başlangıç (tık önleme)
    for (let i = 0; i < 64; i++) d[i] *= i / 64;
    this.synthCache.set(midi, buf);
    return buf;
  }

  async dispose(): Promise<void> {
    this.allNotesOff();
    try {
      await this.ctx.close();
    } catch {
      /* zaten kapalı */
    }
  }
}

/**
 * Tel sesi motoru (Web Audio).
 *
 * Her tel vuruşu Karplus-Strong fiziksel tel modeliyle üretilir: gürültü
 * darbesi bir gecikme hattında dolaşır, her turda biraz süzülüp söner ve
 * gerçek bir telin harmoniklerini kendiliğinden oluşturur. Üretilen ses
 * nota + parlaklık + vuruş noktası kovasına göre önbelleğe alınır; aynı nota
 * ikinci kez çalındığında yalnızca bir AudioBufferSourceNode başlatılır.
 *
 * Gecikme hattı tam sayı örnek uzunluğunda olmak zorunda olduğundan tiz
 * notalarda perde kayar (Do7'de ~%2). Bunu playbackRate ile düzeltiyoruz.
 *
 * Zincir: ses kaynakları → panner → bus → (kuru + yankı) → kompresör → ana çıkış
 */

import { midiToFreq } from "./scale";

export type Timbre = "harp" | "crystal" | "electric";

export const TIMBRES: Record<Timbre, { label: string }> = {
  harp: { label: "Arp" },
  crystal: { label: "Kristal" },
  electric: { label: "Elektro" },
};

interface Voice {
  sources: AudioBufferSourceNode[];
  gain: GainNode;
  startedAt: number;
}

interface RenderedNote {
  buffer: AudioBuffer;
  rate: number;
}

const MAX_VOICES = 36;

export interface PluckOptions {
  midi: number;
  /** 0..1 — vuruş şiddeti */
  velocity: number;
  /** -1 (sol) .. 1 (sağ) */
  pan: number;
  /** 0..1 — telin neresine vuruldu (uçlara yakın = daha parlak/ince ses) */
  position: number;
}

export class HarpAudio {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private readonly cache = new Map<string, RenderedNote>();
  private voices: Voice[] = [];
  private muted = false;
  private volume = 0.85;
  timbre: Timbre = "harp";
  private pad: { oscs: OscillatorNode[]; gain: GainNode; key: string } | null = null;

  constructor() {
    const Ctor: typeof AudioContext =
      window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new Ctor({ latencyHint: "interactive" });
    const ctx = this.ctx;

    this.bus = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = 0.9;
    const convolver = ctx.createConvolver();
    convolver.buffer = makeImpulseResponse(ctx, 2.8);
    const wet = ctx.createGain();
    wet.gain.value = 0.34;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;

    // Temel frekansın altındaki boğuk enerjiyi temizle (en pes nota Do2 ≈ 65 Hz).
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 58;
    hp.Q.value = 0.7;
    // Yankıya yalnızca orta frekanslar gitsin: pes notalar çamurlaşmaz, tizler cızırdamaz.
    const sendHp = ctx.createBiquadFilter();
    sendHp.type = "highpass";
    sendHp.frequency.value = 180;
    const sendLp = ctx.createBiquadFilter();
    sendLp.type = "lowpass";
    sendLp.frequency.value = 6500;

    this.bus.connect(hp);
    hp.connect(dry).connect(comp);
    hp.connect(sendHp).connect(sendLp).connect(convolver).connect(wet).connect(comp);
    comp.connect(this.master).connect(ctx.destination);
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== "running") {
      try {
        await this.ctx.resume();
      } catch {
        /* kullanıcı etkileşimi olmadan açılamaz; bir sonraki tıklamada tekrar denenir */
      }
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMaster();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    this.applyMaster();
  }

  private applyMaster(): void {
    const target = this.muted ? 0 : this.volume;
    this.master.gain.setTargetAtTime(target, this.ctx.currentTime, 0.03);
  }

  /** Kayıt için ses akışı (MediaRecorder'a eklenir). */
  getRecordStream(): MediaStream {
    if (!this.recordDest) {
      this.recordDest = this.ctx.createMediaStreamDestination();
      this.master.connect(this.recordDest);
    }
    return this.recordDest.stream;
  }

  pluck({ midi, velocity, pan, position }: PluckOptions): void {
    if (this.ctx.state !== "running") return;
    const v = Math.min(1, Math.max(0.05, velocity));
    const brightBucket = Math.min(3, Math.floor(v * 4));
    const posBucket = position < 0.18 || position > 0.82 ? 0 : position < 0.33 || position > 0.67 ? 1 : 2;
    const note = this.render(midi, brightBucket, posBucket);

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.value = 0.16 + 0.84 * Math.pow(v, 1.3);
    gain.connect(this.bus);

    // İki hafif akortsuz kopya + stereo açılım → videodaki "dalgalanan", geniş ses.
    const sources: AudioBufferSourceNode[] = [];
    const spread = 0.22;
    const detunes = [-0.0016, 0.0016];
    detunes.forEach((d, i) => {
      const src = ctx.createBufferSource();
      src.buffer = note.buffer;
      src.playbackRate.value = note.rate * (1 + d);
      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(pan + (i === 0 ? -spread : spread), -1, 1);
      const half = ctx.createGain();
      half.gain.value = 0.55;
      src.connect(half).connect(panner).connect(gain);
      src.start(now);
      sources.push(src);
    });

    const voice: Voice = { sources, gain, startedAt: now };
    sources[0].onended = () => {
      gain.disconnect();
      this.voices = this.voices.filter((x) => x !== voice);
    };
    this.voices.push(voice);

    if (this.voices.length > MAX_VOICES) {
      const oldest = this.voices.shift();
      if (oldest) this.fadeOut(oldest);
    }
  }

  /**
   * Akor modunda arkada süren yumuşak "pad" sesi. Her nota iki hafif akortsuz
   * testere dalga; alçak geçiren süzgeçle yumuşatılır. Akor değişince eski
   * ses yavaşça söner, yenisi yavaşça gelir (çapraz geçiş).
   */
  setPad(midis: number[] | null): void {
    const key = midis ? midis.join(",") : "";
    if (this.pad?.key === key) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (this.pad) {
      const old = this.pad;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(old.gain.gain.value, t);
      old.gain.gain.linearRampToValueAtTime(0, t + 0.6);
      old.oscs.forEach((o) => {
        try {
          o.stop(t + 0.65);
        } catch {
          /* zaten durmuş */
        }
      });
      window.setTimeout(() => old.gain.disconnect(), 900);
      this.pad = null;
    }
    if (!midis || !midis.length || ctx.state !== "running") return;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    lp.Q.value = 0.4;
    lp.connect(gain).connect(this.bus);
    const oscs: OscillatorNode[] = [];
    midis.forEach((m, i) => {
      for (const cents of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = midiToFreq(m);
        o.detune.value = cents + (i % 2 ? 2 : -2);
        const g = ctx.createGain();
        // En pes nota biraz daha kısık: çamurlaşmasın.
        g.gain.value = i === 0 ? 0.6 : 1;
        o.connect(g).connect(lp);
        o.start(t);
        oscs.push(o);
      }
    });
    const level = 0.03;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(level, t + 0.7);
    this.pad = { oscs, gain, key };
  }

  /** Tel sürüklenirken nota basamağı değişince çalan yumuşak "tık". */
  tick(midi: number, pan: number): void {
    this.pluck({ midi, velocity: 0.32, pan, position: 0.5 });
  }

  private fadeOut(voice: Voice): void {
    const t = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(t);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, t);
    voice.gain.gain.linearRampToValueAtTime(0, t + 0.06);
    voice.sources.forEach((s) => {
      try {
        s.stop(t + 0.07);
      } catch {
        /* zaten durmuş */
      }
    });
  }

  /** Gamın notalarını boşta önceden üretir; ilk vuruşta takılma olmaz. */
  warm(midis: number[]): void {
    const queue = [...midis];
    const idle: (cb: () => void) => void =
      typeof window.requestIdleCallback === "function"
        ? (cb) => window.requestIdleCallback(() => cb(), { timeout: 400 })
        : (cb) => window.setTimeout(cb, 30);
    const step = () => {
      const m = queue.shift();
      if (m === undefined) return;
      this.render(m, 2, 2);
      idle(step);
    };
    idle(step);
  }

  clearCache(): void {
    this.cache.clear();
  }

  private render(midi: number, brightBucket: number, posBucket: number): RenderedNote {
    const key = `${this.timbre}:${midi}:${brightBucket}:${posBucket}`;
    const hit = this.cache.get(key);
    if (hit) return hit;

    const sr = this.ctx.sampleRate;
    const freq = midiToFreq(midi);
    const bright = (brightBucket + 0.5) / 4;
    const pos = [0.1, 0.25, 0.45][posBucket];
    const { data, rate } = synthesize(this.timbre, sr, freq, bright, pos);
    const buffer = this.ctx.createBuffer(1, data.length, sr);
    buffer.copyToChannel(data, 0);
    const note = { buffer, rate };
    this.cache.set(key, note);
    return note;
  }

  async dispose(): Promise<void> {
    this.setPad(null);
    this.voices.forEach((v) => this.fadeOut(v));
    this.voices = [];
    try {
      await this.ctx.close();
    } catch {
      /* zaten kapalı */
    }
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Sentez: tını, frekans, parlaklık (0..1), vuruş noktası (0..0.5). */
function synthesize(
  timbre: Timbre,
  sr: number,
  freq: number,
  bright: number,
  pos: number,
): { data: Float32Array; rate: number } {
  const period = Math.max(2, Math.round(sr / freq));
  const rate = (period * freq) / sr;
  const loopFreq = sr / period; // buffer içindeki gerçek frekans (rate ile freq'e döner)

  // Pes notalar uzun, tiz notalar kısa çınlar.
  const t60 = clamp(6.2 - 1.45 * Math.log2(freq / 65), 1.3, 6.2);
  const len = Math.round(sr * t60);
  const out = new Float32Array(len);

  if (timbre === "crystal") {
    ksString(out, period, loopFreq, t60, bright * 0.6, pos, 0.5);
    for (let i = 0; i < len; i++) out[i] *= 0.45;
    addBell(out, sr, loopFreq, t60 * 0.9);
  } else if (timbre === "electric") {
    ksString(out, period, loopFreq, t60 * 0.85, Math.min(1, bright + 0.35), pos, 0.5);
    // Yumuşak doyum + bir oktav üst sinüs: daha "elektrikli" bir tel.
    const w = (2 * Math.PI * loopFreq * 2) / sr;
    const tau = t60 * 0.25 * sr;
    for (let i = 0; i < len; i++) {
      const o = Math.sin(w * i) * Math.exp(-i / tau) * 0.18;
      out[i] = Math.tanh((out[i] + o) * 1.9) * 0.8;
    }
  } else {
    ksString(out, period, loopFreq, t60, bright, pos, 0.5);
  }

  finalize(out, sr);
  return { data: out, rate };
}

/** Karplus-Strong tel modeli. */
function ksString(
  out: Float32Array,
  period: number,
  loopFreq: number,
  t60: number,
  bright: number,
  pos: number,
  stretch: number,
): void {
  const len = out.length;
  // Uyarım: tek kutuplu alçak geçiren filtreden geçmiş gürültü.
  const exc = new Float32Array(period);
  const a = 0.18 + 0.78 * bright;
  let y = 0;
  let mean = 0;
  for (let i = 0; i < period; i++) {
    y = a * (Math.random() * 2 - 1) + (1 - a) * y;
    exc[i] = y;
    mean += y;
  }
  mean /= period;
  // Vuruş noktası tarak filtresi: tele nereden vurulduysa o harmonikler söner.
  const shift = Math.max(1, Math.round(pos * period));
  let peak = 1e-6;
  const shaped = new Float32Array(period);
  for (let i = 0; i < period; i++) {
    const v = exc[i] - mean - (exc[(i - shift + period) % period] - mean);
    shaped[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < period && i < len; i++) out[i] = shaped[i] / peak;

  // Her turda kayıp: t60 sürede -60 dB.
  const g = Math.pow(0.001, 1 / (loopFreq * t60));
  for (let i = period; i < len; i++) {
    const prev2 = i - period - 1 >= 0 ? out[i - period - 1] : out[i - period];
    out[i] = g * (stretch * out[i - period] + (1 - stretch) * prev2);
  }
}

/** Çan/kristal kısmi sesleri (harmonik olmayan oranlar). */
function addBell(out: Float32Array, sr: number, f: number, t60: number): void {
  const partials: [number, number, number][] = [
    // [oran, genlik, sönüm çarpanı]
    [1, 0.55, 1],
    [2.0, 0.3, 0.7],
    [2.76, 0.22, 0.5],
    [4.07, 0.14, 0.35],
    [5.4, 0.08, 0.25],
  ];
  const nyq = sr / 2;
  for (const [ratio, amp, decay] of partials) {
    const pf = f * ratio;
    if (pf >= nyq * 0.9) continue;
    const w = (2 * Math.PI * pf) / sr;
    const k = Math.log(1000) / (t60 * decay * sr);
    const phase = Math.random() * Math.PI * 2;
    for (let i = 0; i < out.length; i++) {
      out[i] += amp * Math.sin(w * i + phase) * Math.exp(-k * i);
    }
  }
}

/** Tıkırtısız giriş/çıkış ve seviye normalizasyonu. */
function finalize(out: Float32Array, sr: number): void {
  const fadeIn = Math.round(sr * 0.0015);
  const fadeOut = Math.min(out.length >> 2, Math.round(sr * 0.08));
  let peak = 1e-6;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const norm = 0.62 / peak;
  for (let i = 0; i < out.length; i++) {
    let v = out[i] * norm;
    if (i < fadeIn) v *= i / fadeIn;
    const fromEnd = out.length - 1 - i;
    if (fromEnd < fadeOut) v *= fromEnd / fadeOut;
    out[i] = v;
  }
}

/** Yapay oda yankısı: üstel sönen, zamanla koyulaşan stereo gürültü. */
export function makeImpulseResponse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.round(sr * seconds);
  const pre = Math.round(sr * 0.018);
  const ir = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / (len - pre);
      const env = Math.pow(1 - t, 3.2);
      // Zamanla artan alçak geçirme: kuyruk karardıkça yumuşar.
      const a = 0.9 - 0.75 * t;
      lp = a * (Math.random() * 2 - 1) + (1 - a) * lp;
      d[i] = lp * env;
    }
  }
  return ir;
}

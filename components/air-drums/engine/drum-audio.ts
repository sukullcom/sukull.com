/**
 * Bateri sesi: tarayıcıda sentezlenen bir set.
 *
 * Her parça, açılışta OfflineAudioContext ile birkaç farklı varyasyonda
 * önceden "kaydedilir" (render). Vuruş anında yalnızca hazır bir tampon
 * çalınır: işlemci yükü yok, zamanlama kesin. Aynı parçaya art arda
 * vurulduğunda varyasyonlar sırayla çalınır; makineli tüfek etkisi olmaz.
 *
 * Vuruş gücü (velocity) hem ses düzeyini hem parlaklığı (alçak geçiren
 * süzgeç) belirler: hafif vuruş kısık ve koyu, sert vuruş yüksek ve parlak.
 * Parçalar setteki yerlerine göre sağa-sola yerleşir; trampet, tomlar ve
 * ziller küçük bir oda yankısına gönderilir.
 *
 * İndirilecek ses dosyası yok: lisans derdi yok, ilk vuruş hemen hazır.
 */

import { makeImpulseResponse } from "@/components/air-harp/engine/audio";
import type { PieceId } from "./kit";

/** "stick": bagetin deriye/zile değdiği an duyulan kuru tahta tık (vuruşa eklenir). */
export type SoundId = PieceId | "click" | "clickAccent" | "stick";

const VARIANTS = 3;

/** Parçanın stereo konumu (−1 sol … 1 sağ), ayna görüntüdeki yerine göre. */
const PAN: Record<PieceId, number> = {
  crash: -0.45,
  hihat: -0.55,
  snare: -0.18,
  tom1: -0.08,
  tom2: 0.18,
  floor: 0.42,
  ride: 0.5,
  kick: 0,
};

/** Yankı gönderme düzeyi. */
const SEND: Record<SoundId, number> = {
  kick: 0.04,
  snare: 0.22,
  hihat: 0.08,
  tom1: 0.2,
  tom2: 0.2,
  floor: 0.2,
  crash: 0.18,
  ride: 0.12,
  click: 0,
  clickAccent: 0,
  stick: 0.05,
};

/** Parçanın en hafif vuruştaki süzgeç kesimi (Hz); sert vuruşta açılır. */
const DARK: Record<SoundId, number> = {
  kick: 1800,
  snare: 2600,
  hihat: 4200,
  tom1: 1800,
  tom2: 1600,
  floor: 1300,
  crash: 3800,
  ride: 3400,
  click: 20000,
  clickAccent: 20000,
  stick: 5000,
};

/** Parçanın genel düzeyi (karışım). */
const LEVEL: Record<SoundId, number> = {
  kick: 1.0,
  snare: 0.82,
  hihat: 0.42,
  tom1: 0.75,
  tom2: 0.75,
  floor: 0.8,
  crash: 0.5,
  ride: 0.42,
  click: 0.32,
  clickAccent: 0.42,
  stick: 0.3,
};

// ---------------------------------------------------------------- sentez

type Build = (ctx: OfflineAudioContext, out: AudioNode, v: number) => void;

function noiseBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const len = Math.max(1, Math.round(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

function noise(ctx: OfflineAudioContext, seconds: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, seconds);
  return src;
}

/** Ses düzeyi zarfı: anında yüksel, üstel sön. */
function env(ctx: OfflineAudioContext, peak: number, decay: number, at = 0, attack = 0.0015): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(Math.max(1e-4, peak * 1e-3), at + attack + decay);
  return g;
}

function filter(ctx: OfflineAudioContext, type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
}

function softClip(ctx: OfflineAudioContext, drive: number): WaveShaperNode {
  const ws = ctx.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  ws.curve = curve;
  return ws;
}

/** 808 tarzı metalik ton: oranları uyumsuz altı kare dalga. */
function metal(ctx: OfflineAudioContext, base: number, dur: number, gain = 0.16): GainNode {
  const sum = ctx.createGain();
  sum.gain.value = gain;
  for (const r of [2, 3, 4.16, 5.43, 6.79, 8.21]) {
    const o = ctx.createOscillator();
    o.type = "square";
    o.frequency.value = base * r;
    o.connect(sum);
    o.start(0);
    o.stop(dur);
  }
  return sum;
}

const BUILDS: Record<SoundId, { dur: number; build: Build }> = {
  kick: {
    dur: 0.62,
    build(ctx, out, v) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(150 * v, 0);
      o.frequency.exponentialRampToValueAtTime(56 * v, 0.07);
      o.frequency.exponentialRampToValueAtTime(44 * v, 0.45);
      const g = env(ctx, 1, 0.52);
      const sat = softClip(ctx, 2.2);
      o.connect(g).connect(sat).connect(out);
      o.start(0);
      o.stop(0.6);
      // Tokmak: kısa, parlak tık
      const n = noise(ctx, 0.03);
      const ng = env(ctx, 0.5, 0.012);
      n.connect(filter(ctx, "bandpass", 3200 * v, 0.9)).connect(ng).connect(out);
      n.start(0);
    },
  },
  snare: {
    dur: 0.5,
    build(ctx, out, v) {
      for (const [f, peak, dec, type] of [
        [188, 0.75, 0.13, "triangle"],
        [334, 0.32, 0.07, "sine"],
      ] as const) {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(f * v * 1.08, 0);
        o.frequency.exponentialRampToValueAtTime(f * v, 0.04);
        const g = env(ctx, peak, dec);
        o.connect(g).connect(out);
        o.start(0);
        o.stop(0.3);
      }
      // Tel (gergi teli): süzülmüş gürültü
      const n = noise(ctx, 0.45);
      const ng = env(ctx, 0.85, 0.26);
      n.connect(filter(ctx, "highpass", 1100 * v)).connect(filter(ctx, "lowpass", 9500)).connect(ng).connect(out);
      n.start(0);
      const c = noise(ctx, 0.02);
      const cg = env(ctx, 0.5, 0.008);
      c.connect(filter(ctx, "highpass", 3000)).connect(cg).connect(out);
      c.start(0);
    },
  },
  hihat: {
    dur: 0.16,
    build(ctx, out, v) {
      const m = metal(ctx, 40 * v, 0.16);
      const g = env(ctx, 1, 0.065);
      m.connect(filter(ctx, "bandpass", 10000, 0.8)).connect(filter(ctx, "highpass", 7000)).connect(g).connect(out);
      const n = noise(ctx, 0.12);
      const ng = env(ctx, 0.28, 0.045);
      n.connect(filter(ctx, "highpass", 8500)).connect(ng).connect(out);
      n.start(0);
    },
  },
  tom1: { dur: 0.6, build: tom(205, 0.42) },
  tom2: { dur: 0.7, build: tom(158, 0.52) },
  floor: { dur: 0.95, build: tom(104, 0.75) },
  crash: {
    dur: 2.4,
    build(ctx, out, v) {
      const g = env(ctx, 1, 2.1, 0, 0.002);
      const a = metal(ctx, 52 * v, 2.4, 0.12);
      const b = metal(ctx, 71 * v, 2.4, 0.1);
      const mix = ctx.createGain();
      a.connect(mix);
      b.connect(mix);
      mix.connect(filter(ctx, "bandpass", 6200, 0.45)).connect(filter(ctx, "highpass", 3200)).connect(g).connect(out);
      const n = noise(ctx, 2.4);
      const ng = env(ctx, 0.55, 1.6, 0, 0.002);
      n.connect(filter(ctx, "highpass", 4200)).connect(filter(ctx, "lowpass", 14000)).connect(ng).connect(out);
      n.start(0);
      // Darbe anındaki patlama
      const p = noise(ctx, 0.1);
      const pg = env(ctx, 0.6, 0.06);
      p.connect(filter(ctx, "bandpass", 5000, 0.6)).connect(pg).connect(out);
      p.start(0);
    },
  },
  ride: {
    dur: 2.0,
    build(ctx, out, v) {
      const m = metal(ctx, 61 * v, 2.0, 0.1);
      const g = env(ctx, 0.7, 1.7, 0, 0.002);
      m.connect(filter(ctx, "bandpass", 4600, 1.1)).connect(filter(ctx, "highpass", 2600)).connect(g).connect(out);
      // Çan: uyumsuz sinüs kısmileri
      for (const [f, peak] of [
        [2480, 0.16],
        [3710, 0.1],
        [5230, 0.06],
      ] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = f * v;
        const og = env(ctx, peak, 1.2);
        o.connect(og).connect(out);
        o.start(0);
        o.stop(2);
      }
      const p = noise(ctx, 0.05);
      const pg = env(ctx, 0.4, 0.025);
      p.connect(filter(ctx, "highpass", 6000)).connect(pg).connect(out);
      p.start(0);
    },
  },
  click: { dur: 0.05, build: click(1000) },
  stick: {
    dur: 0.05,
    build(ctx, out, v) {
      // Kuru, kısa tahta tıkı: dar bant gürültü + çok kısa yüksek ton.
      const n = noise(ctx, 0.03);
      const ng = env(ctx, 1, 0.006, 0, 0.0005);
      n.connect(filter(ctx, "bandpass", 2600 * v, 1.6)).connect(ng).connect(out);
      n.start(0);
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = 1750 * v;
      const g = env(ctx, 0.35, 0.01, 0, 0.0005);
      o.connect(g).connect(out);
      o.start(0);
      o.stop(0.04);
    },
  },
  clickAccent: { dur: 0.05, build: click(1600) },
};

function tom(f0: number, decay: number): Build {
  return (ctx, out, v) => {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f0 * v * 1.35, 0);
    o.frequency.exponentialRampToValueAtTime(f0 * v, 0.03);
    o.frequency.exponentialRampToValueAtTime(f0 * v * 0.8, decay);
    const g = env(ctx, 1, decay);
    o.connect(g).connect(softClip(ctx, 1.4)).connect(out);
    o.start(0);
    o.stop(decay + 0.2);
    const o2 = ctx.createOscillator();
    o2.type = "triangle";
    o2.frequency.value = f0 * v * 1.52;
    const g2 = env(ctx, 0.18, decay * 0.4);
    o2.connect(g2).connect(out);
    o2.start(0);
    o2.stop(decay);
    const n = noise(ctx, 0.05);
    const ng = env(ctx, 0.35, 0.025);
    n.connect(filter(ctx, "lowpass", 3500)).connect(ng).connect(out);
    n.start(0);
  };
}

function click(freq: number): Build {
  return (ctx, out) => {
    const o = ctx.createOscillator();
    o.frequency.value = freq;
    const g = env(ctx, 1, 0.03, 0, 0.001);
    o.connect(g).connect(out);
    o.start(0);
    o.stop(0.05);
  };
}

async function render(id: SoundId, sampleRate: number, variant: number): Promise<AudioBuffer> {
  const { dur, build } = BUILDS[id];
  const ctx = new OfflineAudioContext(1, Math.ceil(dur * sampleRate), sampleRate);
  // Varyasyonlar: küçük perde ve tını farkı
  const v = 1 + (variant - (VARIANTS - 1) / 2) * 0.018;
  const out = ctx.createGain();
  out.connect(ctx.destination);
  build(ctx, out, v);
  const buf = await ctx.startRendering();
  normalize(buf, 0.9);
  return buf;
}

function normalize(buf: AudioBuffer, peak: number): void {
  const d = buf.getChannelData(0);
  let max = 0;
  for (let i = 0; i < d.length; i++) max = Math.max(max, Math.abs(d[i]));
  if (max <= 0) return;
  const k = peak / max;
  for (let i = 0; i < d.length; i++) d[i] *= k;
}

/** Vuruş gücünden ses düzeyi: doğal duyulan eğri. */
export function velocityGain(v: number): number {
  const x = Math.min(1, Math.max(0, v));
  return 0.18 + 0.82 * Math.pow(x, 1.4);
}

/** Vuruş gücünden süzgeç kesimi. */
export function velocityCutoff(id: SoundId, v: number): number {
  const dark = DARK[id];
  const x = Math.min(1, Math.max(0, v));
  return dark * Math.pow(18000 / dark, Math.pow(x, 0.8));
}

// ---------------------------------------------------------------- oynatıcı

export class DrumAudio {
  readonly ctx: AudioContext;
  private readonly master: GainNode;
  private readonly bus: GainNode;
  private readonly send: GainNode;
  private readonly buffers = new Map<SoundId, AudioBuffer[]>();
  private readonly rr = new Map<SoundId, number>();
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private volume = 0.85;
  private muted = false;
  /** Çalan hi-hat sesleri: yeni hi-hat eskisini keser (gerçek hi-hat gibi). */
  private hatVoices: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
  /** Zil susturma (crash'i elle tutup kesmek): o an çalan ziller. */
  private cymbalVoices = new Map<PieceId, { src: AudioBufferSourceNode; gain: GainNode }[]>();
  ready = false;

  constructor() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC({ latencyHint: "interactive" });
    const ctx = this.ctx;
    this.bus = ctx.createGain();
    this.send = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulseResponse(ctx, 1.1);
    const sendHp = filterLive(ctx, "highpass", 300);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.002;
    comp.release.value = 0.15;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.bus.connect(comp);
    this.send.connect(sendHp).connect(conv).connect(wet).connect(comp);
    comp.connect(this.master).connect(ctx.destination);
  }

  /** Tüm parçaları önceden render eder. */
  async load(onProgress?: (r: number) => void): Promise<void> {
    const ids = Object.keys(BUILDS) as SoundId[];
    const total = ids.length * VARIANTS;
    let done = 0;
    await Promise.all(
      ids.map(async (id) => {
        const list: AudioBuffer[] = [];
        for (let i = 0; i < VARIANTS; i++) {
          list.push(await render(id, this.ctx.sampleRate, i));
          onProgress?.(++done / total);
        }
        this.buffers.set(id, list);
      }),
    );
    this.ready = true;
  }

  now(): number {
    return this.ctx.currentTime;
  }

  /** Sesin hoparlöre ulaşma gecikmesi (ms). Bluetooth kulaklıkta çok büyür. */
  outputLatencyMs(): number {
    const c = this.ctx as AudioContext & { outputLatency?: number };
    return Math.round(((c.baseLatency || 0) + (c.outputLatency || 0)) * 1000);
  }

  /**
   * Bir parçayı çalar. `when`: AudioContext zamanı (verilmezse hemen).
   * `pan` verilmezse parçanın setteki yeri.
   */
  play(id: SoundId, velocity: number, opts: { when?: number; pan?: number } = {}): void {
    const list = this.buffers.get(id);
    if (!list?.length) return;
    const ctx = this.ctx;
    const when = Math.max(ctx.currentTime, opts.when ?? ctx.currentTime);
    const i = (this.rr.get(id) ?? 0) % list.length;
    this.rr.set(id, i + 1);
    const src = ctx.createBufferSource();
    src.buffer = list[i];
    const gain = ctx.createGain();
    gain.gain.value = velocityGain(velocity) * LEVEL[id];
    const lp = filterLive(ctx, "lowpass", velocityCutoff(id, velocity));
    src.connect(lp).connect(gain);
    let out: AudioNode = gain;
    if (id !== "click" && id !== "clickAccent" && (id !== "stick" || opts.pan !== undefined) && typeof ctx.createStereoPanner === "function") {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, opts.pan ?? PAN[id as PieceId] ?? 0));
      gain.connect(p);
      out = p;
    }
    out.connect(this.bus);
    if (SEND[id] > 0) {
      const s = ctx.createGain();
      s.gain.value = SEND[id];
      out.connect(s).connect(this.send);
    }
    if (id === "hihat") {
      // Önceki hi-hat'ı kısa bir sönümle kes.
      for (const v of this.hatVoices) {
        v.gain.gain.setTargetAtTime(0, when, 0.012);
      }
      this.hatVoices = [{ src, gain }];
    }
    if (id === "crash" || id === "ride") {
      const arr = this.cymbalVoices.get(id) ?? [];
      arr.push({ src, gain });
      if (arr.length > 4) arr.shift();
      this.cymbalVoices.set(id, arr);
      src.onended = () => {
        const a = this.cymbalVoices.get(id);
        if (a) this.cymbalVoices.set(id, a.filter((x) => x.src !== src));
      };
    }
    src.start(when);
  }

  /** Zili sustur (elle tutma). */
  choke(id: PieceId): void {
    const arr = this.cymbalVoices.get(id);
    if (!arr) return;
    for (const v of arr) v.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    this.cymbalVoices.set(id, []);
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

  async dispose(): Promise<void> {
    try {
      await this.ctx.close();
    } catch {
      /* zaten kapalı */
    }
  }
}

function filterLive(ctx: BaseAudioContext, type: BiquadFilterType, freq: number): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  return f;
}

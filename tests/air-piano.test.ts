import { describe, expect, it } from "vitest";

import { HandSet, type ViewMapping } from "@/components/air-harp/engine/hands";
import { getSong, SONGS } from "@/components/air-harp/engine/songs";
import { buildKeyboard, isBlack, keyAt, octavesForFingerGap, overKeys, padRangeToWhites, rangeForNotes, rangeForOctaves, rangePlacing, TIP_DEPTH, whitesForFingerGap } from "@/components/air-piano/engine/keyboard";
import { FallingLesson, LEAD_IN } from "@/components/air-piano/engine/lesson";
import { nearestSample, SAMPLE_FILES } from "@/components/air-piano/engine/piano-audio";
import { PressDetector, type PressEvent } from "@/components/air-piano/engine/press";

// ------------------------------------------------------------ sanal el

/**
 * "Teslim olur gibi" kalkık el: avuç kameraya dönük, parmaklar yukarıda.
 * Koordinatlar video pikseli; z eksi = kameraya yakın (MediaPipe gibi).
 * curl[i]: parmağın toplam bükülmesi (derece), kameraya doğru.
 */
const VW = 1280;
const VH = 720;

interface Pose {
  x: number;
  y: number;
  scale?: number;
  /** baş, işaret, orta, yüzük, serçe (derece) */
  curl?: number[];
  /** Elin bütünüyle öne/arkaya yatması (derece) */
  pitch?: number;
  /** Parmakların yana açılması (derece, işaret parmağı) */
  spread?: number;
}

type V3 = [number, number, number];

const MCP: V3[] = [
  [-32, -28, 0], // baş parmak kökü (CMC)
  [-30, -95, 0],
  [-8, -100, 0],
  [14, -95, 0],
  [34, -85, 0],
];
const SEG = [
  [28, 26, 22],
  [40, 25, 22],
  [45, 28, 24],
  [42, 26, 22],
  [32, 20, 18],
];
/** Parmak yönünün yana eğimi (x/y). Baş parmak yukarı-sola. */
const FAN = [-0.75, -0.15, -0.03, 0.08, 0.2];
/** Bükülmenin eklemlere dağılımı. */
const SHARE = [0.45, 0.35, 0.2];

function pose(p: Pose): { x: number; y: number; z: number }[] {
  const s = p.scale ?? 1;
  const curl = p.curl ?? [0, 0, 0, 0, 0];
  const pts: V3[] = new Array(21);
  pts[0] = [0, 0, 0];
  for (let f = 0; f < 5; f++) {
    const base = MCP[f];
    const idx = f === 0 ? [1, 2, 3, 4] : [1 + f * 4, 2 + f * 4, 3 + f * 4, 4 + f * 4];
    pts[idx[0]] = base;
    let cur = base;
    let phi = 0;
    const fan = FAN[f] + (f === 1 ? -(p.spread ?? 0) * (Math.PI / 180) : 0);
    for (let j = 0; j < 3; j++) {
      phi += (curl[f] * SHARE[j] * Math.PI) / 180;
      const len = SEG[f][j];
      const dir: V3 = [fan * Math.cos(phi), -Math.cos(phi), -Math.sin(phi)];
      const n = Math.hypot(...dir);
      cur = [cur[0] + (dir[0] / n) * len, cur[1] + (dir[1] / n) * len, cur[2] + (dir[2] / n) * len];
      pts[idx[j + 1]] = cur;
    }
  }
  const a = ((p.pitch ?? 0) * Math.PI) / 180;
  return pts.map(([x, y, z]) => {
    const y2 = y * Math.cos(a) - z * Math.sin(a);
    const z2 = y * Math.sin(a) + z * Math.cos(a);
    return { x: (p.x + x * s) / VW, y: (p.y + y2 * s) / VH, z: (z2 * s) / VW };
  });
}

/** Tekrarlanabilir gürültü */
function rng(seed: number) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

const view: ViewMapping = {
  videoW: VW,
  videoH: VH,
  map: (nx, ny) => ({ x: VW - nx * VW, y: ny * VH }),
};

interface Sim {
  events: PressEvent[];
  downs: () => PressEvent[];
}

/**
 * Zaman çizelgesini 30 fps kameradan geçirir (One-Euro yumuşatma dahil).
 * script(t) o anki el(ler)in pozunu döndürür.
 */
interface RunOpts {
  noise?: number;
  zNoise?: number;
  seed?: number;
  fps?: number;
  detector?: PressDetector;
  /**
   * Kameraya doğru bükülen parmak kendini gölgeler; model ucu bazı karelerde
   * düz sanır. Bükülmüş parmağın her karede bu olasılıkla düz görünmesi.
   */
  flicker?: number;
  /** Bilek kadraj dışında: model bileği bu kadar piksel titreşimle tahmin eder. */
  wristNoise?: number;
}

function run(script: (t: number) => Pose[], ms: number, opts: RunOpts = {}): Sim {
  const hands = new HandSet();
  const det = opts.detector ?? new PressDetector();
  const rand = rng(opts.seed ?? 7);
  const gauss = () => (rand() + rand() + rand() - 1.5) * 1.15;
  const noise = opts.noise ?? 1.2;
  const zNoise = opts.zNoise ?? 3;
  const step = 1000 / (opts.fps ?? 30);
  const events: PressEvent[] = [];
  for (let t = 0; t <= ms; t += step) {
    const lms = script(t).map((p) => {
      const pts = pose(p);
      if (opts.flicker) {
        const rest = pose({ ...p, curl: REST });
        (p.curl ?? REST).forEach((c, f) => {
          if (c - REST[f] > 15 && rand() < opts.flicker!) {
            const ids = f === 0 ? [2, 3, 4] : [2 + f * 4, 3 + f * 4, 4 + f * 4];
            ids.forEach((id) => (pts[id] = rest[id]));
          }
        });
      }
      return pts.map((q, i) => {
        const wn = i === 0 ? (opts.wristNoise ?? 0) : 0;
        return {
          x: q.x + (gauss() * (noise + wn)) / VW,
          y: q.y + (gauss() * (noise + wn)) / VH,
          z: q.z + (gauss() * (zNoise + wn)) / VW,
          visibility: 1,
        };
      });
    });
    hands.update(lms, t, view);
    events.push(...det.update(hands.hands, t, VW, VH));
  }
  return { events, downs: () => events.filter((e) => e.type === "down") };
}

const ease = (a: number, b: number, t0: number, t1: number, t: number) => {
  if (t <= t0) return a;
  if (t >= t1) return b;
  const k = (t - t0) / (t1 - t0);
  return a + (b - a) * (k * k * (3 - 2 * k));
};

/** Bir parmağın basma eğrisi: rest → press (rise ms) → hold → rest (fall ms) */
function pressCurve(t: number, at: number, depth = 75, rise = 110, hold = 220, fall = 130): number {
  if (t < at) return 0;
  if (t < at + rise) return ease(0, depth, at, at + rise, t);
  if (t < at + rise + hold) return depth;
  return ease(depth, 0, at + rise + hold, at + rise + hold + fall, t);
}

const REST = [6, 4, 4, 4, 4];
const curls = (over: Partial<Record<number, number>>) => REST.map((r, i) => r + (over[i] ?? 0));

// ------------------------------------------------------------ basma algılama

describe("Air Piano basma algılama", () => {
  it("hızlı parmak bükme tek bir basma ve bir bırakma verir", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: curls({ 2: pressCurve(t, 1500) }) }], 2600);
    const downs = sim.downs();
    expect(downs).toHaveLength(1);
    expect(downs[0].finger).toBe(2);
    expect(sim.events.filter((e) => e.type === "up")).toHaveLength(1);
  });

  it("her parmak kendi basışını verir (baş parmak dahil)", () => {
    for (let f = 0; f < 5; f++) {
      const sim = run((t) => [{ x: 640, y: 560, curl: curls({ [f]: pressCurve(t, 1500) }) }], 2600, { seed: 11 + f });
      const downs = sim.downs();
      expect(downs.map((d) => d.finger), `parmak ${f}`).toEqual([f]);
    }
  });

  it("komşu parmakların anatomik bükülmesi ayrı basma sayılmaz", () => {
    // Orta parmak basarken yüzük %55, işaret %30, serçe %35 birlikte bükülür.
    const sim = run((t) => {
      const c = pressCurve(t, 1500);
      return [{ x: 640, y: 560, curl: curls({ 1: c * 0.3, 2: c, 3: c * 0.55, 4: c * 0.35 }) }];
    }, 2600);
    expect(sim.downs().map((d) => d.finger)).toEqual([2]);
  });

  it("yavaşça bükülen parmak basma sayılmaz", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: curls({ 1: ease(0, 75, 1200, 3000, t) }) }], 4500);
    expect(sim.downs()).toHaveLength(0);
  });

  it("yumruk yapmak (sırayla kapanan parmaklar) ses çıkarmaz", () => {
    const sim = run((t) => {
      const c = (lag: number) => ease(0, 95, 1500 + lag, 1650 + lag, t);
      return [{ x: 640, y: 560, curl: curls({ 0: c(60) * 0.6, 1: c(0), 2: c(25), 3: c(45), 4: c(70) }) }];
    }, 3000);
    expect(sim.downs()).toHaveLength(0);
  });

  it("yumruktan sonra açılan el yeniden çalabilir", () => {
    const sim = run((t) => {
      const fist = t < 2400 ? ease(0, 95, 1500, 1650, t) : ease(95, 0, 2400, 2600, t);
      return [{ x: 640, y: 560, curl: curls({ 1: fist + pressCurve(t, 4200), 2: fist, 3: fist, 4: fist }) }];
    }, 5000);
    expect(sim.downs().map((d) => d.finger)).toEqual([1]);
  });

  it("göreli karar: tüm parmaklar birlikte hızla yarı bükülürse basma olmaz", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const sim = run((t) => {
        const c = ease(0, 50, 1500, 1620, t);
        return [{ x: 640, y: 560, curl: curls({ 1: c, 2: c * 1.1, 3: c, 4: c * 0.9 }) }];
      }, 2600, { seed });
      expect(sim.downs(), `tohum ${seed}`).toHaveLength(0);
    }
  });

  it("el öne/arkaya yatınca basma olmaz", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: REST, pitch: ease(0, 35, 1500, 1800, t) - ease(0, 35, 2500, 2800, t) }], 3500);
    expect(sim.downs()).toHaveLength(0);
  });

  it("el kameraya yaklaşıp uzaklaşınca basma olmaz", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: REST, scale: 1 + ease(0, 0.4, 1500, 1900, t) - ease(0, 0.4, 2600, 3000, t) }], 3500);
    expect(sim.downs()).toHaveLength(0);
  });

  it("el hızla yana kayarken basma olmaz, durunca basılır", () => {
    const sim = run((t) => [{ x: ease(300, 1000, 1500, 1900, t), y: 560, curl: curls({ 1: pressCurve(t, 1650) + pressCurve(t, 2600) }) }], 3500);
    const downs = sim.downs();
    expect(downs).toHaveLength(1);
    expect(downs[0].finger).toBe(1);
  });

  it("parmakları yana açıp kapamak basma sayılmaz", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: REST, spread: 14 * Math.sin(Math.max(0, t - 1500) / 120) }], 4000);
    expect(sim.downs()).toHaveLength(0);
  });

  it("titreyen elde 20 saniye boyunca yanlış basma olmaz", () => {
    const sim = run((t) => [{ x: 640 + 6 * Math.sin(t / 700), y: 560 + 4 * Math.sin(t / 900), curl: REST.map((r, i) => r + 5 * Math.sin(t / (400 + i * 90))) }], 20000, {
      noise: 2,
      zNoise: 6,
      seed: 3,
    });
    expect(sim.downs()).toHaveLength(0);
  });

  it("aynı parmakla art arda basmalar (saniyede 3) tek tek sayılır", () => {
    const sim = run((t) => {
      let c = 0;
      for (let k = 0; k < 6; k++) c += pressCurve(t, 1500 + k * 330, 70, 90, 110, 100);
      return [{ x: 640, y: 560, curl: curls({ 2: c }) }];
    }, 4000);
    expect(sim.downs()).toHaveLength(6);
  });

  it("bir parmak basılıyken diğeriyle legato çalınır", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: curls({ 1: pressCurve(t, 1500, 75, 110, 500), 2: pressCurve(t, 1900, 75, 110, 300) }) }], 3000);
    expect(sim.downs().map((d) => d.finger)).toEqual([1, 2]);
  });

  it("komşu parmak geç de olsa eşiği geçse çalmaz (basılı parmağa göre bastırılır)", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const sim = run((t) => {
        const c = pressCurve(t, 1500, 75, 110, 400);
        return [{ x: 640, y: 560, curl: curls({ 1: c * 0.3, 2: c, 3: c * 0.62, 4: c * 0.4 }) }];
      }, 2800, { seed });
      expect(sim.downs().map((d) => d.finger), `tohum ${seed}`).toEqual([2]);
    }
  });

  it("yumruk farklı gürültü ve kare hızlarında da ses çıkarmaz", () => {
    for (const fps of [24, 30, 60]) {
      for (let seed = 1; seed <= 6; seed++) {
        const ev = run((t) => {
          const c = (lag: number) => ease(0, 95, 1500 + lag, 1650 + lag, t);
          return [{ x: 640, y: 560, curl: curls({ 1: c(0), 2: c(30), 3: c(55), 4: c(85) }) }];
        }, 3000, { fps, seed, noise: 2, zNoise: 6 }).events;
        // Başlayıp hemen susturulan (cancel) nota olabilir; kalıcı nota olmamalı.
        const downs = ev.filter((e) => e.type === "down").length;
        const cancels = ev.filter((e) => e.cancel).length;
        expect(downs - cancels, `${fps} fps, tohum ${seed}`).toBe(0);
      }
    }
  });

  it("iki parmakla aynı anda akor basılır", () => {
    const sim = run((t) => {
      const c = pressCurve(t, 1500);
      return [{ x: 640, y: 560, curl: curls({ 0: c, 2: c * 0.3, 4: c }) }];
    }, 2600);
    expect(sim.downs().map((d) => d.finger).sort()).toEqual([0, 4]);
  });

  it("iki elle aynı anda çalınır", () => {
    const sim = run(
      (t) => [
        { x: 380, y: 560, curl: curls({ 1: pressCurve(t, 1500) }) },
        { x: 900, y: 560, curl: curls({ 3: pressCurve(t, 1520) }) },
      ],
      2600,
    );
    const downs = sim.downs();
    expect(downs).toHaveLength(2);
    expect(new Set(downs.map((d) => d.handId)).size).toBe(2);
  });

  it("hızlı basış yavaş basıştan daha güçlü çalar", () => {
    const fast = run((t) => [{ x: 640, y: 560, curl: curls({ 1: pressCurve(t, 1500, 80, 70) }) }], 2600).downs();
    const slow = run((t) => [{ x: 640, y: 560, curl: curls({ 1: pressCurve(t, 1500, 70, 220) }) }], 2600).downs();
    expect(fast).toHaveLength(1);
    expect(slow).toHaveLength(1);
    expect(fast[0].velocity).toBeGreaterThan(slow[0].velocity);
  });

  it("baş parmak kapalıyken baş parmak çalmaz", () => {
    const det = new PressDetector();
    det.thumb = false;
    const sim = run((t) => [{ x: 640, y: 560, curl: curls({ 0: pressCurve(t, 1500) }) }], 2600, { detector: det });
    expect(sim.downs()).toHaveLength(0);
  });

  it("hassasiyet: hafif bükme yalnızca hassas ayarda basma sayılır", () => {
    const light = (d: PressDetector) => run((t) => [{ x: 640, y: 560, curl: curls({ 1: pressCurve(t, 1500, 42) }) }], 2600, { detector: d }).downs().length;
    const hard = new PressDetector();
    hard.sensitivity = 1;
    const soft = new PressDetector();
    soft.sensitivity = 0;
    expect(light(hard)).toBe(0);
    expect(light(soft)).toBe(1);
  });

  it("basma konumu bükülme başlamadan önceki parmak ucudur", () => {
    const sim = run((t) => [{ x: 640, y: 560, curl: curls({ 1: pressCurve(t, 1500) }) }], 2600, { noise: 0, zNoise: 0 });
    const d = sim.downs()[0];
    const restTip = pose({ x: 640, y: 560, curl: REST })[8];
    expect(Math.abs(d.x - (VW - restTip.x * VW))).toBeLessThan(6);
  });

  it("el kaybolursa basılı parmak bırakılır", () => {
    const sim = run((t) => (t < 1800 ? [{ x: 640, y: 560, curl: curls({ 2: ease(0, 75, 1500, 1610, t) }) }] : []), 2600);
    expect(sim.downs()).toHaveLength(1);
    expect(sim.events.filter((e) => e.type === "up")).toHaveLength(1);
  });
});

// ------------------------------------------------------------ yakın kamera (gerçek kullanım kaydından)

describe("Air Piano yakın kamera: bilek kadraj dışında, bükülen parmak titreşiyor", () => {
  // Kayıttaki gibi: el büyük (2,4 kat), bilek kadrajın altında, parmak uçları ekranın ortasında.
  const close = (curl: number[], x = 640) => ({ x, y: 770, scale: 2.4, curl });
  const opts = (seed: number): RunOpts => ({ seed, flicker: 0.3, wristNoise: 18, noise: 2, zNoise: 6 });

  it("art arda basışların hepsi algılanır", () => {
    let total = 0;
    let hit = 0;
    for (let seed = 1; seed <= 10; seed++) {
      for (const f of [1, 2, 3]) {
        const sim = run((t) => {
          let c = 0;
          for (let k = 0; k < 4; k++) c += pressCurve(t, 1500 + k * 700, 70, 120, 200, 130);
          return [close(curls({ [f]: c }))];
        }, 4600, opts(seed));
        total += 4;
        hit += Math.min(4, sim.downs().filter((d) => d.finger === f).length);
        // Fazladan (titreşimden doğan çift) basış olmamalı
        expect(sim.downs().length, `tohum ${seed} parmak ${f}`).toBeLessThanOrEqual(4);
      }
    }
    expect(hit / total).toBeGreaterThanOrEqual(0.95);
  });

  it("dururken yanlış basma olmaz", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const sim = run((t) => [close(REST.map((r, i) => r + 4 * Math.sin(t / (380 + i * 70))), 640 + 8 * Math.sin(t / 600))], 8000, opts(seed));
      expect(sim.downs(), `tohum ${seed}`).toHaveLength(0);
    }
  });
});

// ------------------------------------------------------------ klavye

describe("Air Piano klavye", () => {
  it("siyah tuşlar doğru", () => {
    expect([60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71].map(isBlack)).toEqual([false, true, false, true, false, false, true, false, true, false, true, false]);
  });

  it("oktav aralıkları Orta Do'yu içerir ve kaydırılabilir", () => {
    for (const o of [1, 2, 3, 4]) {
      const r = rangeForOctaves(o);
      expect(r.lo).toBeLessThanOrEqual(60);
      expect(r.hi).toBeGreaterThanOrEqual(72);
      expect(r.hi - r.lo).toBe(o * 12);
    }
    expect(rangeForOctaves(2, 1)).toEqual({ lo: 60, hi: 84 });
  });

  it("her x konumu tek bir tuşa düşer; tuşlar soldan sağa sıralı", () => {
    const kb = buildKeyboard(48, 84, 1280, 720, { showBlack: true });
    let last = -1;
    for (let x = kb.x0 + 0.5; x < kb.x1; x += 2) {
      const k = keyAt(kb, x)!;
      expect(k).toBeTruthy();
      expect(k.midi).toBeGreaterThanOrEqual(last);
      last = k.midi;
    }
    expect(keyAt(kb, kb.x0 + 1)!.midi).toBe(48);
    expect(keyAt(kb, kb.x1 - 1)!.midi).toBe(84);
    expect(keyAt(kb, kb.x0 - 3)).toBeNull();
  });

  it("siyah tuşların vuruş alanı görselinden dar: sınır titremesi beyaz tuşta kalır", () => {
    const kb = buildKeyboard(60, 72, 1280, 720, { showBlack: true });
    const cs = kb.keys.find((k) => k.midi === 61)!;
    expect(keyAt(kb, cs.x + 1)!.midi).not.toBe(61);
    expect(keyAt(kb, cs.x + cs.w / 2)!.midi).toBe(61);
  });

  it("gerçek piyano gibi: siyah tuşun altında yalnız beyaz tuş çalar", () => {
    const kb = buildKeyboard(60, 72, 1280, 720, { showBlack: true, tipLine: 400 });
    const cs = kb.keys.find((k) => k.midi === 61)!;
    const cx = cs.x + cs.w / 2;
    // Dinlenen parmak yüksekliği siyah tuşların altında kalır.
    expect(400).toBeGreaterThan(kb.top + kb.blackHeight);
    expect(keyAt(kb, cx, 400)!.midi).not.toBe(61);
    expect(isBlack(keyAt(kb, cx, 400)!.midi)).toBe(false);
    // Yukarı uzanan parmak siyah tuşa basar.
    expect(keyAt(kb, cx, kb.top + kb.blackHeight * 0.5)!.midi).toBe(61);
    // y verilmezse eski davranış: yalnız x.
    expect(keyAt(kb, cx)!.midi).toBe(61);
  });

  it("siyah tuşlar kapalıyken yalnız beyaz tuşlar çalar", () => {
    const kb = buildKeyboard(48, 72, 1280, 720, { showBlack: false });
    for (let x = kb.x0 + 0.5; x < kb.x1; x += 3) expect(isBlack(keyAt(kb, x)!.midi)).toBe(false);
  });

  it("yukarı yerleşen klavye istenen hizada durur ve altında el için yer kalır", () => {
    const kb = buildKeyboard(48, 72, 1280, 720, { showBlack: false, top: 300 });
    expect(kb.top).toBe(300);
    expect(kb.top + kb.height).toBeLessThan(720 * 0.75);
    // Çok aşağı istenirse ekrandan taşmaz; çok yukarı istenirse üst çubuğun altında kalır.
    expect(buildKeyboard(48, 72, 1280, 720, { showBlack: false, top: 900 }).top + 1).toBeLessThanOrEqual(720 - buildKeyboard(48, 72, 1280, 720, { showBlack: false, top: 900 }).height);
    expect(buildKeyboard(48, 72, 1280, 720, { showBlack: false, top: 0 }).top).toBeGreaterThanOrEqual(64);
  });

  it("klavye ekranın altında, ekrana sığar", () => {
    for (const [w, h] of [
      [1280, 720],
      [390, 844],
      [1920, 1080],
    ]) {
      const kb = buildKeyboard(48, 84, w, h, { showBlack: true });
      expect(kb.top + kb.height).toBeLessThanOrEqual(h);
      expect(kb.top).toBeGreaterThan(h * 0.6);
      expect(kb.x1).toBeLessThanOrEqual(w);
    }
  });

  it("otomatik genişlik: dar parmak aralığı daha çok oktav", () => {
    expect(octavesForFingerGap(1280, 90)).toBeLessThan(octavesForFingerGap(1280, 35));
    expect(octavesForFingerGap(1280, 200)).toBe(1);
    expect(octavesForFingerGap(1280, 10)).toBe(4);
  });

  it("şarkı aralığı tüm notaları kapsar", () => {
    for (const song of SONGS) {
      const midis = new FallingLesson(song, "wait").notes.map((n) => n.midi);
      const r = rangeForNotes(midis);
      for (const m of midis) {
        expect(m).toBeGreaterThanOrEqual(r.lo);
        expect(m).toBeLessThanOrEqual(r.hi);
      }
      expect(r.hi - r.lo).toBeLessThanOrEqual(36);
    }
  });
});

// ------------------------------------------------------------ ses

describe("Air Piano ses", () => {
  it("28 kayıt: Do1'den La7'ye her küçük üçlüde", () => {
    expect(SAMPLE_FILES).toHaveLength(28);
    expect(SAMPLE_FILES[0]).toEqual(["C1", 24]);
    expect(SAMPLE_FILES.find(([n]) => n === "C4")![1]).toBe(60);
    expect(SAMPLE_FILES.find(([n]) => n === "A4")![1]).toBe(69);
  });

  it("her nota en fazla 2 yarım ses kaydırılır", () => {
    const all = SAMPLE_FILES.map(([, m]) => m);
    for (let m = 24; m <= 105; m++) expect(Math.abs(nearestSample(m, all)! - m)).toBeLessThanOrEqual(2);
  });
});

// ------------------------------------------------------------ eğitim

describe("Air Piano eğitim", () => {
  const song = getSong("ode-to-joy")!;

  it("Bekle modunda akış doğru tuşu bekler", () => {
    const l = new FallingLesson(song, "wait");
    for (let i = 0; i < 300; i++) l.tick(1 / 60);
    expect(l.time).toBeCloseTo(l.notes[0].start, 5);
    expect(l.waiting).toBe(true);
    expect(l.press(l.notes[0].midi + 1)).toBe("wrong");
    expect(l.time).toBeCloseTo(l.notes[0].start, 5);
    expect(l.press(l.notes[0].midi)).toBe("perfect");
    l.tick(0.05);
    expect(l.time).toBeGreaterThan(l.notes[0].start);
  });

  it("Bekle modunda tüm şarkı doğru basışlarla biter", () => {
    const l = new FallingLesson(song, "wait");
    let guard = 0;
    while (!l.finished && guard++ < 20000) {
      l.tick(1 / 60);
      const next = l.notes.find((n) => n.state === "pending");
      if (next && l.waiting) l.press(next.midi);
    }
    expect(l.finished).toBe(true);
    expect(l.perfect).toBe(l.notes.length);
    expect(l.wrong).toBe(0);
  });

  it("Ritim modunda zamanlama değerlendirilir, kaçanlar sayılır", () => {
    const l = new FallingLesson(song, "flow");
    const target = l.notes[0];
    while (l.time < target.start - 0.05) l.tick(1 / 120);
    expect(l.press(target.midi)).toBe("perfect");
    const second = l.notes[1];
    while (l.time < second.start + 0.2) l.tick(1 / 120);
    expect(l.press(second.midi)).toBe("good");
    // Gerisini kaçır
    while (!l.finished) l.tick(1 / 30);
    expect(l.missed).toBe(l.notes.length - 2);
  });

  it("geri sayımda basmalar sayılmaz", () => {
    const l = new FallingLesson(song, "wait");
    expect(l.time).toBe(-LEAD_IN);
    expect(l.press(l.notes[0].midi)).toBeNull();
  });

  it("Dinle modu tüm notaları sırayla çalar", () => {
    const l = new FallingLesson(song, "wait");
    l.demo = true;
    const played: number[] = [];
    while (!l.finished) for (const n of l.tick(1 / 60)) played.push(n.midi);
    expect(played).toEqual(l.notes.map((n) => n.midi));
  });

  it("tempo çarpanı zamanı yavaşlatır", () => {
    const l = new FallingLesson(song, "flow");
    l.speed = 0.5;
    l.tick(1);
    expect(l.time).toBeCloseTo(-LEAD_IN + 0.5, 5);
  });

  it("film ve popüler temalar eğitim modunda baştan sona çalınır", () => {
    for (const id of ["interstellar-short", "interstellar", "inception-time", "game-of-thrones", "pirates", "bella-ciao"]) {
      const s = getSong(id);
      expect(s, id).toBeDefined();
      const l = new FallingLesson(s!, "wait");
      l.demo = true;
      const played: number[] = [];
      while (!l.finished) for (const n of l.tick(1 / 60)) played.push(n.midi);
      expect(played, id).toEqual(l.notes.map((n) => n.midi));
    }
    // Interstellar çift el (sol el F3-G3-A3 bas, sağ el A4-E5 melodi), siyah tuşsuz ve eşzamanlı akorlu.
    const interstellar = getSong("interstellar")!;
    const lesson = new FallingLesson(interstellar, "wait");
    const allPitches = Array.from(new Set(lesson.notes.map((n) => n.midi)));
    expect(allPitches.every((m) => !isBlack(m))).toBe(true);
    expect(Math.min(...allPitches)).toBe(53); // F3 (sol el bas)
    expect(Math.max(...allPitches)).toBe(76); // E5 (sağ el melodi)
    // İlk anda F3 ve A4 aynı anda başlar; Bekle modunda hangi el önce basarsa bassın kabul edilir.
    const firstBatch = lesson.notes.filter((n) => n.start === 0);
    expect(firstBatch.map((n) => n.midi).sort((a, b) => a - b)).toEqual([53, 69]);
    lesson.tick(LEAD_IN + 0.1);
    expect(lesson.waiting).toBe(true);
    expect(lesson.press(69)).toBe("perfect"); // önce sağ el
    expect(lesson.waiting).toBe(true); // sol el hâlâ bekleniyor
    expect(lesson.press(53)).toBe("perfect"); // sonra sol el
    expect(lesson.waiting).toBe(false);
  });
});

describe("Air Piano eğitim klavyesi parmak aralığına uyar", () => {
  it("az notalı şarkıda tuşlar iki yandan eklenir, şarkı notaları içeride kalır", () => {
    const want = whitesForFingerGap(1280, 80); // ~14 beyaz tuş
    const r = padRangeToWhites(60, 67, want);
    let whites = 0;
    for (let m = r.lo; m <= r.hi; m++) if (!isBlack(m)) whites++;
    expect(whites).toBe(want);
    expect(r.lo).toBeLessThanOrEqual(60);
    expect(r.hi).toBeGreaterThanOrEqual(67);
    expect(isBlack(r.lo) || isBlack(r.hi)).toBe(false);
  });
});

describe("Air Piano klavye parmakların altında", () => {
  it("parmak uçları tuşların üst kısmına oturur, avuç ve bilek klavyenin altında kalır", () => {
    const kb = buildKeyboard(48, 72, 1280, 720, { showBlack: false, tipLine: 300 });
    expect(kb.top).toBeCloseTo(300 - kb.height * TIP_DEPTH, 5);
    expect(kb.height).toBeGreaterThanOrEqual(110);
    expect(kb.top + kb.height).toBeLessThan(720 * 0.75);
    expect(overKeys(kb, 300)).toBe(true);
    expect(overKeys(kb, kb.top - kb.height)).toBe(false);
    expect(overKeys(kb, kb.top + kb.height * 1.3)).toBe(true); // baş parmak
    expect(overKeys(kb, kb.top + kb.height * 1.7)).toBe(false);
  });

  it("eğitimde düşen notalara yer kalır", () => {
    const kb = buildKeyboard(48, 72, 1280, 720, { showBlack: false, tipLine: 120, minTop: 720 * 0.3 });
    expect(kb.top).toBeGreaterThanOrEqual(720 * 0.3 - 0.01);
  });

  it("şarkı istenen beyaz tuştan başlar, toplam tuş sayısı korunur", () => {
    const white = (r: { lo: number; hi: number }) => {
      let n = 0;
      for (let m = r.lo; m <= r.hi; m++) if (!isBlack(m)) n++;
      return n;
    };
    const r = rangePlacing(60, 69, 20, 12);
    expect(white(r)).toBe(20);
    expect(white({ lo: r.lo, hi: 59 })).toBe(12); // Do4 soldan 13. tuş
    expect(r.hi).toBeGreaterThanOrEqual(69);
    // Uca dayanınca şarkı yine içeride kalır
    const e = rangePlacing(60, 69, 20, 99);
    expect(e.lo).toBeLessThanOrEqual(60);
    expect(e.hi).toBeGreaterThanOrEqual(69);
    expect(white(e)).toBe(20);
  });
});

describe("Air Piano bükerken komşu tuşa kaymaz", () => {
  it("uç yana kaysa da hedef, parmağın bükülmeden önceki yeridir", () => {
    const det = new PressDetector();
    const hands = new HandSet();
    let restX = 0;
    let tipX = 0;
    const events: PressEvent[] = [];
    for (let t = 0; t <= 2600; t += 1000 / 30) {
      const c = pressCurve(t, 1500, 80, 120, 300, 130);
      const lms = [pose({ x: 640, y: 560, curl: curls({ 2: c }) })].map((pts) => {
        // Bükülme arttıkça uç sağa kayar (80° → ~1,5 tuş)
        [11, 12].forEach((id, k) => (pts[id] = { ...pts[id], x: pts[id].x + (c * 1.1 * (k + 1)) / 2 / VW }));
        return pts.map((q) => ({ ...q, visibility: 1 }));
      });
      hands.update(lms, t, view);
      events.push(...det.update(hands.hands, t, VW, VH));
      const h = hands.hands[0];
      if (t < 1400) restX = h.pts[12].x;
      if (Math.abs(t - 1700) < 17) tipX = h.pts[12].x;
    }
    const down = events.find((e) => e.type === "down");
    expect(down).toBeDefined();
    expect(Math.abs(tipX - restX)).toBeGreaterThan(40); // uç gerçekten kaydı
    expect(Math.abs(down!.x - restX)).toBeLessThan(12); // hedef yerinde kaldı
  });
});

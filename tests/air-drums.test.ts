import { describe, expect, it } from "vitest";

import type { Point } from "@/components/air-harp/engine/hands";
import { velocityCutoff, velocityGain } from "@/components/air-drums/engine/drum-audio";
import { buildKit, KIT_PIECES, padAt, padById } from "@/components/air-drums/engine/kit";
import { DrumLesson, GOOD } from "@/components/air-drums/engine/lesson";
import { getPattern, PATTERNS, patternClicks, patternHits, patternPieces } from "@/components/air-drums/engine/patterns";
import { DEFAULT_TILT, MAX_LEAN, STICK_LENGTHS, stickPose, StickTracker, StrikeDetector } from "@/components/air-drums/engine/stick";
import { CAMERA_PERMISSIONS_POLICY, permissionsPolicyFor } from "@/lib/permissions-policy";

// ------------------------------------------------------------ sanal el

/**
 * Ekran pikselinde dik duran bir el: bilek altta, parmaklar yukarıda.
 * palm = bilek → orta parmak kökü mesafesi.
 */
function hand(x: number, y: number, palm = 100): Point[] {
  const pts: Point[] = Array.from({ length: 21 }, () => ({ x, y }));
  pts[0] = { x, y }; // bilek
  pts[1] = { x: x - palm * 0.35, y: y - palm * 0.2 };
  pts[2] = { x: x - palm * 0.5, y: y - palm * 0.45 };
  pts[3] = { x: x - palm * 0.6, y: y - palm * 0.7 };
  pts[4] = { x: x - palm * 0.65, y: y - palm * 0.9 };
  pts[5] = { x: x - palm * 0.3, y: y - palm };
  pts[9] = { x, y: y - palm };
  pts[13] = { x: x + palm * 0.25, y: y - palm * 0.95 };
  pts[17] = { x: x + palm * 0.45, y: y - palm * 0.85 };
  pts[8] = { x: x - palm * 0.32, y: y - palm * 1.8 };
  pts[12] = { x, y: y - palm * 1.9 };
  return pts;
}

const W = 1280;
const H = 720;

describe("sanal baget", () => {
  it("baget elin ekseninde yukarı uzanır ve ucu ortaya doğru yatar", () => {
    const left = stickPose(hand(300, 500), { mode: "stick", length: STICK_LENGTHS.medium, tilt: DEFAULT_TILT, centerX: W / 2 });
    const right = stickPose(hand(980, 500), { mode: "stick", length: STICK_LENGTHS.medium, tilt: DEFAULT_TILT, centerX: W / 2 });
    expect(left.tip.y).toBeLessThan(left.grip.y);
    expect(left.tip.x).toBeGreaterThan(left.grip.x); // sol el: uç sağa (ortaya)
    expect(right.tip.x).toBeLessThan(right.grip.x); // sağ el: uç sola
    expect(left.len).toBeCloseTo(100 * STICK_LENGTHS.medium, 5);
  });

  it("baget boyu avuçla ölçeklenir: kameraya yaklaşınca baget de büyür", () => {
    const near = stickPose(hand(300, 500, 160), { mode: "stick", length: 1.7, tilt: 0, centerX: W / 2 });
    const far = stickPose(hand(300, 500, 80), { mode: "stick", length: 1.7, tilt: 0, centerX: W / 2 });
    expect(near.len / far.len).toBeCloseTo(2, 5);
  });

  it("parmak ucu modunda uç işaret parmağının ucudur", () => {
    const pts = hand(400, 500);
    const p = stickPose(pts, { mode: "finger", length: 1.7, tilt: DEFAULT_TILT, centerX: W / 2 });
    expect(p.tip).toEqual(pts[8]);
  });
});

describe("kararlı baget (video bulguları)", () => {
  const opts = { mode: "stick" as const, length: STICK_LENGTHS.medium, tilt: DEFAULT_TILT, centerX: W / 2 };

  /** Bileği kameraya doğru bükülmüş el: bilek → parmak kökü ekranda kısalır, yönü rastgele. */
  function bentHand(x: number, y: number, shrink: number, angle: number): Point[] {
    const pts = hand(x, y);
    const mx = x + Math.sin(angle) * 100 * shrink;
    const my = y - Math.cos(angle) * 100 * shrink;
    pts[9] = { x: mx, y: my };
    return pts;
  }

  it("el yatınca ya da ters dönünce baget aşağı bakmaz", () => {
    for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI, 2.5]) {
      const p = stickPose(bentHand(400, 500, 1, angle), opts);
      expect(p.tip.y).toBeLessThan(p.grip.y);
      expect(Math.abs(Math.atan2(p.dir.x, -p.dir.y))).toBeLessThanOrEqual(MAX_LEAN + 1e-9);
    }
  });

  it("bilek kameraya bükülünce yön gürültüsü bageti savurmaz, uç aşağı iner", () => {
    const t = new StickTracker();
    let now = 0;
    let p = t.update(1, hand(400, 500), opts, now);
    const lean0 = Math.atan2(p.dir.x, -p.dir.y);
    const len0 = p.len;
    const y0 = p.tip.y;
    // Vuruş: el kısalır (0.3), ölçülen yön her karede rastgele savrulur.
    for (let i = 0; i < 8; i++) {
      now += 16;
      p = t.update(1, bentHand(400, 500, 0.3, (i % 2 ? 1 : -1) * 2.4), opts, now);
      expect(Math.abs(Math.atan2(p.dir.x, -p.dir.y) - lean0)).toBeLessThan(0.15);
    }
    expect(p.len).toBeLessThan(len0 * 0.5);
    expect(p.tip.y).toBeGreaterThan(y0 + 50);
  });

  it("düz duran elde yön değişimini kısa sürede izler", () => {
    const t = new StickTracker();
    t.update(1, hand(400, 500), opts, 0);
    let p = t.update(1, bentHand(400, 500, 1, 0.6), opts, 16);
    for (let i = 2; i < 10; i++) p = t.update(1, bentHand(400, 500, 1, 0.6), opts, i * 16);
    expect(Math.atan2(p.dir.x, -p.dir.y)).toBeCloseTo(0.6 + DEFAULT_TILT, 1);
  });
});

describe("bilek kırma (3B baget)", () => {
  const opts = { mode: "stick" as const, length: STICK_LENGTHS.medium, tilt: 0, centerX: W / 2 };

  function moveDown(speedPx: number, frames: number) {
    const t = new StickTracker();
    let y = 400;
    const first = t.update(1, hand(400, y), opts, 0);
    let p = first;
    for (let i = 1; i <= frames; i++) {
      y += speedPx / 30;
      p = t.update(1, hand(400, y), opts, (i * 1000) / 30);
    }
    return { first, p, handMove: y - 400 };
  }

  it("el hızla inerken baget öne eğilir: uç elden çok daha fazla iner", () => {
    const { first, p, handMove } = moveDown(600, 4);
    const tipMove = p.tip.y - first.tip.y;
    expect(tipMove).toBeGreaterThan(handMove * 1.5);
    expect(p.depth!).toBeGreaterThan(0.2);
  });

  it("yavaş hareket bageti eğmez", () => {
    const { first, p, handMove } = moveDown(80, 8);
    expect(p.tip.y - first.tip.y).toBeCloseTo(handMove, 0);
    expect(p.depth!).toBeLessThan(0.02);
  });

  it("bilek kırmalı tek vuruş tek ses çıkarır (hızlan, yavaşla, dur)", () => {
    for (const peak of [500, 900, 1500]) {
      const t = new StickTracker();
      const det = new StrikeDetector();
      const pad = (q: Point) => (q.y > 150 && q.y < 330 ? "snare" : null);
      let y = 300;
      let hits = 0;
      for (let i = 0; i < 40; i++) {
        // 0–4: dur, 5–10: hızla in, 11–14: yavaşla, sonra dur
        const v = i < 5 ? 0 : i <= 10 ? peak : i <= 14 ? peak * (1 - (i - 10) / 5) : 0;
        y += v / 30;
        const now = (i * 1000) / 30;
        const p = t.update(1, hand(400, y), opts, now);
        if (det.update(1, p.tip, t.scaleOf(1)!, now, pad)) hits++;
      }
      expect(hits, `tepe hız ${peak}`).toBe(1);
    }
  });

  it("el durunca baget kısa sürede dikilir", () => {
    const t = new StickTracker();
    let y = 400;
    t.update(1, hand(400, y), opts, 0);
    for (let i = 1; i <= 4; i++) t.update(1, hand(400, (y += 20)), opts, (i * 1000) / 30);
    let p = t.update(1, hand(400, y), opts, 5000 / 30);
    for (let i = 6; i <= 14; i++) p = t.update(1, hand(400, y), opts, (i * 1000) / 30);
    expect(p.depth!).toBeLessThan(0.05);
  });
});

// ------------------------------------------------------------ vuruş

/** Ucu belirli bir hızla aşağı indirir (px/s), 60 fps. */
function sweep(det: StrikeDetector, id: number, from: Point, speed: number, ms: number, t0: number, lookup: (p: Point) => string | null, palm = 100) {
  const out = [];
  let t = t0;
  let y = from.y;
  for (let i = 0; i <= ms / 16; i++) {
    const ev = det.update(id, { x: from.x, y }, palm, t, lookup);
    if (ev) out.push(ev);
    y += (speed * 16) / 1000;
    t += 16;
  }
  return { events: out, t, y };
}

describe("vuruş algılama", () => {
  const pad = (p: Point) => (p.y > 400 && p.y < 520 && p.x > 100 && p.x < 400 ? "snare" : null);

  it("parçanın üstünde hızla inen uç bir kez vurur", () => {
    const det = new StrikeDetector();
    const { events } = sweep(det, 1, { x: 250, y: 300 }, 900, 250, 0, pad);
    expect(events).toHaveLength(1);
    expect(events[0].pad).toBe("snare");
  });

  it("yavaş inen uç vurmaz", () => {
    const det = new StrikeDetector();
    const { events } = sweep(det, 1, { x: 250, y: 380 }, 150, 800, 0, pad);
    expect(events).toHaveLength(0);
  });

  it("parçanın dışında inen uç vurmaz", () => {
    const det = new StrikeDetector();
    const { events } = sweep(det, 1, { x: 700, y: 300 }, 900, 250, 0, pad);
    expect(events).toHaveLength(0);
  });

  it("titreme (küçük hızlı gidip gelme) vuruş üretmez", () => {
    const det = new StrikeDetector();
    let hits = 0;
    for (let i = 0; i < 120; i++) {
      const y = 450 + (i % 2 ? 2 : -2);
      if (det.update(1, { x: 250, y }, 100, i * 16, pad)) hits++;
    }
    expect(hits).toBe(0);
  });

  it("ikinci vuruş için baget biraz kalkmalı; kalkınca yeniden vurur", () => {
    const det = new StrikeDetector();
    const a = sweep(det, 1, { x: 250, y: 330 }, 900, 200, 0, pad);
    expect(a.events).toHaveLength(1);
    // Kalkmadan aşağıda kalıp yine hızla inse de vurmaz
    const b = sweep(det, 1, { x: 250, y: a.y }, 600, 60, a.t, pad);
    expect(b.events).toHaveLength(0);
    // Yukarı kalk (avucun yarısı kadar), sonra yeniden in
    const up = sweep(det, 1, { x: 250, y: b.y }, -900, 120, b.t, pad);
    const c = sweep(det, 1, { x: 250, y: up.y }, 900, 200, up.t, pad);
    expect(c.events.length).toBeGreaterThanOrEqual(1);
  });

  it("hızlı vuruş yavaştan daha güçlü çalar", () => {
    const soft = sweep(new StrikeDetector(), 1, { x: 250, y: 330 }, 500, 300, 0, pad).events[0];
    const hard = sweep(new StrikeDetector(), 1, { x: 250, y: 330 }, 1500, 150, 0, pad).events[0];
    expect(soft).toBeTruthy();
    expect(hard).toBeTruthy();
    expect(hard.velocity).toBeGreaterThan(soft.velocity);
    expect(hard.velocity).toBeLessThanOrEqual(1);
  });

  it("eşik avuç boyuna göredir: uzakta (küçük el) daha yavaş piksel hızı yeter", () => {
    const det = new StrikeDetector();
    // 50 px avuç, 280 px/s = 5.6 avuç/s → vurur
    const far = sweep(det, 1, { x: 250, y: 380 }, 280, 400, 0, pad, 50);
    expect(far.events.length).toBe(1);
    // Aynı piksel hızı büyük elde (200 px avuç = 1.4 avuç/s) vurmaz
    const near = sweep(new StrikeDetector(), 1, { x: 250, y: 380 }, 280, 400, 0, pad, 200);
    expect(near.events.length).toBe(0);
  });

  it("duyarlılık yükselince hafif vuruş da sayılır", () => {
    const strict = new StrikeDetector();
    strict.sensitivity = 0;
    const loose = new StrikeDetector();
    loose.sensitivity = 1;
    expect(sweep(strict, 1, { x: 250, y: 380 }, 300, 400, 0, pad).events).toHaveLength(0);
    expect(sweep(loose, 1, { x: 250, y: 380 }, 300, 400, 0, pad).events).toHaveLength(1);
  });
});

// ------------------------------------------------------------ set

describe("bateri seti", () => {
  it("bütün parçalar ekrana sığar", () => {
    for (const size of ["basic", "full"] as const) {
      for (const [w, h] of [
        [1280, 720],
        [390, 844],
        [1920, 1080],
      ]) {
        const pads = buildKit(w, h, null, { size });
        expect(pads.map((p) => p.id).sort()).toEqual([...KIT_PIECES[size]].sort());
        for (const p of pads) {
          expect(p.cx - p.rx).toBeGreaterThanOrEqual(0);
          expect(p.cx + p.rx).toBeLessThanOrEqual(w);
          expect(p.cy - p.ry).toBeGreaterThanOrEqual(0);
          expect(p.cy + p.ry + p.depth).toBeLessThanOrEqual(h);
        }
      }
    }
  });

  it("kalibrasyonda trampetin yüzeyi dinlenen baget uçlarının biraz altına gelir", () => {
    const pads = buildKit(W, H, { cx: 640, restY: 330, span: 420, palm: 90 }, { size: "full" });
    const sn = padById(pads, "snare")!;
    expect(sn.cy - sn.ry).toBeGreaterThan(330);
    expect(sn.cy - sn.ry).toBeLessThan(330 + 90);
    // Hi-hat solda, floor tom sağda (ayna görüntü)
    expect(padById(pads, "hihat")!.cx).toBeLessThan(sn.cx);
    expect(padById(pads, "floor")!.cx).toBeGreaterThan(sn.cx);
  });

  it("parçanın ortasına ve biraz üstüne gelen uç o parçayı bulur", () => {
    const pads = buildKit(W, H, null, { size: "full" });
    for (const p of pads) {
      expect(padAt(pads, { x: p.cx, y: p.cy })?.id).toBe(p.id);
    }
    const sn = padById(pads, "snare")!;
    expect(padAt(pads, { x: sn.cx, y: sn.cy - sn.ry * 1.3 })?.id).toBe("snare");
    expect(padAt(pads, { x: 2, y: 2 })).toBeNull();
  });
});

// ------------------------------------------------------------ ritimler

describe("ritimler", () => {
  it("her ölçü dizisi adım sayısı kadar ve yalnız x/X/- içerir", () => {
    for (const p of PATTERNS) {
      for (const bar of p.bars) {
        for (const s of Object.values(bar)) {
          expect(s!.length, `${p.id}`).toBe(p.stepsPerBar);
          expect(/^[xX-]+$/.test(s!)).toBe(true);
        }
      }
      expect(p.stepsPerBar % p.stepsPerBeat === 0 || p.clicks).toBeTruthy();
    }
  });

  it("vuruşlar zamana göre sıralı ve tempo hızlanınca sıkışır", () => {
    const p = getPattern("temel-rock")!;
    const a = patternHits(p, 1);
    const b = patternHits(p, 2);
    for (let i = 1; i < a.length; i++) expect(a[i].t).toBeGreaterThanOrEqual(a[i - 1].t);
    expect(b[b.length - 1].t).toBeCloseTo(a[a.length - 1].t / 2, 6);
    // 4 ölçü × 8 hi-hat
    expect(a.filter((h) => h.piece === "hihat")).toHaveLength(32);
  });

  it("metronom önce bir ölçü sayar", () => {
    const p = getPattern("temel-rock")!;
    const c = patternClicks(p, 1, true);
    expect(c.filter((x) => x.t < 0)).toHaveLength(4);
    expect(c[0].accent).toBe(true);
    const nine = patternClicks(getPattern("dokuz-sekiz")!, 1, true);
    expect(nine.filter((x) => x.t < 0)).toHaveLength(4);
  });

  it("ritimlerin parçaları sette var", () => {
    for (const p of PATTERNS) for (const id of patternPieces(p)) expect(KIT_PIECES.full).toContain(id);
  });
});

// ------------------------------------------------------------ ders

describe("ritim dersi", () => {
  const p = getPattern("hihat-trampet")!;

  function runTo(l: DrumLesson, t: number) {
    do l.advance(Math.min(0.016, Math.max(0, t - l.time) + 1e-9));
    while (l.time < t && !l.waiting);
  }

  it("Bekle: ilk gruba gelince durur, doğru parçalara vurulunca devam eder", () => {
    const l = new DrumLesson(p, "wait", { speed: 1, autoKick: true, demo: false });
    runTo(l, 5);
    expect(l.waiting).toBe(true);
    expect(l.time).toBeCloseTo(0, 6);
    expect(l.press("snare")).toBe("wrong");
    expect(l.press("hihat")).toBe("good");
    l.advance(0.016);
    expect(l.waiting).toBe(false);
    expect(l.wrong).toBe(1);
  });

  it("Bekle: iki parçalı grupta ikisi de vurulmadan ilerlemez", () => {
    const l = new DrumLesson(p, "wait", { speed: 1, autoKick: true, demo: false });
    runTo(l, 5);
    l.press("hihat");
    runTo(l, 5);
    // İkinci vuruş: hi-hat + trampet birlikte
    expect(l.waiting).toBe(true);
    expect(l.press("hihat")).toBe("good");
    l.advance(0.05);
    expect(l.waiting).toBe(true);
    expect(l.press("snare")).toBe("good");
    l.advance(0.016);
    expect(l.waiting).toBe(false);
  });

  it("Ritim: gecikme payı düşülerek zamanında vuruş mükemmel sayılır", () => {
    const l = new DrumLesson(p, "flow", { speed: 1, autoKick: true, demo: false });
    l.latency = 0.08;
    runTo(l, 0.08); // ilk nota t=0; kamera 80 ms geç görür
    expect(l.press("hihat")).toBe("perfect");
    expect(l.press("hihat")).toBe("wrong"); // aynı nota ikinci kez sayılmaz
  });

  it("Ritim: vurulmayan notalar pencere geçince kaçmış sayılır", () => {
    const l = new DrumLesson(p, "flow", { speed: 1, autoKick: true, demo: false });
    l.latency = 0;
    runTo(l, GOOD + 0.05);
    expect(l.missed).toBeGreaterThanOrEqual(1);
  });

  it("sayım tıkları ve otomatik bas davul zamanlanır, oyuncunun notaları zamanlanmaz", () => {
    const l = new DrumLesson(p, "flow", { speed: 1, autoKick: true, demo: false });
    const events = [];
    for (let i = 0; i < 2000 && !l.finished; i++) {
      l.advance(0.016);
      events.push(...l.due(0.12));
    }
    expect(events.filter((e) => e.kind === "click" && e.t < 0)).toHaveLength(4);
    expect(events.some((e) => e.kind === "note" && e.piece === "kick")).toBe(true);
    expect(events.some((e) => e.kind === "note" && e.piece === "snare")).toBe(false);
    // Hiçbir olay iki kez zamanlanmaz
    const keys = events.map((e) => `${e.kind}:${e.piece}:${e.t.toFixed(4)}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("Dinle: bütün notaları motor çalar ve ders biter", () => {
    const l = new DrumLesson(p, "wait", { speed: 1, autoKick: false, demo: true });
    let notes = 0;
    for (let i = 0; i < 4000 && !l.finished; i++) {
      l.advance(0.016);
      notes += l.due(0.12).filter((e) => e.kind === "note").length;
    }
    expect(l.finished).toBe(true);
    expect(notes).toBe(l.notes.length);
  });
});

// ------------------------------------------------------------ ses ve izin

describe("ses ve kamera izni", () => {
  it("vuruş gücü arttıkça ses yükselir ve parlaklaşır", () => {
    for (let v = 0; v < 1; v += 0.1) {
      expect(velocityGain(v + 0.1)).toBeGreaterThan(velocityGain(v));
      expect(velocityCutoff("snare", v + 0.1)).toBeGreaterThan(velocityCutoff("snare", v));
    }
    expect(velocityGain(1)).toBeCloseTo(1, 6);
  });

  it("kamera yalnızca Air Drums sayfasında da açılır", () => {
    expect(permissionsPolicyFor("/air-drums")).toBe(CAMERA_PERMISSIONS_POLICY);
    expect(permissionsPolicyFor("/air-drums/")).toBe(CAMERA_PERMISSIONS_POLICY);
  });
});

import { describe, expect, it } from "vitest";

import {
  CAMERA_PERMISSIONS_POLICY,
  DEFAULT_PERMISSIONS_POLICY,
  cameraAliasTarget,
  permissionsPolicyFor,
} from "@/lib/permissions-policy";
import {
  classifyError,
  describeError,
  isCameraBlockedByDocumentPolicy,
  reloadOnceForCameraPolicy,
  type DocumentWithPolicy,
} from "@/components/air-harp/errors";
import { lengthToMidi, midiToFreq, noteName, quantize, SCALES } from "@/components/air-harp/engine/scale";
import { HarpString, sideOf } from "@/components/air-harp/engine/strings";

describe("Air Harp kamera izni", () => {
  it("yalnızca /air-harp ve /air-piano kamerayı açar", () => {
    expect(permissionsPolicyFor("/air-harp")).toBe(CAMERA_PERMISSIONS_POLICY);
    expect(permissionsPolicyFor("/air-harp/")).toBe(CAMERA_PERMISSIONS_POLICY);
    expect(permissionsPolicyFor("/air-piano")).toBe(CAMERA_PERMISSIONS_POLICY);
    expect(permissionsPolicyFor("/air-piano/")).toBe(CAMERA_PERMISSIONS_POLICY);
  });

  it("sitenin geri kalanında kamera kapalı kalır", () => {
    for (const p of ["/", "/games", "/learn", "/air-harpoon", "/x/air-harp", "/air-pianos", "/x/air-piano"]) {
      expect(permissionsPolicyFor(p)).toBe(DEFAULT_PERMISSIONS_POLICY);
    }
    expect(DEFAULT_PERMISSIONS_POLICY).toContain("camera=()");
  });

  it("Türkçe URL kısayollarını asıl enstrüman yollarına yönlendirir", () => {
    expect(cameraAliasTarget("/air-piyano")).toBe("/air-piano");
    expect(cameraAliasTarget("/air-piyano/")).toBe("/air-piano");
    expect(cameraAliasTarget("/air-arp")).toBe("/air-harp");
    expect(cameraAliasTarget("/air-bateri")).toBe("/air-drums");
    expect(cameraAliasTarget("/air-piano")).toBeNull();
    expect(cameraAliasTarget("/air-piyanos")).toBeNull();
  });

  it("belge politikası kamerayı engelliyorsa (SPA geçişi) tespit eder", () => {
    const blocked = { featurePolicy: { allowsFeature: (f: string) => f !== "camera" } } as unknown as DocumentWithPolicy;
    const allowed = { permissionsPolicy: { allowsFeature: () => true } } as unknown as DocumentWithPolicy;
    const unsupported = {} as unknown as DocumentWithPolicy;

    expect(isCameraBlockedByDocumentPolicy(blocked)).toBe(true);
    expect(isCameraBlockedByDocumentPolicy(allowed)).toBe(false);
    expect(isCameraBlockedByDocumentPolicy(unsupported)).toBe(false);
  });

  it("belge politikası için sayfayı en fazla bir kez yeniler (döngüye girmez)", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
    };
    let reloads = 0;
    const reload = () => {
      reloads += 1;
    };

    expect(reloadOnceForCameraPolicy({ pathname: "/air-piano", now: 1000, storage, reload })).toBe(true);
    expect(reloads).toBe(1);
    // 10 saniye içinde aynı yolda tekrar yenileme yapmaz
    expect(reloadOnceForCameraPolicy({ pathname: "/air-piano", now: 5000, storage, reload })).toBe(false);
    expect(reloads).toBe(1);
    // Farklı yolda ya da süre dolunca yeniden izin verir
    expect(reloadOnceForCameraPolicy({ pathname: "/air-harp", now: 5000, storage, reload })).toBe(true);
    expect(reloads).toBe(2);
    expect(reloadOnceForCameraPolicy({ pathname: "/air-harp", now: 20_000, storage, reload })).toBe(true);
    expect(reloads).toBe(3);
  });

  it("işletim sistemi engelini tarayıcı izni reddinden ayırır", () => {
    expect(classifyError({ name: "NotAllowedError", message: "Permission denied" })).toBe("denied");
    expect(classifyError({ name: "NotAllowedError", message: "Permission denied by system" })).toBe("systemDenied");
    expect(describeError("systemDenied", "Air Piano").title).toContain("Cihaz");
  });
});

describe("Air Harp gam ve nota", () => {
  const pcOf = (m: number) => ((m % 12) + 12) % 12;

  it("her gamda yalnızca gamın notaları çıkar", () => {
    for (const [id, def] of Object.entries(SCALES)) {
      for (let root = 0; root < 12; root++) {
        for (let m = 36; m <= 96; m += 0.37) {
          const q = quantize(m, id as keyof typeof SCALES, root);
          expect(def.steps).toContain(pcOf(q - root));
        }
      }
    }
  });

  it("referans videodaki Hirajoshi notalarını (Do Re Mib Sol Lab) üretir", () => {
    const pcs = new Set<number>();
    for (let len = 0.03; len < 1; len += 0.005) pcs.add(pcOf(lengthToMidi(len, "hirajoshi", 0)));
    expect(Array.from(pcs).sort((a, b) => a - b)).toEqual([0, 2, 3, 7, 8]);
  });

  it("kısa tel tiz, uzun tel pes çalar", () => {
    let prev = Infinity;
    for (let len = 0.05; len <= 1; len += 0.05) {
      const m = lengthToMidi(len, "chromatic", 0);
      expect(m).toBeLessThanOrEqual(prev);
      prev = m;
    }
    // Videoda ekranın ~yarısı kadar uzun tel ~150 Hz, çok kısa tel ~1500 Hz civarı.
    expect(midiToFreq(lengthToMidi(0.55, "hirajoshi", 0))).toBeGreaterThan(120);
    expect(midiToFreq(lengthToMidi(0.55, "hirajoshi", 0))).toBeLessThan(180);
    expect(midiToFreq(lengthToMidi(0.05, "hirajoshi", 0))).toBeGreaterThan(1200);
  });

  it("nota adları Türkçe", () => {
    expect(noteName(60)).toBe("Do4");
    expect(noteName(69)).toBe("La4");
    expect(noteName(63)).toBe("Re#4");
  });
});

describe("Air Harp tel fiziği", () => {
  it("telin hangi tarafında olunduğunu doğru bulur", () => {
    const a = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };
    expect(sideOf({ x: 50, y: 10 }, a, b).dist).toBeGreaterThan(0);
    expect(sideOf({ x: 50, y: -10 }, a, b).dist).toBeLessThan(0);
    expect(sideOf({ x: 25, y: 5 }, a, b).s).toBeCloseTo(0.25);
  });

  it("vurulan tel titreşir, uçlar sabit kalır ve zamanla söner", () => {
    const s = new HarpString({ x: 0, y: 0 }, { x: 300, y: 0 }, 48, 0);
    expect(s.displacement(0.5, 0)).toBe(0);
    s.pluck(0.5, 30, 1, 1, 1000);
    expect(Math.abs(s.displacement(0.5, 1000))).toBeGreaterThan(20);
    expect(Math.abs(s.displacement(0, 1000))).toBeLessThan(1e-6);
    expect(Math.abs(s.displacement(1, 1000))).toBeLessThan(1e-6);
    expect(s.energyAt(1000)).toBeGreaterThan(s.energyAt(3000));
    expect(Math.abs(s.displacement(0.5, 4900))).toBeLessThan(1);
  });
});

// ------------------------------------------------------------ modlar

import { chordSet, voiceChord } from "@/components/air-harp/engine/chords";
import { ChordMode, DepthHarpMode, harpPositions, LearnMode, scaleNotes, type ModeHost } from "@/components/air-harp/engine/modes";
import { parseNote, songPitches, SONGS } from "@/components/air-harp/engine/songs";

function fakeHost(): ModeHost {
  return {
    layout: { width: 1280, height: 720, videoW: 1280, videoH: 720, scale: 1, offX: 0, offY: 0 },
    audio: { setPad: () => undefined } as unknown as ModeHost["audio"],
    sparks: { emit: () => undefined, emitAlong: () => undefined } as unknown as ModeHost["sparks"],
    modeSettings: { harpScale: "pentatonic", root: 0, chordKey: "major", chordPad: false, showNotes: true, depthSensitivity: 0.5 },
    strings: [],
    playString: () => undefined,
    notify: () => undefined,
    handDepth: () => null,
  };
}

describe("Air Harp şarkıları", () => {
  it("nota adlarını MIDI'ye çevirir", () => {
    expect(parseNote("C4")).toBe(60);
    expect(parseNote("A4")).toBe(69);
    expect(parseNote("D#5")).toBe(75);
    expect(parseNote("Bb3")).toBe(58);
  });

  it("her şarkı çalınabilir aralıkta ve makul sayıda tel ister", () => {
    for (const s of SONGS) {
      const pitches = songPitches(s);
      expect(pitches.length).toBeGreaterThanOrEqual(4);
      expect(pitches.length).toBeLessThanOrEqual(12);
      expect(Math.min(...pitches)).toBeGreaterThanOrEqual(48);
      expect(Math.max(...pitches)).toBeLessThanOrEqual(84);
      expect(new Set(SONGS.map((x) => x.id)).size).toBe(SONGS.length);
    }
  });
});

describe("Air Harp akorları", () => {
  it("majör tonda Do–Sol–Lam–Fa ile başlar", () => {
    expect(chordSet("major", 0).slice(0, 4).map((c) => c.label)).toEqual(["Do", "Sol", "Lam", "Fa"]);
  });

  it("minör tonda armonik V (majör) kullanır", () => {
    const set = chordSet("minor", 9); // La minör
    expect(set[0].label).toBe("Lam");
    expect(set[2].label).toBe("Mi");
  });

  it("teller yalnızca akor notalarından oluşur ve yükselir", () => {
    const g = chordSet("major", 0)[1];
    const notes = voiceChord(g, 10);
    expect(notes).toHaveLength(10);
    for (let i = 1; i < notes.length; i++) expect(notes[i]).toBeGreaterThan(notes[i - 1]);
    for (const m of notes) expect(g.pcs).toContain(m % 12);
  });

  it("akor değişince teller yeniden akort edilir", () => {
    const host = fakeHost();
    const mode = new ChordMode();
    mode.build(host, 0);
    mode.select(host, 1, 0); // Sol
    for (const s of host.strings) expect([7, 11, 2]).toContain(s.midi % 12);
    expect(mode.status().chord).toBe("Sol");
  });
});

describe("Air Harp arp düzeni", () => {
  it("teller soldan sağa dizilir, pes teller daha uzundur", () => {
    const pos = harpPositions(8, { x0: 100, x1: 900, top: 100, bottom: 600 });
    for (let i = 1; i < pos.length; i++) {
      expect(pos[i].a.x).toBeGreaterThan(pos[i - 1].a.x);
      expect(pos[i].b.y - pos[i].a.y).toBeLessThan(pos[i - 1].b.y - pos[i - 1].a.y);
    }
  });

  it("gam notaları yükselerek seçilir", () => {
    expect(scaleNotes("pentatonic", 0, 48, 6)).toEqual([48, 50, 52, 55, 57, 60]);
  });
});

describe("Air Harp eğitim modu", () => {
  it("doğru teller sırayla çalınınca şarkı biter", () => {
    const host = fakeHost();
    const lesson = new LearnMode("ode-to-joy");
    lesson.build(host, 0);
    const song = SONGS.find((s) => s.id === "ode-to-joy")!;
    const seq = song.notes.filter((n) => n.midi !== null).map((n) => n.midi as number);
    let t = 1000;
    for (const m of seq) {
      const s = host.strings.find((x) => x.midi === m)!;
      lesson.onPluck(host, s, 0.8, t, false);
      t += 400;
    }
    expect(lesson.finished).toBe(true);
    expect(lesson.mistakes).toBe(0);
  });

  it("yanlış tel hata sayar, hemen ardından gelen sürtünme saymaz", () => {
    const host = fakeHost();
    const lesson = new LearnMode("ode-to-joy"); // Mi Mi Fa Sol …
    lesson.build(host, 0);
    const byMidi = (m: number) => host.strings.find((x) => x.midi === m)!;
    lesson.onPluck(host, byMidi(60), 0.8, 1000, false); // yanlış (Do)
    expect(lesson.mistakes).toBe(1);
    lesson.onPluck(host, byMidi(64), 0.8, 2000, false); // doğru (Mi)
    lesson.onPluck(host, byMidi(65), 0.8, 2100, false); // sürtünme: sayılmaz, ilerletmez
    expect(lesson.mistakes).toBe(1);
    expect(lesson.index).toBe(1);
    // Aynı nota art arda: çok hızlı ikinci geçiş tek hareket sayılır.
    lesson.onPluck(host, byMidi(64), 0.8, 2050, false);
    expect(lesson.index).toBe(1);
    lesson.onPluck(host, byMidi(64), 0.8, 2400, false);
    expect(lesson.index).toBe(2);
  });

  it("programla çalınan (demo) notalar sayılmaz; eğitimde nişanlı çalma kullanılır", () => {
    const host = fakeHost();
    const lesson = new LearnMode("ode-to-joy");
    lesson.build(host, 0);
    const mi = host.strings.find((x) => x.midi === 64)!;
    lesson.onPluck(host, mi, 0.8, 1000, true);
    expect(lesson.index).toBe(0);
    expect(lesson.pluckStyle).toBe("aimed");
    expect((new ChordMode() as { pluckStyle?: string }).pluckStyle).toBeUndefined();
  });
});

// ------------------------------------------------------------ derinlik

import { DepthGate } from "@/components/air-harp/engine/depth";
import type { TrackedHand } from "@/components/air-harp/engine/hands";

function fakeHand(size: number, x = 0.5): TrackedHand {
  return { id: 1, visible: true, size, norm: [{ x, y: 0.5, z: 0 }] } as unknown as TrackedHand;
}

describe("Air Harp derinlik", () => {
  function calibrated(): { gate: DepthGate; t: number } {
    const gate = new DepthGate();
    let t = 0;
    for (let i = 0; i < 45; i++) gate.update([fakeHand(100)], (t += 33));
    return { gate, t };
  }

  it("durağan elle kalibre olur", () => {
    const { gate } = calibrated();
    expect(gate.calibrating).toBe(false);
  });

  it("öne itilen el içeri girer, kısa bekleme sonrası çalabilir; geri çekilince çıkar", () => {
    const c = calibrated();
    const gate = c.gate;
    let t = c.t;
    const pushed = fakeHand(125);
    gate.update([pushed], (t += 33));
    expect(gate.isInside(pushed)).toBe(true);
    expect(gate.canPluck(pushed, t)).toBe(false); // giriş anı sayılmaz
    gate.update([pushed], (t += 120));
    expect(gate.canPluck(pushed, t)).toBe(true);
    // Eşik arası (histerezis): biraz geri gelmek çıkarmaz
    const mid = fakeHand(110);
    gate.update([mid], (t += 33));
    expect(gate.isInside(mid)).toBe(true);
    const back = fakeHand(100);
    gate.update([back], (t += 33));
    expect(gate.isInside(back)).toBe(false);
  });

  it("titreşim (±%3) içeri sokmaz", () => {
    const c = calibrated();
    const gate = c.gate;
    let t = c.t;
    for (let i = 0; i < 60; i++) {
      const h = fakeHand(100 * (1 + (i % 2 ? 0.03 : -0.03)));
      gate.update([h], (t += 33));
      expect(gate.isInside(h)).toBe(false);
    }
  });
});

describe("Air Harp 3B arp", () => {
  function setup() {
    const host = fakeHost();
    let ratio = 1;
    host.handDepth = () => ratio;
    const mode = new DepthHarpMode();
    mode.build(host, 0);
    const hand = { id: 7, visible: true } as unknown as TrackedHand;
    // Katman değişimi iki ardışık kare ister: her ölçümü iki kare uygula.
    const at = (r: number) => {
      ratio = r;
      mode.update(host, [hand]);
      mode.update(host, [hand]);
      return mode.layerOf(7);
    };
    return { host, mode, hand, at };
  }

  it("üst teller yakın, alt teller uzak katmanda; teller yukarıdan aşağı dizili", () => {
    const { host, at } = setup();
    const n = host.strings.length;
    for (let i = 1; i < n; i++) expect(host.strings[i].a.y).toBeGreaterThan(host.strings[i - 1].a.y);
    expect(at(1.4)).toBe(0);
    expect(at(0.7)).toBe(n - 1);
  });

  it("yalnızca elin bulunduğu katmandaki tel çalınabilir", () => {
    const { host, mode, hand, at } = setup();
    at(1.4);
    expect(mode.allowPluck(host, host.strings[0], hand)).toBe(true);
    expect(mode.allowPluck(host, host.strings[1], hand)).toBe(false);
    expect(mode.allowPluck(host, host.strings[host.strings.length - 1], hand)).toBe(false);
  });

  it("ölçüm titreşimi (±%3) katmanı değiştirmez", () => {
    const { at } = setup();
    const first = at(1.0);
    for (let i = 0; i < 20; i++) expect(at(i % 2 ? 1.03 : 0.97)).toBe(first);
  });

  it("tek karelik sıçrama katmanı değiştirmez", () => {
    const { host, mode, hand } = setup();
    let r = 1;
    host.handDepth = () => r;
    mode.update(host, [hand]);
    mode.update(host, [hand]);
    const first = mode.layerOf(7);
    r = 1.3;
    mode.update(host, [hand]);
    r = 1;
    mode.update(host, [hand]);
    expect(mode.layerOf(7)).toBe(first);
  });
});

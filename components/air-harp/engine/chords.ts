/**
 * Akor modu için akor setleri.
 *
 * Seçili tondaki en kullanışlı altı akor sunulur. Majörde sıralama I–V–vi–IV
 * ile başlar: dünyadaki pop şarkılarının çoğu bu dört akorla çalınabilir.
 * Minörde armonik minörün majör V akoru kullanılır (daha "çözülen" bir ses).
 */

import { ROOT_NAMES } from "./scale";

export type ChordKey = "major" | "minor";

export interface ChordDef {
  /** Kök perde sınıfı (0 = Do). */
  root: number;
  minor: boolean;
  /** Perde sınıfları (kök, üçlü, beşli). */
  pcs: number[];
  label: string;
}

const MAJOR_DEGREES: [number, boolean][] = [
  [0, false], // I
  [7, false], // V
  [9, true], // vi
  [5, false], // IV
  [2, true], // ii
  [4, true], // iii
];

const MINOR_DEGREES: [number, boolean][] = [
  [0, true], // i
  [5, true], // iv
  [7, false], // V
  [8, false], // VI
  [3, false], // III
  [10, false], // VII
];

export function makeChord(root: number, minor: boolean): ChordDef {
  const r = ((root % 12) + 12) % 12;
  return {
    root: r,
    minor,
    pcs: [r, (r + (minor ? 3 : 4)) % 12, (r + 7) % 12],
    label: `${ROOT_NAMES[r]}${minor ? "m" : ""}`,
  };
}

export function chordSet(key: ChordKey, tonic: number): ChordDef[] {
  const degrees = key === "major" ? MAJOR_DEGREES : MINOR_DEGREES;
  return degrees.map(([offset, minor]) => makeChord(tonic + offset, minor));
}

/**
 * Akorun notalarını tellere dağıtır: `low`dan başlayıp yukarı doğru akorun
 * perde sınıflarına uyan ilk `count` nota. Akor değişince her tel yalnızca
 * birkaç yarım ses kayar; böylece eller aynı yerde kalıp akor değiştirebilir.
 */
export function voiceChord(chord: ChordDef, count: number, low = 45): number[] {
  const out: number[] = [];
  for (let m = low; out.length < count && m < 120; m++) {
    if (chord.pcs.includes(((m % 12) + 12) % 12)) out.push(m);
  }
  return out;
}

/** Arka plandaki yumuşak "pad" sesi için: kök bir oktav aşağıda + üç ses. */
export function padVoicing(chord: ChordDef): number[] {
  const base = 48 + chord.root; // Do3 civarı
  const third = base + (chord.minor ? 3 : 4);
  const fifth = base + 7;
  return [base - 12, base, third, fifth];
}

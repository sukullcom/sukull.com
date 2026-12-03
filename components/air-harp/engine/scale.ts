/**
 * Telin uzunluğundan notaya.
 *
 * Referans videodaki sesi analiz ettik: perde gerçek bir tel gibi uzunlukla
 * ters orantılı (f ≈ K / uzunluk) ve sonra bir gama yuvarlanıyor. Duyulan
 * notalar Do-Re-Mib-Sol-Lab, yani Do üzerine Hirajoshi (Japon) gamı. Tel
 * sürüklenirken nota her basamak değiştiğinde yeniden "tık" diye çalıyor.
 */

export type ScaleId = "hirajoshi" | "pentatonic" | "minorPentatonic" | "hicaz" | "major" | "chromatic";

export interface ScaleDef {
  label: string;
  steps: readonly number[];
}

export const SCALES: Record<ScaleId, ScaleDef> = {
  hirajoshi: { label: "Japon (Hirajoshi)", steps: [0, 2, 3, 7, 8] },
  pentatonic: { label: "Majör Pentatonik", steps: [0, 2, 4, 7, 9] },
  minorPentatonic: { label: "Minör Pentatonik", steps: [0, 3, 5, 7, 10] },
  hicaz: { label: "Hicaz", steps: [0, 1, 4, 5, 7, 8, 10] },
  major: { label: "Majör (Do majör)", steps: [0, 2, 4, 5, 7, 9, 11] },
  chromatic: { label: "Kromatik", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
};

export const ROOT_NAMES = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"] as const;

/** Uzunluk (ekranın uzun kenarına göre 0..1) × frekans. Videodan ölçüldü. */
const LENGTH_FREQ_K = 80;
export const MIN_MIDI = 36; // Do2
export const MAX_MIDI = 96; // Do7

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq: number): number {
  return 69 + 12 * Math.log2(freq / 440);
}

/** Bir MIDI değerini gamın en yakın notasına yuvarlar. */
export function quantize(midiFloat: number, scale: ScaleId, root: number): number {
  const steps = SCALES[scale].steps;
  const clamped = Math.min(MAX_MIDI, Math.max(MIN_MIDI, midiFloat));
  // Adaylar yalnızca izinli aralıkta aranır; sonradan kırpmak gam dışı nota üretebilir.
  const lo = Math.max(MIN_MIDI, Math.floor(clamped) - 12);
  const hi = Math.min(MAX_MIDI, Math.floor(clamped) + 13);
  let best = -1;
  let bestDist = Infinity;
  for (let m = lo; m <= hi; m++) {
    const pc = (((m - root) % 12) + 12) % 12;
    if (!steps.includes(pc)) continue;
    const d = Math.abs(m - clamped);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

/** Normalize uzunluk → gama oturmuş MIDI notası. */
export function lengthToMidi(lengthNorm: number, scale: ScaleId, root: number): number {
  const f = LENGTH_FREQ_K / Math.max(0.01, lengthNorm);
  return quantize(freqToMidi(f), scale, root);
}

export function noteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${ROOT_NAMES[pc]}${octave}`;
}

/** Notaya göre renk tonu: pes notalar sıcak, tiz notalar soğuk/pembe. */
export function midiToHue(midi: number): number {
  const t = (midi - MIN_MIDI) / (MAX_MIDI - MIN_MIDI);
  // 45 (altın) → 160 (turkuaz) → 300 (pembe)
  return 45 + t * 255;
}

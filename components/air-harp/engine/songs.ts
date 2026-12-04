/**
 * Eğitim modu şarkıları.
 *
 * Yeni şarkı eklemek için `SONGS` dizisine bir kayıt eklemek yeterli:
 *   - Nota: "E4", "D#5", "Bb3"; sus: "r".
 *   - Süre (vuruş): ":2", ":0.5" … verilmezse 1 vuruş.
 * Teller, şarkıda geçen notalardan otomatik oluşturulur (pesten tize).
 */

export interface SongNote {
  /** MIDI numarası; sus için null. */
  midi: number | null;
  beats: number;
  /**
   * Aynı anda (çift el / akor olarak) basılacak ek notalar (piyano eğitiminde).
   * Her birinin kendi süresi vardır; adım `beats` kadar ilerler.
   */
  chord?: { midi: number; beats: number }[];
}

export interface Song {
  id: string;
  title: string;
  subtitle: string;
  level: 1 | 2 | 3;
  bpm: number;
  notes: SongNote[];
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseNote(token: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(token);
  if (!m) throw new Error(`Geçersiz nota: ${token}`);
  const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + LETTERS[m[1]] + acc;
}

function parsePart(part: string): { midi: number | null; beats: number } {
  const [name, dur] = part.split(":");
  const beats = dur ? Number(dur) : 1;
  if (!(beats > 0)) throw new Error(`Geçersiz süre: ${part}`);
  return { midi: name === "r" ? null : parseNote(name), beats };
}

export function parseMelody(src: string): SongNote[] {
  return src
    .split(/[\s|]+/)
    .filter(Boolean)
    .map((tok) => {
      const parts = tok.split("+").map(parsePart);
      const main = parts[parts.length - 1];
      if (parts.length === 1) return main;
      const chord = parts
        .slice(0, -1)
        .filter((p): p is { midi: number; beats: number } => p.midi !== null);
      return chord.length ? { ...main, chord } : main;
    });
}

function song(id: string, title: string, subtitle: string, level: 1 | 2 | 3, bpm: number, melody: string): Song {
  return { id, title, subtitle, level, bpm, notes: parseMelody(melody) };
}

export const SONGS: Song[] = [
  song(
    "ode-to-joy",
    "Neşeye Övgü",
    "Beethoven · 9. Senfoni",
    1,
    104,
    `E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:0.5 D4:2 |
     E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:0.5 C4:2`,
  ),
  song(
    "twinkle",
    "Parla Parla Küçük Yıldız",
    "Fransız halk ezgisi",
    1,
    100,
    `C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 |
     G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 |
     C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2`,
  ),
  song(
    "daha-dun",
    "Daha Dün Annemizin",
    "Halk ezgisi (Hänschen klein)",
    1,
    112,
    `G4 E4 E4:2 | F4 D4 D4:2 | C4 D4 E4 F4 | G4 G4 G4:2 |
     G4 E4 E4:2 | F4 D4 D4:2 | C4 E4 G4 G4 | C4:4`,
  ),
  song(
    "jingle-bells",
    "Jingle Bells",
    "J. Pierpont · 1857",
    2,
    132,
    `E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:0.5 | E4:4 |
     F4 F4 F4:1.5 F4:0.5 | F4 E4 E4 E4:0.5 E4:0.5 | E4 D4 D4 E4 | D4:2 G4:2 |
     E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:0.5 | E4:4 |
     F4 F4 F4 F4 | F4 E4 E4 E4:0.5 E4:0.5 | G4 G4 F4 D4 | C4:4`,
  ),
  song(
    "frere-jacques",
    "Frère Jacques",
    "Fransız halk şarkısı",
    2,
    108,
    `C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 |
     G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 | G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4 C4 |
     C4 G3 C4:2 | C4 G3 C4:2`,
  ),
  song(
    "interstellar-short",
    "Interstellar — Kısa",
    "Hans Zimmer · 4 adımlı kısa sürüm (çift el)",
    1,
    120,
    `F3:4+A4:1 E5:1 A4:1 E5:1 |
     G3:4+B4:1 E5:1 B4:1 E5:1 |
     A3:4+C5:1 E5:1 C5:1 E5:1 |
     G3:4+D5:1 E5:1 D5:1 E5:1 |
     F3:4+A4:1 E5:1 A4:1 E5:1 |
     G3:4+B4:1 E5:1 B4:1 E5:1 |
     A3:4+C5:1 E5:1 C5:1 E5:1 |
     G3:4+D5:1 E5:1 C5:1 B4:1 |
     A3:4+A4:4`,
  ),
  song(
    "interstellar",
    "Interstellar — Main Theme",
    "Hans Zimmer · Cornfield Chase (çift el)",
    2,
    120,
    `F3:6+A4:1 E5:2 A4:1 E5:2 |
     G3:6+B4:1 E5:2 B4:1 E5:2 |
     A3:6+C5:1 E5:2 C5:1 E5:2 |
     G3:6+D5:1 E5:2 D5:1 E5:2 |
     F3:4+A4:1 E5:1 A4:1 E5:1 |
     G3:4+B4:1 E5:1 B4:1 E5:1 |
     A3:4+C5:1 E5:1 C5:1 E5:1 |
     G3:4+D5:1 E5:1 D5:1 E5:1 |
     F3:6+A4:1 E5:1 A4:1 E5:1 A4:1 E5:1 |
     G3:6+B4:1 E5:1 B4:1 E5:1 B4:1 E5:1 |
     A3:6+C5:1 E5:1 C5:1 E5:1 C5:1 E5:1 |
     G3:6+D5:1 E5:1 D5:1 E5:1 C5:1 B4:1 |
     F3:4+A4:1 E5:1 A4:1 E5:1 |
     G3:4+B4:1 E5:1 B4:1 E5:1 |
     A3:4+C5:1 E5:1 C5:1 E5:1 |
     G3:4+D5:1 E5:1 C5:1 B4:1 |
     A3:4+A4:4`,
  ),
  song(
    "inception-time",
    "Inception — Time",
    "Hans Zimmer · ana tema",
    2,
    76,
    `A4:2 C5:2 | E4:2 G4:2 | G4:2 B4:2 | D4:2 F#4:2 |
     A4:2 C5:2 | E4:2 B4:2 | G4:2 B4:2 | D4:2 F#4:2 |
     C5:1.5 C5:0.5 B4 A4 | G4:1.5 E4 F#4:0.5 E4 |
     B4:1.5 B4:0.5 A4 G4 | F#4:1.5 D4 E4:0.5 D4 |
     C5:1.5 C5:0.5 B4 A4 | B4:1.5 C5:0.5 A4 G4 |
     B4:1.5 B4:0.5 A4 G4 | F#4:1.5 D4 E4:0.5 D4 |
     C5:2 B4:2 | A4:4`,
  ),
  song(
    "game-of-thrones",
    "Game of Thrones",
    "Ramin Djawadi · ana tema",
    2,
    120,
    `E5:3 | A4:2 C5:0.5 D5:0.5 | E5:3 | A4:2 C5:0.5 D5:0.5 | B4:3 |
     D5:3 | G4:2 C5:0.5 B4:0.5 | D5:3 | G4:2 B4:0.5 A4:0.5 | A4:3 |
     E5:3 | A4:2 C5:0.5 D5:0.5 | E5:3 | A4:2 C5:0.5 D5:0.5 | B4:3 |
     D5:3 | G4:2 C5:0.5 B4:0.5 | D5:3 | G4:2 B4:0.5 A4:0.5 | A4:3`,
  ),
  song(
    "pirates",
    "Karayip Korsanları",
    "Klaus Badelt · He's a Pirate",
    2,
    156,
    `A3 C4 | D4:2 D4:2 D4 E4 | F4:2 F4:2 F4 G4 | E4:2 E4:2 D4 C4 | C4 D4:3 |
     A3 C4 | D4:2 D4:2 D4 E4 | F4:2 F4:2 F4 G4 | E4:2 E4:2 D4 C4 | D4:4 |
     A3 C4 | D4:2 D4:2 D4 F4 | G4:2 G4:2 G4 A4 | Bb4:2 Bb4:2 A4 G4 | A4 D4:3 |
     D4 E4 | F4:2 F4:2 G4:2 | A4 D4:3 | D4 F4 | E4:2 E4:2 D4 C4 | D4:4`,
  ),
  song(
    "bella-ciao",
    "Bella Ciao",
    "İtalyan halk ezgisi",
    2,
    104,
    `E4:0.5 A4:0.5 B4:0.5 C5:0.5 | A4:2 |
     E4:0.5 A4:0.5 B4:0.5 C5:0.5 | A4:2 |
     E4:0.5 A4:0.5 B4:0.5 | C5 B4:0.5 A4:0.5 C5 B4:0.5 A4:0.5 |
     E5 E5 E5 D5:0.5 E5:0.5 | F5 F5:2 |
     F5:0.5 E5:0.5 D5:0.5 F5:0.5 | E5 E5:2 |
     E5:0.5 D5:0.5 C5:0.5 | B4 E5 B4 C5 | A4:3`,
  ),
  song(
    "uzay-yolculugu",
    "Uzay Yolculuğu",
    "Özgün parça · Interstellar havasında",
    2,
    72,
    `A3 C4 E4 A4 | G4 E4 C4:2 | F4 E4 D4 C4 | B3 C4 D4:2 |
     A3 C4 E4 A4 | G4 E4 G4:2 | A4 G4 F4 E4 | D4:2 E4:2 |
     C4 E4 G4 E4 | D4 F4 A4 F4 | E4 G4 E4 C4 | B3 D4 E4:2 |
     A3 C4 E4 A4 | E4:2 C4 B3 | A3:4`,
  ),
  song(
    "sakura",
    "Sakura Sakura",
    "Japon halk şarkısı",
    2,
    84,
    `A4 A4 B4:2 | A4 A4 B4:2 | A4 B4 C5 B4 | A4 B4:0.5 A4:0.5 F4:2 |
     E4 C4 E4 F4 | E4 E4:0.5 C4:0.5 B3:2 | A4 B4 C5 B4 | A4 B4:0.5 A4:0.5 F4:2 |
     E4 C4 E4 F4 | E4 E4:0.5 C4:0.5 B3:2 | A4 A4 B4:2 | A4 A4 B4:2 |
     E4 F4 B4:0.5 A4:0.5 F4 | E4:4`,
  ),
  song(
    "fur-elise",
    "Für Elise",
    "Beethoven · ana tema (sade)",
    3,
    170,
    `E5 D#5 E5 D#5 E5 B4 D5 C5 A4:2 r |
     C4 E4 A4 B4:2 r | E4 G#4 B4 C5:2 r |
     E4 E5 D#5 E5 D#5 E5 B4 D5 C5 A4:2 r |
     C4 E4 A4 B4:2 r | E4 C5 B4 A4:3`,
  ),
];

export function getSong(id: string): Song | undefined {
  return SONGS.find((s) => s.id === id);
}

/** Şarkıda geçen benzersiz notalar, pesten tize. */
export function songPitches(s: Song): number[] {
  const set: number[] = [];
  for (const n of s.notes) if (n.midi !== null && !set.includes(n.midi)) set.push(n.midi);
  return set.sort((a, b) => a - b);
}

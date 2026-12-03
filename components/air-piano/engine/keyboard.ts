/**
 * Piyano klavyesi yerleşimi.
 *
 * Klavye ekranın altında durur. Her tuşun bir "şeridi" vardır: tuşun x
 * aralığı ekranın tepesine kadar uzar. Parmak ucu hangi şeridin üzerindeyse
 * o parmak o tuşa basar; eğitim modunda düşen notalar da bu şeritlerde akar.
 *
 * Siyah tuşların vuruş alanı görselden biraz dardır: parmak iki beyaz tuşun
 * sınırına yakın titrediğinde yanlışlıkla siyah tuşa basılmasın.
 */

const BLACK_PCS = [1, 3, 6, 8, 10];

export function isBlack(midi: number): boolean {
  return BLACK_PCS.includes(((midi % 12) + 12) % 12);
}

export interface PianoKey {
  midi: number;
  black: boolean;
  /** Sol kenar (piksel) */
  x: number;
  w: number;
}

export interface KeyboardLayout {
  keys: PianoKey[];
  lo: number;
  hi: number;
  /** Klavyenin üst kenarı (piksel) */
  top: number;
  height: number;
  blackHeight: number;
  whiteW: number;
  x0: number;
  x1: number;
  showBlack: boolean;
}

/**
 * Parmak uçları tuşun üstünden bu oranda aşağıda durur. Gerçek piyanoda
 * olduğu gibi dinlenen parmaklar beyaz tuşların siyah tuşsuz alt kısmında
 * durur (siyah tuşlar üstten %62'ye iner); siyah tuş için parmak yukarı uzanır.
 */
export const TIP_DEPTH = 0.8;

/**
 * Siyah tuşun alt ucunun biraz altına kadar siyah tuş sayılır (oran:
 * klavye yüksekliği). Alt sınıra yakın titreşen parmak siyaha kaçmasın diye
 * küçük tutulur.
 */
const BLACK_REACH = 0.04;

/** Görsel siyah tuş genişliği (beyaz tuşa oranla). */
const BLACK_W = 0.6;
/** Siyah tuşun vuruş alanı (beyaz tuşa oranla). */
const BLACK_HIT_W = 0.5;

export function buildKeyboard(
  lo: number,
  hi: number,
  width: number,
  height: number,
  opts: {
    showBlack: boolean;
    bottomInset?: number;
    /** Üst kenar (piksel): sabit konum */
    top?: number;
    /**
     * Dinlenen parmak uçlarının yüksekliği (piksel). Verilirse tuşlar uzun olur
     * ve parmak uçları tuşların üst kısmına oturur: parmak gerçekten tuşun
     * üstünde durur, büküldüğünde tuşun içine iner.
     */
    tipLine?: number;
    /** Üst kenar en az bu kadar aşağıda (ör. eğitimde düşen notalara yer) */
    minTop?: number;
  },
): KeyboardLayout {
  // Uçlar beyaz tuş olsun.
  while (isBlack(lo)) lo--;
  while (isBlack(hi)) hi++;
  let whiteCount = 0;
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) whiteCount++;
  const margin = Math.max(8, width * 0.015);
  const whiteW = (width - margin * 2) / whiteCount;
  const inset = opts.bottomInset ?? 6;
  // Yukarıda duran klavye daha kısa: altındaki avuç ve bilek görünür kalsın.
  const kbH =
    opts.tipLine !== undefined
      ? Math.max(92, Math.min(210, height * 0.23, whiteW * 4.4))
      : opts.top === undefined
        ? Math.max(86, Math.min(210, height * 0.22, whiteW * 5.2))
        : Math.max(70, Math.min(170, height * 0.17, whiteW * 4.5));
  // Altta piyano gövdesi çizilir: ona da yer kalsın.
  const bottomTop = height - kbH - inset - (opts.tipLine !== undefined ? kbH * 0.16 : 0);
  const want = opts.tipLine !== undefined ? opts.tipLine - kbH * TIP_DEPTH : opts.top;
  const minTop = Math.max(Math.min(64, height * 0.1), opts.minTop ?? 0);
  const top = want === undefined ? bottomTop : Math.max(Math.min(minTop, bottomTop), Math.min(bottomTop, want));
  const keys: PianoKey[] = [];
  let wi = 0;
  for (let m = lo; m <= hi; m++) {
    if (!isBlack(m)) {
      keys.push({ midi: m, black: false, x: margin + wi * whiteW, w: whiteW });
      wi++;
    } else if (opts.showBlack) {
      const bw = whiteW * BLACK_W;
      keys.push({ midi: m, black: true, x: margin + wi * whiteW - bw / 2, w: bw });
    }
  }
  return {
    keys,
    lo,
    hi,
    top,
    height: kbH,
    blackHeight: kbH * 0.62,
    whiteW,
    x0: margin,
    x1: width - margin,
    showBlack: opts.showBlack,
  };
}

/**
 * x konumundaki tuş (önce siyah tuşlara bakılır).
 *
 * `y` verilirse gerçek piyano gibi davranır: siyah tuşların alt ucunun
 * altında yalnızca beyaz tuş vardır. Verilmezse (parmak klavyeye bağlı
 * değil) yalnızca x'e bakılır.
 */
export function keyAt(kb: KeyboardLayout, x: number, y?: number): PianoKey | null {
  if (x < kb.x0 || x > kb.x1) return null;
  const inBlackZone = y === undefined || y <= kb.top + kb.blackHeight + kb.height * BLACK_REACH;
  if (kb.showBlack && inBlackZone) {
    for (const k of kb.keys) {
      if (!k.black) continue;
      const cx = k.x + k.w / 2;
      if (Math.abs(x - cx) <= (kb.whiteW * BLACK_HIT_W) / 2) return k;
    }
  }
  const wi = Math.floor((x - kb.x0) / kb.whiteW);
  let n = 0;
  for (const k of kb.keys) {
    if (k.black) continue;
    if (n === wi) return k;
    n++;
  }
  return null;
}

/**
 * y konumu klavyenin üzerinde mi. Üstte biraz pay var (parmak tuşun üst
 * kenarında olabilir); altta daha fazla: baş parmağın ucu doğal olarak öteki
 * parmaklardan aşağıda, tuşların önünde durur.
 */
export function overKeys(kb: KeyboardLayout, y: number): boolean {
  return y >= kb.top - kb.height * 0.4 && y <= kb.top + kb.height * 1.6;
}

export function keyByMidi(kb: KeyboardLayout, midi: number): PianoKey | undefined {
  return kb.keys.find((k) => k.midi === midi);
}

/**
 * Oktav sayısına göre aralık. Orta Do (C4 = 60) hep klavyede kalır.
 *  1 → Do4–Do5, 2 → Do3–Do5, 3 → Do3–Do6, 4 → Do2–Do6
 */
export function rangeForOctaves(octaves: number, shift = 0): { lo: number; hi: number } {
  const o = Math.max(1, Math.min(4, Math.round(octaves)));
  const table: Record<number, [number, number]> = { 1: [60, 72], 2: [48, 72], 3: [48, 84], 4: [36, 84] };
  const [lo, hi] = table[o];
  return { lo: lo + shift * 12, hi: hi + shift * 12 };
}

/** Bir şarkının notalarını kapsayan, Do'dan Do'ya en dar aralık. */
export function rangeForNotes(midis: number[]): { lo: number; hi: number } {
  const min = Math.min(...midis);
  const max = Math.max(...midis);
  const lo = Math.floor(min / 12) * 12;
  let hi = Math.ceil((max + 1) / 12) * 12;
  if (hi - lo < 12) hi = lo + 12;
  return { lo, hi };
}

/**
 * Aralığı, beyaz tuş sayısı hedefe ulaşana kadar iki yana (dönüşümlü) genişlet.
 * Eğitimde şarkı az nota kullanınca tuşlar parmaktan çok geniş olmasın; her
 * parmak ayrı tuşa düşsün.
 */
export function padRangeToWhites(lo: number, hi: number, targetWhites: number): { lo: number; hi: number } {
  const whites = (a: number, b: number) => {
    let n = 0;
    for (let m = a; m <= b; m++) if (!isBlack(m)) n++;
    return n;
  };
  let up = true;
  let guard = 0;
  while (whites(lo, hi) < targetWhites && guard++ < 60) {
    if (up && hi < 108) {
      hi++;
      while (isBlack(hi) && hi < 108) hi++;
    } else if (lo > 21) {
      lo--;
      while (isBlack(lo) && lo > 21) lo--;
    } else if (hi < 108) {
      hi++;
    } else break;
    up = !up;
  }
  return { lo, hi };
}

/**
 * Toplam `totalWhites` beyaz tuşluk bir aralık seç; şarkının en pes notası
 * soldan `targetIdx`. beyaz tuşa düşsün (ör. sağ elin baş parmağının altına).
 * Şarkı aralığı her zaman içeride kalır; klavye sınırları aşılmaz.
 */
export function rangePlacing(songLo: number, songHi: number, totalWhites: number, targetIdx: number): { lo: number; hi: number } {
  while (isBlack(songLo)) songLo--;
  while (isBlack(songHi)) songHi++;
  let songWhites = 0;
  for (let m = songLo; m <= songHi; m++) if (!isBlack(m)) songWhites++;
  const total = Math.max(totalWhites, songWhites);
  const idx = Math.max(0, Math.min(total - songWhites, Math.round(targetIdx)));
  let lo = songLo;
  for (let n = 0; n < idx && lo > 21; ) {
    lo--;
    if (!isBlack(lo)) n++;
  }
  let hi = lo;
  for (let n = 1; n < total && hi < 108; ) {
    hi++;
    if (!isBlack(hi)) n++;
  }
  // Üst sınıra dayandıysa kalanı alta ekle
  let count = 0;
  for (let m = lo; m <= hi; m++) if (!isBlack(m)) count++;
  while (count < total && lo > 21) {
    lo--;
    if (!isBlack(lo)) count++;
  }
  return { lo, hi: Math.max(hi, songHi) };
}

/** Parmak aralığına göre ekrana sığması gereken beyaz tuş sayısı. */
export function whitesForFingerGap(screenWidth: number, fingerGapPx: number): number {
  return Math.max(8, Math.min(29, Math.round(screenWidth / Math.max(12, fingerGapPx * 1.15))));
}

/**
 * Parmak aralığına göre kaç oktav sığar: bir beyaz tuş, komşu iki parmak
 * arasındaki mesafeden biraz geniş olmalı ki her parmak ayrı tuşa düşsün.
 */
export function octavesForFingerGap(screenWidth: number, fingerGapPx: number): number {
  const whiteW = fingerGapPx * 1.15;
  const whites = screenWidth / Math.max(12, whiteW);
  return Math.max(1, Math.min(4, Math.round((whites - 1) / 7)));
}

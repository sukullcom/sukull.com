/**
 * Soru içeriği doğrulayıcı (ders verisi kalite kapısı).
 *
 * `validate-challenge-answer.ts` kullanıcı cevabını doğrular; bu modül ise
 * **sorunun kendisinin** oynanabilir olup olmadığını denetler. Admin JSON
 * içe aktarımı ve `scripts/audit-challenges.ts` aynı kuralları kullanır, böylece
 * bozuk soru (şıksız, iki doğrulu, eksik çiftli…) veritabanına giremez.
 *
 * `error`  → soru oynanamaz / yanlış puanlanır; içe aktarım reddedilir.
 * `warning`→ oynanır ama kalite sorunu var (ör. doğru şık hep en uzun olan).
 */

import { parseDragDrop } from "./drag-drop";

export const CHALLENGE_TYPES = [
  "SELECT",
  "ASSIST",
  "DRAG_DROP",
  "FILL_BLANK",
  "MATCH_PAIRS",
  "SEQUENCE",
  "TIMER_CHALLENGE",
] as const;

export type ChallengeType = (typeof CHALLENGE_TYPES)[number];

export type ContentOption = {
  text?: string | null;
  correct?: boolean | null;
  imageSrc?: string | null;
  correctOrder?: number | null;
  pairId?: number | null;
  isBlank?: boolean | null;
  dragData?: string | null;
};

export type ContentChallenge = {
  type: string;
  question?: string | null;
  timeLimit?: number | null;
  options: ContentOption[];
};

export type ContentIssue = {
  level: "error" | "warning";
  code: string;
  message: string;
};

/** Tek-doğrulu seçmeli türler. */
const SINGLE_ANSWER_TYPES = new Set(["SELECT", "ASSIST", "TIMER_CHALLENGE", "FILL_BLANK"]);

/** Süreli sorularda okuma için saniye başına ~12 karakter + düşünme payı. */
export function recommendedTimeLimit(challenge: ContentChallenge): number {
  const chars =
    (challenge.question ?? "").length +
    challenge.options.reduce((sum, o) => sum + (o.text ?? "").length, 0);
  const seconds = 8 + Math.ceil(chars / 12);
  return Math.min(45, Math.max(15, seconds));
}

export function normalizeOptionText(text: string | null | undefined): string {
  return (text ?? "")
    .replace(/\$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("tr-TR");
}

/**
 * Birebir aynı şık var mı? Büyük/küçük harf ve noktalama **ayırt edilir**:
 * yazım sorularında şıklar yalnızca bunlarla farklılaşır ("Ankara'da" / "ankara'da").
 */
function duplicateKey(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

function hasDuplicateTexts(options: ContentOption[]): boolean {
  const seen = new Set<string>();
  for (const o of options) {
    const key = duplicateKey(o.text);
    if (!key && o.imageSrc) continue;
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

export type BlankMarker = { index: number; length: number };

/**
 * `$…$` matematik bölgelerinin **dışında** kalan `{1}` / `___` boşluk
 * işaretlerini bulur. `\frac{1}{2}` gibi LaTeX grupları boşluk sanılmaz.
 * FILL_BLANK bileşeni ve içerik doğrulayıcı aynı kuralı kullanır.
 */
export function findBlankMarkers(question: string): BlankMarker[] {
  const markers: BlankMarker[] = [];
  let inMath = false;
  for (let i = 0; i < question.length; i++) {
    const ch = question[i];
    if (ch === "\\" && question[i + 1] === "$") {
      i++;
      continue;
    }
    if (ch === "$") {
      // `$$` blok matematiği de aynı bölge sayılır.
      if (question[i + 1] === "$") i++;
      inMath = !inMath;
      continue;
    }
    if (inMath) continue;
    if (question.startsWith("{1}", i)) {
      markers.push({ index: i, length: 3 });
      i += 2;
    } else if (question.startsWith("___", i)) {
      let len = 3;
      while (question[i + len] === "_") len++;
      markers.push({ index: i, length: len });
      i += len - 1;
    }
  }
  return markers;
}

export function countBlankMarkers(question: string): number {
  return findBlankMarkers(question).length;
}

export function validateChallengeContent(challenge: ContentChallenge): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const err = (code: string, message: string) => issues.push({ level: "error", code, message });
  const warn = (code: string, message: string) => issues.push({ level: "warning", code, message });

  const type = challenge.type;
  const question = (challenge.question ?? "").trim();
  const options = challenge.options ?? [];

  if (!(CHALLENGE_TYPES as readonly string[]).includes(type)) {
    err("unknown_type", `Bilinmeyen soru türü: ${type}`);
    return issues;
  }
  if (!question) err("empty_question", "Soru metni boş.");
  if (options.length === 0) {
    err("no_options", "Sorunun hiç şıkkı yok.");
    return issues;
  }
  if (options.some((o) => !(o.text ?? "").trim() && !o.imageSrc)) {
    err("empty_option", "Boş şık metni var.");
  }

  if (SINGLE_ANSWER_TYPES.has(type)) {
    const correct = options.filter((o) => o.correct === true);
    if (options.length < 2) err("too_few_options", "En az 2 şık gerekli.");
    if (options.length > 6) warn("too_many_options", "6'dan fazla şık var.");
    if (correct.length !== 1) {
      err("correct_count", `Tam olarak 1 doğru şık olmalı (bulunan: ${correct.length}).`);
    }
    if (hasDuplicateTexts(options)) err("duplicate_option", "Aynı metne sahip iki şık var.");

    if (correct.length === 1 && options.length >= 3) {
      const len = (o: ContentOption) => normalizeOptionText(o.text).length;
      const correctLen = len(correct[0]);
      const others = options.filter((o) => o !== correct[0]).map(len);
      const longestOther = Math.max(...others);
      if (correctLen > longestOther * 1.5 && correctLen - longestOther >= 15) {
        warn(
          "correct_is_longest",
          "Doğru şık diğerlerinden belirgin biçimde uzun; cevap uzunluktan tahmin edilebilir.",
        );
      }
    }
  }

  if (type === "TIMER_CHALLENGE") {
    if (!challenge.timeLimit || challenge.timeLimit <= 0) {
      err("missing_time_limit", "Süreli soruda süre (timeLimit) yok.");
    } else if (challenge.timeLimit < recommendedTimeLimit(challenge) - 5) {
      warn(
        "time_limit_too_short",
        `Süre (${challenge.timeLimit} sn) metin uzunluğu için kısa; önerilen ≈${recommendedTimeLimit(challenge)} sn.`,
      );
    }
  }

  if (type === "FILL_BLANK") {
    const markers = countBlankMarkers(question);
    if (markers !== 1) {
      err("blank_marker_count", `Soruda tam olarak 1 boşluk işareti ({1} veya ___) olmalı (bulunan: ${markers}).`);
    }
    const correct = options.find((o) => o.correct === true);
    if (correct && correct.isBlank === false) {
      warn("blank_flag", "Doğru şık isBlank olarak işaretli değil.");
    }
  }

  if (type === "MATCH_PAIRS") {
    const byPair = new Map<number, number>();
    for (const o of options) {
      if (o.pairId === null || o.pairId === undefined) {
        err("missing_pair_id", "Eşleştirme şıkkında pairId yok.");
        continue;
      }
      byPair.set(o.pairId, (byPair.get(o.pairId) ?? 0) + 1);
    }
    for (const [pairId, count] of Array.from(byPair.entries())) {
      if (count !== 2) err("pair_size", `pairId ${pairId} için ${count} şık var (2 olmalı).`);
    }
    if (byPair.size < 2) err("too_few_pairs", "En az 2 çift gerekli.");
    if (byPair.size > 6) warn("too_many_pairs", "6'dan fazla çift mobilde sığmaz.");
    // Sol = her çiftin ilk şıkkı, sağ = ikincisi (bileşen böyle dizer). Aynı
    // sütunda tekrar eden metin sorun değil (bileşen eşdeğer sayar); bir
    // metnin hem solda hem sağda olması ise kartları ayırt edilemez yapar.
    const sides = new Map<number, ContentOption[]>();
    options.forEach((o) => {
      if (o.pairId === null || o.pairId === undefined) return;
      sides.set(o.pairId, [...(sides.get(o.pairId) ?? []), o]);
    });
    const leftTexts = new Set<string>();
    const rightTexts = new Set<string>();
    for (const pair of Array.from(sides.values())) {
      if (pair[0]) leftTexts.add(duplicateKey(pair[0].text));
      if (pair[1]) rightTexts.add(duplicateKey(pair[1].text));
    }
    if (Array.from(leftTexts).some((t) => t && rightTexts.has(t))) {
      err("duplicate_option", "Aynı metin hem sol hem sağ sütunda; kartlar ayırt edilemez.");
    } else if (hasDuplicateTexts(options)) {
      warn("repeated_side_text", "Bir sütunda tekrar eden metin var; Sınıflandır (DRAG_DROP) türü daha uygun olabilir.");
    }
  }

  if (type === "SEQUENCE") {
    const orders = options.map((o) => o.correctOrder);
    if (orders.some((v) => v === null || v === undefined)) {
      err("missing_order", "Sıralama şıkkında correctOrder yok.");
    } else {
      const sorted = (orders as number[]).slice().sort((a, b) => a - b);
      const contiguous = sorted.every((v, i) => v === i + 1);
      if (!contiguous) err("order_not_contiguous", `correctOrder 1..${options.length} olmalı (bulunan: ${sorted.join(",")}).`);
    }
    if (options.length < 3) err("too_few_items", "Sıralamada en az 3 öğe olmalı.");
    if (options.length > 6) warn("too_many_items", "6'dan fazla öğe mobilde zor sıralanır.");
    if (hasDuplicateTexts(options)) err("duplicate_option", "Aynı metne sahip iki öğe var.");
  }

  if (type === "DRAG_DROP") {
    const parsed = parseDragDrop(options);
    if (parsed.invalidJson > 0) err("drag_data", "Her şıkta geçerli dragData JSON olmalı.");
    if (parsed.zones.length < 2) err("too_few_zones", "En az 2 kategori gerekli.");
    if (parsed.zones.length > 4) warn("too_many_zones", "4'ten fazla kategori mobilde sığmaz.");
    if (parsed.items.length < 3) err("too_few_items", "En az 3 öğe gerekli.");
    if (parsed.items.length > 8) warn("too_many_items", "8'den fazla öğe uzun sürer.");
    if (parsed.items.some((i) => i.zoneId === null)) {
      err("item_zone", "Her öğe mevcut bir kategoriye bağlı olmalı.");
    }
    const usedZones = new Set(parsed.items.map((i) => i.zoneId));
    if (parsed.zones.some((z) => !usedZones.has(z.zoneId))) {
      warn("empty_zone", "Hiç öğesi olmayan kategori var.");
    }
    if (hasDuplicateTexts(options)) err("duplicate_option", "Aynı metne sahip iki öğe/kategori var.");
  }

  return issues;
}

export function hasBlockingIssue(issues: ContentIssue[]): boolean {
  return issues.some((i) => i.level === "error");
}

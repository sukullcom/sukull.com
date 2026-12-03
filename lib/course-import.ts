/**
 * Admin JSON içe aktarımı için normalizasyon + doğrulama.
 *
 * Geçmişte bazı JSON dosyalarında şıklar `options` yerine `challengeOptions`
 * anahtarıyla yazıldı; içe aktarıcı yalnızca `options` okuduğu için 420 soru
 * şıksız (oynanamaz) kaydedildi. Bu modül iki anahtarı da kabul eder ve
 * `validateChallengeContent` ile hatalı soruyu yazmadan önce durdurur.
 */
import { CHALLENGE_TYPES, validateChallengeContent, type ContentIssue } from "./challenge-content-validator";

export type ImportOption = {
  text?: string;
  correct?: boolean;
  imageSrc?: string;
  audioSrc?: string;
  correctOrder?: number;
  sequenceOrder?: number;
  pairId?: number;
  isBlank?: boolean;
  dragData?: string | Record<string, unknown>;
};

export type ImportChallenge = {
  question: string;
  type: string;
  difficulty?: string;
  tags?: string | string[];
  explanation?: string;
  timeLimit?: number;
  metadata?: string | Record<string, unknown>;
  questionImageSrc?: string;
  order?: number;
  options?: ImportOption[];
  /** Eski dosyalardaki takma ad. */
  challengeOptions?: ImportOption[];
};

export type ImportLesson = { title: string; order?: number; challenges: ImportChallenge[] };
export type ImportUnit = { title: string; description: string; order?: number; lessons: ImportLesson[] };

export type ChallengeType = (typeof CHALLENGE_TYPES)[number];

export type NormalizedOption = {
  text: string;
  correct: boolean;
  imageSrc?: string;
  audioSrc?: string;
  correctOrder?: number;
  pairId?: number;
  isBlank?: boolean;
  dragData?: string;
};

export type NormalizedChallenge = {
  question: string;
  type: ChallengeType;
  difficulty?: "EASY" | "MEDIUM" | "HARD";
  tags?: string;
  explanation?: string;
  timeLimit?: number;
  metadata?: string;
  questionImageSrc?: string;
  options: NormalizedOption[];
};

/** Postgres dizi literali (`{"a","b"}`) — mevcut kayıtlarla aynı biçim. */
function tagsToText(tags: ImportChallenge["tags"]): string | undefined {
  if (!tags) return undefined;
  if (typeof tags === "string") return tags;
  return `{${tags.map((t) => `"${String(t).replace(/(["\\])/g, "\\$1")}"`).join(",")}}`;
}

export function normalizeImportChallenge(raw: ImportChallenge): NormalizedChallenge {
  const opts = (raw.options && raw.options.length > 0 ? raw.options : raw.challengeOptions) ?? [];
  const difficulty = ["EASY", "MEDIUM", "HARD"].includes(String(raw.difficulty))
    ? (raw.difficulty as NormalizedChallenge["difficulty"])
    : undefined;
  return {
    question: raw.question,
    type: raw.type as ChallengeType,
    difficulty,
    tags: tagsToText(raw.tags),
    explanation: raw.explanation,
    timeLimit: raw.timeLimit,
    metadata:
      raw.metadata && typeof raw.metadata === "object" ? JSON.stringify(raw.metadata) : raw.metadata,
    questionImageSrc: raw.questionImageSrc,
    options: opts.map((o) => ({
      text: o.text ?? "",
      correct: o.correct === true,
      imageSrc: o.imageSrc,
      audioSrc: o.audioSrc,
      correctOrder: o.correctOrder ?? o.sequenceOrder,
      pairId: o.pairId,
      // FILL_BLANK: doğru şık boşluğa giden şıktır.
      isBlank: o.isBlank ?? (raw.type === "FILL_BLANK" ? o.correct === true : undefined),
      dragData: o.dragData && typeof o.dragData === "object" ? JSON.stringify(o.dragData) : o.dragData,
    })),
  };
}

export type ImportIssue = ContentIssue & { where: string };

/** Tüm içeriği yazmadan önce denetler; `error` seviyesinde sorun varsa içe aktarım yapılmamalı. */
export function validateImportUnits(units: ImportUnit[]): ImportIssue[] {
  const out: ImportIssue[] = [];
  units.forEach((u) => {
    (u.lessons ?? []).forEach((l) => {
      (l.challenges ?? []).forEach((c, idx) => {
        const n = normalizeImportChallenge(c);
        const where = `${u.title} › ${l.title} › #${idx + 1} (${c.type}) "${(c.question ?? "").slice(0, 60)}"`;
        for (const issue of validateChallengeContent(n)) out.push({ ...issue, where });
      });
    });
  });
  return out;
}

export function formatBlockingIssues(issues: ImportIssue[], max = 8): string | null {
  const errors = issues.filter((i) => i.level === "error");
  if (errors.length === 0) return null;
  const lines = errors.slice(0, max).map((e) => `• ${e.where}: ${e.message}`);
  const more = errors.length > max ? `\n…ve ${errors.length - max} hata daha.` : "";
  return `İçe aktarım durduruldu — ${errors.length} soruda hata var:\n${lines.join("\n")}${more}`;
}

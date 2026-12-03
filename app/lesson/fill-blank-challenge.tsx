"use client";

import { challengeOptions, challenges } from "@/db/schema";
import { cn } from "@/lib/utils";
import { useState, useEffect, useMemo } from "react";
import Image from "next/image";
import { MathRenderer } from "@/components/ui/math-renderer";
import { findBlankMarkers } from "@/lib/challenge-content-validator";

type Props = {
  options: (typeof challengeOptions.$inferSelect)[];
  onSelect: (id: number) => void;
  status: "correct" | "wrong" | "none";
  selectedOption?: number;
  disabled?: boolean;
  type: (typeof challenges.$inferSelect)["type"];
  question: string;
  questionImageSrc?: string | null | undefined;
};

type QuestionPart = {
  id: number;
  text: string;
  isBlank: boolean;
};

function countDollarSigns(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "$" && (i === 0 || text[i - 1] !== "\\")) {
      count++;
    }
  }
  return count;
}

function shuffleArray<T>(array: T[]): T[] {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Soruyu matematik bölgesi dışındaki tek boşluk işaretinden (`{1}` / `___`)
 * böler. `\frac{1}{2}` içindeki `{1}` boşluk sayılmaz (eski sürüm sayıp
 * formülü bölüyordu). Boşluk işareti yoksa soru tek parça gösterilir.
 */
function splitQuestionAtBlank(question: string): QuestionPart[] {
  const [marker] = findBlankMarkers(question);
  if (!marker) return question ? [{ id: 0, text: question, isBlank: false }] : [];
  const before = question.slice(0, marker.index);
  const after = question.slice(marker.index + marker.length);
  const parts: QuestionPart[] = [];
  if (before) parts.push({ id: 0, text: balanceDollars(before), isBlank: false });
  parts.push({ id: 1, text: "", isBlank: true });
  if (after) parts.push({ id: 2, text: balanceDollars(after), isBlank: false });
  return parts;
}

/** Tek sayıda `$` kalırsa sondaki fazla `$`ı atar (yarım formül render edilmesin). */
function balanceDollars(text: string): string {
  if (countDollarSigns(text) % 2 === 0) return text;
  const trailing = text.match(/\$\s*$/);
  if (trailing) return text.slice(0, -trailing[0].length);
  const leading = text.match(/^\s*\$/);
  if (leading) return text.slice(leading[0].length);
  return text + "$";
}

export const FillBlankChallenge = ({
  options,
  onSelect,
  status,
  selectedOption,
  disabled,
  question,
  questionImageSrc,
}: Props) => {
  const [questionParts, setQuestionParts] = useState<QuestionPart[]>([]);

  const shuffledOptions = useMemo(
    () => shuffleArray(options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options.map((o) => o.id).join(",")]
  );

  useEffect(() => {
    setQuestionParts(splitQuestionAtBlank(question));
  }, [question]);

  const handleChipClick = (optionId: number) => {
    if (disabled || status !== "none") return;
    onSelect(optionId);
  };

  const getSelectedText = (): string => {
    if (selectedOption === undefined || selectedOption === null) return "";
    const opt = options.find((o) => o.id === selectedOption);
    if (!opt) return "";
    return opt.text.trim();
  };

  const renderPart = (part: QuestionPart) => {
    if (!part.isBlank) {
      return (
        <span key={part.id} className="text-foreground">
          <MathRenderer>{part.text}</MathRenderer>
        </span>
      );
    }

    const selectedText = getSelectedText();
    const hasSelection =
      selectedOption !== undefined && selectedOption !== null;

    return (
      <span
        key={part.id}
        className={cn(
          "inline-flex items-center justify-center mx-1 px-3 py-1.5 min-w-[72px] min-h-[40px] border-2 rounded-lg transition-all duration-200",
          !hasSelection && "border-dashed border-border bg-muted/60 text-muted-foreground",
          hasSelection && status === "none" && "border-solid border-suk-payment bg-suk-payment-soft text-suk-payment-soft-fg font-semibold",
          status === "correct" && "border-solid border-suk-brand bg-suk-brand-soft text-suk-brand-border font-semibold",
          status === "wrong" && "border-solid border-suk-danger bg-suk-danger-soft text-suk-danger font-semibold"
        )}
      >
        {hasSelection ? (
          <MathRenderer>{selectedText}</MathRenderer>
        ) : (
          <span className="text-lg">?</span>
        )}
      </span>
    );
  };

  const renderQuestionImage = () => {
    if (!questionImageSrc) return null;
    return (
      <div className="mb-4 flex justify-center">
        <div className="relative max-w-sm w-full aspect-square">
          <Image
            src={questionImageSrc}
            alt="Challenge question image"
            fill
            sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
            className="object-contain rounded-lg"
          />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {renderQuestionImage()}

      <div className="text-base sm:text-lg leading-relaxed p-4 sm:p-6 bg-muted/50 rounded-lg border border-border">
        <div className="flex flex-wrap items-center gap-1">
          {questionParts.map(renderPart)}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:justify-center sm:gap-3">
        {shuffledOptions.map((option) => {
          const isSelected = selectedOption === option.id;
          const isCorrectAnswer = option.correct;

          return (
            <button
              key={option.id}
              onClick={() => handleChipClick(option.id)}
              disabled={disabled || status !== "none"}
              className={cn(
                "min-h-[52px] px-4 py-3 rounded-xl border-2 border-b-4 text-base font-medium break-words transition-all duration-200",
                "active:scale-95",
                status === "none" && !isSelected && "border-border bg-card text-foreground hover:border-suk-payment-ring hover:bg-suk-payment-soft cursor-pointer",
                status === "none" && isSelected && "border-suk-payment bg-suk-payment-soft text-suk-payment-soft-fg shadow-sm cursor-pointer",
                status === "correct" && isSelected && "border-suk-brand bg-suk-brand-soft text-suk-brand-border",
                status === "correct" && !isSelected && "border-border bg-muted/60 text-muted-foreground",
                status === "wrong" && isSelected && "border-suk-danger bg-suk-danger-soft text-suk-danger",
                status === "wrong" && !isSelected && isCorrectAnswer && "border-suk-brand bg-suk-brand-soft text-suk-brand-border ring-2 ring-suk-brand/30",
                status === "wrong" && !isSelected && !isCorrectAnswer && "border-border bg-muted/60 text-muted-foreground",
                (disabled || status !== "none") && "cursor-default"
              )}
            >
              <MathRenderer>{option.text}</MathRenderer>
            </button>
          );
        })}
      </div>

      {status === "none" && !selectedOption && (
        <p className="text-sm text-muted-foreground text-center">
          Boşluğu doldurmak için bir seçenek seçin
        </p>
      )}
    </div>
  );
};

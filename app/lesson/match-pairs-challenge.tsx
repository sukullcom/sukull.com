"use client";

import { challengeOptions, challenges } from "@/db/schema";
import { cn } from "@/lib/utils";
import { useState, useEffect, useRef, useImperativeHandle, forwardRef, useMemo } from "react";
import Image from "next/image";
import { MathRenderer } from "@/components/ui/math-renderer";
import { READY_TO_CHECK } from "./answer-signals";

type Props = {
  options: (typeof challengeOptions.$inferSelect)[];
  onSelect: (id: number) => void;
  onPairMistake?: () => void;
  status: "correct" | "wrong" | "none";
  selectedOption?: number;
  disabled?: boolean;
  type: (typeof challenges.$inferSelect)["type"];
  questionImageSrc?: string | null | undefined;
};

export type MatchPairsChallengeHandle = {
  /**
   * Kullanıcının doğru eşleştirdiği (matched) çiftleri döndürür. UI mantığı
   * yanlış eşleşmelerde anında can düşürdüğü için bu yalnızca **gerçekten
   * eşleşen** option id çiftleridir. Server tarafı `pair_id` ile doğrular.
   */
  getMatchedPairs: () => Array<[number, number]>;
};

type PairCard = {
  id: number;
  pairId: number;
  text: string;
  imageSrc?: string | null;
  side: "left" | "right";
};

const MISMATCH_MS = 800;

function normalizeText(t: string): string {
  return t.replace(/\s+/g, " ").trim();
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * İki sütunlu eşleştirme: her çiftin ilk şıkkı (id sırasıyla) solda — kavram,
 * ikincisi sağda — karşılığı. Sütunlar ayrı karıştırılır; soldan ve sağdan
 * birer kart seçilir. Yanlış eşleştirme candan düşer.
 */
export const MatchPairsChallenge = forwardRef<MatchPairsChallengeHandle | null, Props>(
  function MatchPairsChallenge(
    { options, onSelect, onPairMistake, status, selectedOption, disabled, questionImageSrc },
    ref,
  ) {
    const { left, right, pairCount } = useMemo(() => {
      const byPair = new Map<number, (typeof options)[number][]>();
      for (const o of options) {
        if (o.pairId === null || o.pairId === undefined) continue;
        byPair.set(o.pairId, [...(byPair.get(o.pairId) ?? []), o]);
      }
      const l: PairCard[] = [];
      const r: PairCard[] = [];
      for (const [pairId, opts] of Array.from(byPair.entries())) {
        const sorted = opts.slice().sort((a, b) => a.id - b.id);
        sorted.forEach((o, idx) => {
          const card: PairCard = {
            id: o.id,
            pairId,
            text: o.text,
            imageSrc: o.imageSrc,
            side: idx === 0 ? "left" : "right",
          };
          (idx === 0 ? l : r).push(card);
        });
      }
      return { left: shuffle(l), right: shuffle(r), pairCount: byPair.size };
    }, [options]);

    const [pickedLeft, setPickedLeft] = useState<number | null>(null);
    const [pickedRight, setPickedRight] = useState<number | null>(null);
    const [matchedIds, setMatchedIds] = useState<Set<number>>(new Set());
    const [matchedTuples, setMatchedTuples] = useState<Array<[number, number]>>([]);
    const [mismatch, setMismatch] = useState<[number, number] | null>(null);
    const mismatchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

    useImperativeHandle(ref, () => ({ getMatchedPairs: () => matchedTuples }), [matchedTuples]);

    useEffect(
      () => () => {
        if (mismatchTimeout.current) clearTimeout(mismatchTimeout.current);
      },
      [],
    );

    useEffect(() => {
      if (status === "none" && selectedOption === undefined) {
        setPickedLeft(null);
        setPickedRight(null);
        setMatchedIds(new Set());
        setMatchedTuples([]);
        setMismatch(null);
      }
    }, [status, selectedOption]);

    useEffect(() => {
      if (pairCount > 0 && matchedTuples.length === pairCount) onSelect(READY_TO_CHECK);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [matchedTuples.length, pairCount]);

    /**
     * Aynı metinli kartlar birbirinin yerine geçer (ör. sağda iki "Doğru").
     * Kullanıcı doğru metne dokunduysa, kartın asıl eşini eşleşmiş sayarız.
     */
    const resolvePartner = (picked: PairCard, other: PairCard, column: PairCard[]) => {
      if (picked.pairId === other.pairId) return picked;
      const key = normalizeText(picked.text);
      return (
        column.find(
          (c) => c.pairId === other.pairId && !matchedIds.has(c.id) && normalizeText(c.text) === key,
        ) ?? null
      );
    };

    const tryMatch = (leftId: number, rightId: number) => {
      const pickedL = left.find((c) => c.id === leftId);
      const pickedR = right.find((c) => c.id === rightId);
      if (!pickedL || !pickedR) return;
      const r = resolvePartner(pickedR, pickedL, right);
      const l = r ? pickedL : resolvePartner(pickedL, pickedR, left);
      if (r || l) {
        const finalL = r ? pickedL : (l as PairCard);
        const finalR = r ?? pickedR;
        setMatchedIds((prev) => new Set(prev).add(finalL.id).add(finalR.id));
        setMatchedTuples((prev) => [...prev, [finalL.id, finalR.id]]);
        setPickedLeft(null);
        setPickedRight(null);
      } else {
        setMismatch([leftId, rightId]);
        onPairMistake?.();
        if (mismatchTimeout.current) clearTimeout(mismatchTimeout.current);
        mismatchTimeout.current = setTimeout(() => {
          setMismatch(null);
          setPickedLeft(null);
          setPickedRight(null);
        }, MISMATCH_MS);
      }
    };

    const handleClick = (card: PairCard) => {
      if (disabled || mismatch || matchedIds.has(card.id)) return;
      if (card.side === "left") {
        const next = pickedLeft === card.id ? null : card.id;
        setPickedLeft(next);
        if (next !== null && pickedRight !== null) tryMatch(next, pickedRight);
      } else {
        const next = pickedRight === card.id ? null : card.id;
        setPickedRight(next);
        if (next !== null && pickedLeft !== null) tryMatch(pickedLeft, next);
      }
    };

    const renderCard = (card: PairCard) => {
      const isMatched = matchedIds.has(card.id);
      const isPicked = pickedLeft === card.id || pickedRight === card.id;
      const isMismatching = mismatch?.includes(card.id) ?? false;
      return (
        <button
          key={card.id}
          type="button"
          onClick={() => handleClick(card)}
          disabled={disabled || isMatched}
          className={cn(
            "flex min-h-[64px] w-full items-center justify-center rounded-2xl border-2 border-b-[5px] px-3 py-2 text-center text-sm font-medium transition-colors select-none sm:text-base",
            "active:translate-y-[2px] active:border-b-[3px]",
            !isPicked && !isMatched && !isMismatching && "border-suk-border border-b-suk-border-strong bg-card text-foreground",
            isPicked && !isMismatching && "border-suk-payment-ring border-b-suk-payment-border bg-suk-payment-soft text-suk-payment",
            isMismatching && "border-suk-danger-line border-b-suk-danger-border bg-suk-danger-soft text-suk-danger",
            isMatched && "border-suk-brand/50 border-b-suk-brand-border bg-suk-brand-soft text-suk-brand opacity-70",
          )}
        >
          {card.imageSrc ? (
            <span className="relative mr-2 inline-block h-12 w-12 shrink-0">
              <Image src={card.imageSrc} alt="" fill sizes="48px" className="object-contain" />
            </span>
          ) : null}
          <span className="break-words">
            <MathRenderer>{card.text}</MathRenderer>
          </span>
        </button>
      );
    };

    return (
      <div className="space-y-5">
        {questionImageSrc ? (
          <div className="mb-2 flex justify-center">
            <div className="relative aspect-square w-full max-w-sm">
              <Image src={questionImageSrc} alt="" fill sizes="(max-width: 768px) 100vw, 33vw" className="rounded-lg object-contain" />
            </div>
          </div>
        ) : null}
        <p className="text-center text-sm text-muted-foreground">
          Soldan bir kart, sağdan karşılığını seç. Yanlış eşleştirme candan düşer.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-3">{left.map(renderCard)}</div>
          <div className="flex flex-col gap-3">{right.map(renderCard)}</div>
        </div>

        <div className="text-center text-sm text-muted-foreground">
          Eşleşen: {matchedTuples.length} / {pairCount} çift
        </div>
      </div>
    );
  },
);

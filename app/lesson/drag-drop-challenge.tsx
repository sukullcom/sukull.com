"use client";

import { challengeOptions } from "@/db/schema";
import { cn } from "@/lib/utils";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from "react";
import Image from "next/image";
import { MathRenderer } from "@/components/ui/math-renderer";
import { parseDragDrop } from "@/lib/drag-drop";
import { READY_TO_CHECK } from "./answer-signals";

type Props = {
  options: (typeof challengeOptions.$inferSelect)[];
  onSelect: (id: number) => void;
  status: "correct" | "wrong" | "none";
  selectedOption?: number;
  disabled?: boolean;
  questionImageSrc?: string | null | undefined;
};

export type DragDropChallengeHandle = {
  /** Sunucu doğrulaması için öğe → kategori yerleştirmeleri. */
  getPlacements: () => Array<{ zoneId: string; itemOptionId: number }>;
};

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * "Sınıflandır": öğeye dokun, sonra kategorisine dokun. Yerleşmiş öğeye
 * dokunmak onu geri alır. Tümü yerleşince alttan "Kontrol et" açılır;
 * doğruluğa sunucu karar verir (`lib/drag-drop.ts`).
 */
export const DragDropChallenge = forwardRef<DragDropChallengeHandle | null, Props>(
  function DragDropChallenge(
    { options, onSelect, status, selectedOption, disabled, questionImageSrc },
    ref,
  ) {
    const parsed = useMemo(() => parseDragDrop(options), [options]);
    const items = useMemo(
      () => shuffle(parsed.items.filter((i) => typeof i.optionId === "number")),
      [parsed],
    );
    const [placement, setPlacement] = useState<Record<number, string>>({});
    const [activeItem, setActiveItem] = useState<number | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        getPlacements: () =>
          Object.entries(placement).map(([itemOptionId, zoneId]) => ({
            itemOptionId: Number(itemOptionId),
            zoneId,
          })),
      }),
      [placement],
    );

    // Yanlış cevaptan sonra "Tekrar dene" → baştan yerleştir.
    useEffect(() => {
      if (status === "none" && selectedOption === undefined) {
        setPlacement({});
        setActiveItem(null);
      }
    }, [status, selectedOption]);

    const placedCount = Object.keys(placement).length;
    useEffect(() => {
      if (status !== "none") return;
      if (items.length > 0 && placedCount === items.length) onSelect(READY_TO_CHECK);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [placedCount, items.length, status]);

    const locked = disabled || status !== "none";

    const placeInto = (zoneId: string) => {
      if (locked || activeItem === null) return;
      setPlacement((prev) => ({ ...prev, [activeItem]: zoneId }));
      setActiveItem(null);
    };

    const unplace = (itemId: number) => {
      if (locked) return;
      setPlacement((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
    };

    const itemState = (itemId: number) => {
      if (status === "none") return "none";
      const expected = items.find((i) => i.optionId === itemId)?.zoneId;
      return expected === placement[itemId] ? "correct" : "wrong";
    };

    const pool = items.filter((i) => placement[i.optionId as number] === undefined);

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
          Bir öğeye dokun, sonra ait olduğu kutuya dokun. Yanlış koyduğunu geri almak için üzerine dokun.
        </p>

        <div className="flex min-h-[56px] flex-wrap justify-center gap-2 rounded-2xl border-2 border-dashed border-border p-3">
          {pool.length === 0 ? (
            <span className="self-center text-sm text-muted-foreground">Hepsi yerleşti — alttan kontrol et.</span>
          ) : (
            pool.map((item) => {
              const id = item.optionId as number;
              const active = activeItem === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={locked}
                  onClick={() => setActiveItem(active ? null : id)}
                  aria-pressed={active}
                  className={cn(
                    "rounded-xl border-2 border-b-4 px-4 py-2 text-base font-medium transition-colors",
                    active
                      ? "border-suk-payment-ring border-b-suk-payment-border bg-suk-payment-soft text-suk-payment"
                      : "border-suk-border border-b-suk-border-strong bg-card text-foreground",
                  )}
                >
                  <MathRenderer>{item.text}</MathRenderer>
                </button>
              );
            })
          )}
        </div>

        <div className={cn("grid gap-3", parsed.zones.length === 2 ? "grid-cols-2" : "grid-cols-1 sm:grid-cols-3")}>
          {parsed.zones.map((zone) => {
            const inZone = items.filter((i) => placement[i.optionId as number] === zone.zoneId);
            return (
              <div
                key={zone.zoneId}
                role="button"
                tabIndex={locked ? -1 : 0}
                onClick={() => placeInto(zone.zoneId)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") placeInto(zone.zoneId);
                }}
                className={cn(
                  "flex min-h-[120px] flex-col gap-2 rounded-2xl border-2 p-3 transition-colors",
                  activeItem !== null && !locked
                    ? "cursor-pointer border-suk-payment-ring bg-suk-payment-soft/40"
                    : "border-border bg-muted/40",
                )}
              >
                <div className="text-center text-sm font-bold text-foreground">
                  <MathRenderer>{zone.label}</MathRenderer>
                </div>
                <div className="flex flex-wrap gap-2">
                  {inZone.map((item) => {
                    const id = item.optionId as number;
                    const st = itemState(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          unplace(id);
                        }}
                        className={cn(
                          "rounded-lg border-2 px-3 py-1.5 text-sm font-medium",
                          st === "none" && "border-border bg-card text-foreground",
                          st === "correct" && "border-suk-brand bg-suk-brand-soft text-suk-brand-border",
                          st === "wrong" && "border-suk-danger bg-suk-danger-soft text-suk-danger",
                        )}
                      >
                        <MathRenderer>{item.text}</MathRenderer>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  },
);

"use client";

import { challengeOptions, challenges } from "@/db/schema";
import { cn } from "@/lib/utils";
import { useState, useEffect, useImperativeHandle, forwardRef } from "react";
import { DragDropContext, Droppable, Draggable, DropResult } from "@hello-pangea/dnd";
import Image from "next/image";
import { MathRenderer } from "@/components/ui/math-renderer";
import { READY_TO_CHECK } from "./answer-signals";

type Props = {
  options: (typeof challengeOptions.$inferSelect)[];
  onSelect: (id: number) => void;
  status: "correct" | "wrong" | "none";
  selectedOption?: number;
  disabled?: boolean;
  type: (typeof challenges.$inferSelect)["type"];
  questionImageSrc?: string | null | undefined;
};

export type SequenceChallengeHandle = {
  isOrderCorrect: () => boolean;
  /**
   * Kullanıcının şu anki sıralamasındaki option id'lerini döndürür.
   * Server-side validation için `upsertChallengeProgress`'e gönderilir.
   */
  getOrderedOptionIds: () => number[];
};

type SequenceItem = {
  id: number;
  text: string;
  imageSrc?: string | null;
  audioSrc?: string | null;
  correctOrder: number;
  currentPosition: number;
};

/**
 * Fisher–Yates; sonuç zaten doğru sıradaysa yeniden karıştırır. Eski
 * `sort(() => Math.random() - 0.5)` 3 öğede ~%17 ihtimalle soruyu çözülmüş
 * hâlde gösteriyordu.
 */
function shuffleNotSolved<T extends { correctOrder: number }>(items: T[]): T[] {
  if (items.length < 2) return [...items];
  for (let attempt = 0; attempt < 10; attempt++) {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    if (!a.every((item, idx) => idx === 0 || a[idx - 1].correctOrder <= item.correctOrder)) return a;
  }
  return [...items].reverse();
}

export const SequenceChallenge = forwardRef<SequenceChallengeHandle | null, Props>(
  function SequenceChallenge(
    { options, onSelect, status, selectedOption, disabled, questionImageSrc },
    ref,
  ) {
    const [items, setItems] = useState<SequenceItem[]>([]);
    const [orderedItems, setOrderedItems] = useState<SequenceItem[]>([]);

    useImperativeHandle(
      ref,
      () => ({
        isOrderCorrect: () =>
          orderedItems.length > 0 &&
          orderedItems.every((item, index) => item.correctOrder === index + 1),
        getOrderedOptionIds: () => orderedItems.map((item) => item.id),
      }),
      [orderedItems],
    );

    useEffect(() => {
      const sequenceItems: SequenceItem[] = [];

      options.forEach((option, index) => {
        if (option.correctOrder !== null && option.correctOrder !== undefined) {
          sequenceItems.push({
            id: option.id,
            text: option.text,
            imageSrc: option.imageSrc,
            audioSrc: option.audioSrc,
            correctOrder: option.correctOrder,
            currentPosition: index,
          });
        }
      });

      sequenceItems.sort((a, b) => a.correctOrder - b.correctOrder);
      const shuffled = shuffleNotSolved(sequenceItems);
      const shuffledWithPositions = shuffled.map((item, index) => ({
        ...item,
        currentPosition: index,
      }));

      setItems(sequenceItems);
      setOrderedItems(shuffledWithPositions);
    }, [options]);

    useEffect(() => {
      if (status === "none" && selectedOption === undefined) {
        const shuffled = shuffleNotSolved(items);
        const shuffledWithPositions = shuffled.map((item, index) => ({
          ...item,
          currentPosition: index,
        }));
        setOrderedItems(shuffledWithPositions);
      }
    }, [status, selectedOption, items]);

  /**
   * Kullanıcı "Kontrol et"e basabilsin diye — sıra hatalı olsa bile
   * her düzenlemede hazır sinyali gönderiyoruz; doğruluk quiz onContinue'da.
   */
    useEffect(() => {
      if (status !== "none" || orderedItems.length === 0) return;
      onSelect(READY_TO_CHECK);
      // `onSelect` is stable for user intent; avoid re-running on parent rebinds
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [status, orderedItems]);

    const handleDragEnd = (result: DropResult) => {
      if (!result.destination || disabled) return;

      const newItems = Array.from(orderedItems);
      const [reorderedItem] = newItems.splice(result.source.index, 1);
      newItems.splice(result.destination.index, 0, reorderedItem);

      const updatedItems = newItems.map((item, index) => ({
        ...item,
        currentPosition: index,
      }));

      setOrderedItems(updatedItems);
    };

    const getItemStatus = (item: SequenceItem, index: number) => {
      if (status === "none") return "none";
      const isCorrectPosition = item.correctOrder === index + 1;
      return isCorrectPosition ? "correct" : "wrong";
    };

    const handleMoveUp = (index: number) => {
      if (index === 0 || disabled) return;
      const newItems = [...orderedItems];
      [newItems[index - 1], newItems[index]] = [newItems[index], newItems[index - 1]];
      const updatedItems = newItems.map((item, idx) => ({
        ...item,
        currentPosition: idx,
      }));
      setOrderedItems(updatedItems);
    };

    const handleMoveDown = (index: number) => {
      if (index === orderedItems.length - 1 || disabled) return;
      const newItems = [...orderedItems];
      [newItems[index], newItems[index + 1]] = [newItems[index + 1], newItems[index]];
      const updatedItems = newItems.map((item, idx) => ({
        ...item,
        currentPosition: idx,
      }));
      setOrderedItems(updatedItems);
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
      <DragDropContext onDragEnd={handleDragEnd}>
        <div className="space-y-6">
          {renderQuestionImage()}
          <div className="text-center">
            <h3 className="text-lg font-medium text-foreground mb-2">Öğeleri doğru sıraya koy</h3>
            <p className="text-sm text-muted-foreground">Okları kullan ya da tutup sürükle, sonra alttan Kontrol et</p>
          </div>

          <Droppable droppableId="sequence">
            {(provided) => (
              <div {...provided.droppableProps} ref={provided.innerRef} className="space-y-3 sm:space-y-4">
                {orderedItems.map((item, index) => {
                  const itemStatus = getItemStatus(item, index);
                  return (
                    <Draggable
                      key={item.id}
                      draggableId={item.id.toString()}
                      index={index}
                      isDragDisabled={disabled}
                    >
                      {(provided, snapshot) => (
                        <div
                          ref={provided.innerRef}
                          {...provided.draggableProps}
                          className={cn(
                            "flex items-center gap-2 sm:gap-3 p-2.5 sm:p-5 lg:p-6 rounded-2xl border-2 border-b-[5px] transition-all select-none",
                            "bg-card shadow-sm active:translate-y-[2px] active:border-b-[3px]",
                            snapshot.isDragging && "shadow-xl rotate-1 scale-[1.02]",
                            itemStatus === "correct" && "border-suk-brand border-b-suk-brand-border bg-suk-brand-soft",
                            itemStatus === "wrong" && "border-suk-danger-line border-b-suk-danger-border bg-suk-danger-soft",
                            itemStatus === "none" && "border-suk-border border-b-suk-border-strong",
                            disabled && "opacity-50",
                          )}
                        >
                          <div
                            {...provided.dragHandleProps}
                            className={cn(
                              "flex h-11 w-6 shrink-0 cursor-grab touch-none flex-col items-center justify-center space-y-1 active:cursor-grabbing",
                              disabled && "cursor-not-allowed",
                            )}
                          >
                            <div className="w-1 h-1 bg-muted-foreground/50 rounded-full" />
                            <div className="w-1 h-1 bg-muted-foreground/50 rounded-full" />
                            <div className="w-1 h-1 bg-muted-foreground/50 rounded-full" />
                          </div>

                          <div className="flex-shrink-0">
                            <div
                              className={cn(
                                "w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center",
                                "text-base font-bold",
                                itemStatus === "correct" && "bg-green-100 text-green-700",
                                itemStatus === "wrong" && "bg-rose-100 text-rose-700",
                                itemStatus === "none" && "bg-muted text-foreground",
                              )}
                            >
                              {index + 1}
                            </div>
                          </div>

                          <div className="flex min-w-0 flex-1 items-center">
                            {item.imageSrc && (
                              <div className="relative mr-3 h-16 w-16 flex-shrink-0 sm:h-28 sm:w-28">
                                <Image
                                  src={item.imageSrc}
                                  alt={item.text || "Sequence item"}
                                  fill
                                  sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
                                  className="object-contain"
                                />
                              </div>
                            )}
                            {item.text && (
                              <div className="break-words font-medium text-foreground text-[15px] sm:text-base">
                                <MathRenderer>{item.text}</MathRenderer>
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 flex-col gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleMoveUp(index)}
                              disabled={disabled || index === 0}
                              className={cn(
                                "h-10 w-10 rounded-xl border-2 text-base font-bold",
                                "hover:bg-muted active:bg-muted disabled:opacity-30",
                                "disabled:cursor-not-allowed",
                              )}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveDown(index)}
                              disabled={disabled || index === orderedItems.length - 1}
                              className={cn(
                                "h-10 w-10 rounded-xl border-2 text-base font-bold",
                                "hover:bg-muted active:bg-muted disabled:opacity-30",
                                "disabled:cursor-not-allowed",
                              )}
                            >
                              ↓
                            </button>
                          </div>
                        </div>
                      )}
                    </Draggable>
                  );
                })}
                {provided.placeholder}
              </div>
            )}
          </Droppable>
        </div>
      </DragDropContext>
    );
  },
);

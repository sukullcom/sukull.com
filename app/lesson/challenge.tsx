import { challengeOptions, challenges } from "@/db/schema";
import { cn } from "@/lib/utils";
import { Card } from "./card";
import { type DragDropChallengeHandle, DragDropChallenge } from "./drag-drop-challenge";
import { FillBlankChallenge } from "./fill-blank-challenge";
import { type MatchPairsChallengeHandle, MatchPairsChallenge } from "./match-pairs-challenge";
import { type SequenceChallengeHandle, SequenceChallenge } from "./sequence-challenge";
import { TimerChallenge } from "./timer-challenge";
import { type Ref, useMemo } from "react";
import Image from "next/image";

type Props = {
  options: (typeof challengeOptions.$inferSelect)[];
  onSelect: (id: number) => void;
  status: "correct" | "wrong" | "none";
  selectedOption?: number;
  disabled?: boolean;
  type: (typeof challenges.$inferSelect)["type"];
  question?: string;
  questionImageSrc?: string | null | undefined; // Allow all possible values
  timeLimit?: number;
  onTimeUp?: () => void;
  onPairMistake?: () => void;
  sequenceListRef?: Ref<SequenceChallengeHandle | null>;
  matchPairsRef?: Ref<MatchPairsChallengeHandle | null>;
  dragDropRef?: Ref<DragDropChallengeHandle | null>;
};

/**
 * Seçmeli şıkları her soru açılışında karıştırır. İçerikte doğru şık çoğu
 * zaman ilk sıradaydı (ASSIST'te ~%91); sıra artık ipucu vermez. Bileşen her
 * soru için yeniden mount edildiğinden (quiz `key`), sıra soru boyunca sabit kalır.
 */
function useShuffledOptions<T extends { id: number }>(options: T[]): T[] {
  const ids = options.map((o) => o.id).join(",");
  return useMemo(() => {
    const a = [...options];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
}

export const Challenge = ({
  options,
  onSelect,
  status,
  selectedOption,
  disabled,
  type,
  question,
  questionImageSrc,
  timeLimit,
  onTimeUp,
  onPairMistake,
  sequenceListRef,
  matchPairsRef,
  dragDropRef,
}: Props) => {
  const shuffledOptions = useShuffledOptions(options);
  // Uzun şıklar iki sütunda sıkışıp okunmuyordu; tek sütuna geç.
  const hasLongOptions = options.some((o) => (o.text ?? "").length > 28);

  // Function to render question image if it exists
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

  // Function to render the appropriate challenge component
  const renderChallengeContent = () => {
    switch (type) {
      case "DRAG_DROP":
        return (
          <DragDropChallenge
            ref={dragDropRef}
            options={options}
            onSelect={onSelect}
            status={status}
            selectedOption={selectedOption}
            disabled={disabled}
            questionImageSrc={questionImageSrc}
          />
        );

      case "FILL_BLANK":
        return (
          <FillBlankChallenge
            options={options}
            onSelect={onSelect}
            status={status}
            selectedOption={selectedOption}
            disabled={disabled}
            type={type}
            question={question || ""}
            questionImageSrc={questionImageSrc} // Pass questionImageSrc
          />
        );

      case "MATCH_PAIRS":
        return (
          <MatchPairsChallenge
            ref={matchPairsRef}
            options={options}
            onSelect={onSelect}
            onPairMistake={onPairMistake}
            status={status}
            selectedOption={selectedOption}
            disabled={disabled}
            type={type}
            questionImageSrc={questionImageSrc} // Pass questionImageSrc
          />
        );

      case "SEQUENCE":
        return (
          <SequenceChallenge
            ref={sequenceListRef}
            options={options}
            onSelect={onSelect}
            status={status}
            selectedOption={selectedOption}
            disabled={disabled}
            type={type}
            questionImageSrc={questionImageSrc} // Pass questionImageSrc
          />
        );

      case "TIMER_CHALLENGE":
        // Timer challenge wraps another challenge type with time limit
        // The actual challenge type should be stored in metadata
        return (
          <TimerChallenge
            timeLimit={timeLimit || 60}
            onTimeUp={onTimeUp || (() => {})}
            disabled={disabled}
            status={status}
            questionImageSrc={questionImageSrc} // Pass questionImageSrc
          >
            {/* Default to SELECT if no specific type is provided */}
            <div
              className={cn(
                "grid gap-2",
                hasLongOptions
                  ? "grid-cols-1"
                  : "grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(0,1fr))]"
              )}
            >
              {shuffledOptions.map((option) => (
                <Card
                  key={option.id}
                  id={option.id}
                  text={option.text}
                  imageSrc={option.imageSrc}
                  selected={selectedOption === option.id}
                  onClick={() => onSelect(option.id)}
                  status={status}
                  audioSrc={option.audioSrc}
                  disabled={disabled}
                  type={type}
                />
              ))}
            </div>
          </TimerChallenge>
        );

      case "SELECT":
      case "ASSIST":
      default:
        // Original challenge types
        return (
          <div className="space-y-6">
            {renderQuestionImage()}
            <div
              className={cn(
                "grid gap-2",
                (type === "ASSIST" || hasLongOptions) && "grid-cols-1",
                type === "SELECT" &&
                  !hasLongOptions &&
                  "grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(0,1fr))]"
              )}
            >
              {shuffledOptions.map((option) => (
                <Card
                  key={option.id}
                  id={option.id}
                  text={option.text}
                  imageSrc={option.imageSrc}
                  selected={selectedOption === option.id}
                  onClick={() => onSelect(option.id)}
                  status={status}
                  audioSrc={option.audioSrc}
                  disabled={disabled}
                  type={type}
                />
              ))}
            </div>
          </div>
        );
    }
  };

  // If there's a time limit but it's not a TIMER_CHALLENGE type, wrap with timer
  if (timeLimit && type !== "TIMER_CHALLENGE") {
    // İç bileşen görseli zaten çiziyor; zamanlayıcı ikinci kez çizmesin.
    return (
      <TimerChallenge
        timeLimit={timeLimit}
        onTimeUp={onTimeUp || (() => {})}
        disabled={disabled}
        status={status}
      >
        {renderChallengeContent()}
      </TimerChallenge>
    );
  }

  return renderChallengeContent();
};

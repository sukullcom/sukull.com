import { FeedWrapper } from "@/components/feed-wrapper";
import PatternMemoryGame from "./pattern-memory-game";

const PatternMemoryPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <PatternMemoryGame />
      </FeedWrapper>
    </div>
  );
};

export default PatternMemoryPage;

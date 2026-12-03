import { FeedWrapper } from "@/components/feed-wrapper";
import WordMatchGame from "./word-match-game";

const WordMatchPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <WordMatchGame />
      </FeedWrapper>
    </div>
  );
};

export default WordMatchPage;

import { FeedWrapper } from "@/components/feed-wrapper";
import MemoryMatchGame from "./memory-match-game";

const MemoryMatchPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <MemoryMatchGame />
      </FeedWrapper>
    </div>
  );
};

export default MemoryMatchPage;

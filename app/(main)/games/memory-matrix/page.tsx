import { FeedWrapper } from "@/components/feed-wrapper";
import MemoryMatrixGame from "./memory-matrix-game";

const MemoryMatrixPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <MemoryMatrixGame />
      </FeedWrapper>
    </div>
  );
};

export default MemoryMatrixPage;

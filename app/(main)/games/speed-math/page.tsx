import { FeedWrapper } from "@/components/feed-wrapper";
import SpeedMathGame from "./speed-math-game";

const SpeedMathPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <SpeedMathGame />
      </FeedWrapper>
    </div>
  );
};

export default SpeedMathPage;

import { FeedWrapper } from "@/components/feed-wrapper";
import SnakeGame from "./snake-game";

const SnakeGamePage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <SnakeGame />
      </FeedWrapper>
    </div>
  );
};

export default SnakeGamePage;
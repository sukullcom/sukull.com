import { FeedWrapper } from "@/components/feed-wrapper";
import ColorStroopGame from "./color-stroop-game";

const ColorStroopPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <ColorStroopGame />
      </FeedWrapper>
    </div>
  );
};

export default ColorStroopPage;

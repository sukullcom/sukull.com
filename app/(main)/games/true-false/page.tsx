import { FeedWrapper } from "@/components/feed-wrapper";
import TrueFalseGame from "./true-false-game";

const TrueFalsePage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <TrueFalseGame />
      </FeedWrapper>
    </div>
  );
};

export default TrueFalsePage;

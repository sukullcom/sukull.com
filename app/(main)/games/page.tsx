import { FeedWrapper } from "@/components/feed-wrapper";
import CustomCard from "@/components/custom-card";
import Image from "next/image";
import { Zap, Brain, CircleCheck, Target, Grid3X3, Palette, Languages, Music2, Piano, Drum } from "lucide-react";

interface GameData {
  id: string;
  name: string;
  imageSrc?: string;
  icon?: React.ReactNode;
  /** Varsayılan `/games/<id>`; tam ekran deneyimler kendi adresinde durur. */
  href?: string;
}

const gamesData: GameData[] = [
  {
    id: "air-harp",
    name: "Air Harp",
    icon: <Music2 className="w-14 h-14 text-suk-play" />,
    href: "/air-harp",
  },
  {
    id: "air-piano",
    name: "Air Piano",
    icon: <Piano className="w-14 h-14 text-suk-play" />,
    href: "/air-piano",
  },
  {
    id: "air-drums",
    name: "Air Drums",
    icon: <Drum className="w-14 h-14 text-suk-play" />,
    href: "/air-drums",
  },
  {
    id: "snakable",
    name: "Snakable",
    imageSrc: "/snake.svg",
  },
  {
    id: "SubScribe",
    name: "SubScribe",
    imageSrc: "/subscribe.svg",
  },
  {
    id: "speed-math",
    name: "Hız Matematiği",
    icon: <Zap className="w-14 h-14 text-suk-warning" />,
  },
  {
    id: "memory-match",
    name: "Hafıza Kartları",
    icon: <Brain className="w-14 h-14 text-suk-play" />,
  },
  {
    id: "true-false",
    name: "Doğru mu Yanlış mı?",
    icon: <CircleCheck className="w-14 h-14 text-suk-brand" />,
  },
  {
    id: "pattern-memory",
    name: "Sıralama Ustası",
    icon: <Target className="w-14 h-14 text-suk-warning" />,
  },
  {
    id: "memory-matrix",
    name: "Hafıza Matrisi",
    icon: <Grid3X3 className="w-14 h-14 text-suk-payment" />,
  },
  {
    id: "color-stroop",
    name: "Renk Tuzağı",
    icon: <Palette className="w-14 h-14 text-suk-danger" />,
  },
  {
    id: "word-match",
    name: "Kelime Eşleştirme",
    icon: <Languages className="w-14 h-14 text-suk-play" />,
  },
];

const GamesPage = async () => {

  return (
    <div className="flex flex-row-reverse gap-[48px] px-3 sm:px-6">
      <FeedWrapper>
        <div className="w-full flex flex-col items-center">
          <Image src="/mascot_blue.svg" alt="Games" height={120} width={120} />
          <h1 className="text-center font-bold text-foreground text-2xl my-6">
            Oyunlar
          </h1>
          <p className="text-muted-foreground text-center text-lg mb-6">
            Oyunlar ile hem öğrenip hem de puan kazan
          </p>
          <div className="w-full px-2">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 auto-rows-fr">
              {gamesData.map((game) => (
                <CustomCard
                  key={game.id}
                  imageSrc={game.imageSrc}
                  icon={game.icon}
                  title={game.name}
                  href={game.href ?? `/games/${game.id}`}
                  buttonText="Oyna"
                  variant="muted"
                />
              ))}
            </div>
          </div>
        </div>
      </FeedWrapper>
    </div>
  );
};

export default GamesPage;

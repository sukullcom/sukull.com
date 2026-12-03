"use client";

import { refillHearts } from "@/actions/user-progress";
import { purchaseStreakFreeze } from "@/actions/user-progress";
import { Button } from "@/components/ui/button";
import { POINTS_TO_REFILL, SCORING_SYSTEM } from "@/constants";
import Image from "next/image";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { InfinityIcon, ShieldCheck } from "lucide-react";
import { InstallAppCard } from "@/components/install-app-card";

type Props = {
  hearts: number;
  points: number;
  hasInfiniteHearts: boolean;
  streakFreezeCount: number;
};

/** Mağaza yalnızca puanla çalışır; gerçek para ile satış yok. */
export const Items = ({
  hearts,
  points,
  hasInfiniteHearts,
  streakFreezeCount,
}: Props) => {
  const [pending, startTransition] = useTransition();
  const [localFreezeCount, setLocalFreezeCount] = useState(streakFreezeCount);
  const [localPoints, setLocalPoints] = useState(points);
  const [localHearts, setLocalHearts] = useState(hearts);

  const freezeCost = SCORING_SYSTEM.STREAK_FREEZE_COST;

  const onRefillHearts = () => {
    if (pending || localHearts === 5 || localPoints < POINTS_TO_REFILL) return;
    startTransition(() => {
      refillHearts()
        .then(() => {
          setLocalHearts(5);
          setLocalPoints((p) => p - POINTS_TO_REFILL);
          toast.success("Canların dolduruldu!");
        })
        .catch(() => toast.error("Bir şeyler yanlış gitti"));
    });
  };

  const onBuyStreakFreeze = () => {
    if (pending || localPoints < freezeCost) return;
    startTransition(() => {
      purchaseStreakFreeze()
        .then((res) => {
          if (res?.error) {
            toast.error(res.error);
          } else {
            setLocalFreezeCount((c) => c + 1);
            setLocalPoints((p) => p - freezeCost);
            toast.success("İstikrar Koruma satın alındı!");
          }
        })
        .catch(() => toast.error("Bir şeyler yanlış gitti"));
    });
  };

  return (
    <div className="w-full">
      {/* Heart Refill */}
      <div className="flex items-center w-full p-4 gap-x-4 border-t-2">
        <Image src="/heart.svg" alt="Can" height={60} width={60} />
        <div className="flex-1">
          <p className="text-foreground text-base lg:text-xl font-bold">
            Canını doldur
          </p>
          <p className="text-muted-foreground text-sm">
            {POINTS_TO_REFILL} puanla canlarını 5&apos;e tamamla
          </p>
        </div>
        <Button
          onClick={onRefillHearts}
          disabled={pending || localHearts === 5 || localPoints < POINTS_TO_REFILL || hasInfiniteHearts}
        >
          {hasInfiniteHearts ? (
            <InfinityIcon className="h-4 w-4" />
          ) : localHearts === 5 ? (
            "Dolu"
          ) : (
            <div className="flex items-center">
              <Image src="/points_icon.svg" alt="Puan" height={20} width={20} />
              <p>{POINTS_TO_REFILL}</p>
            </div>
          )}
        </Button>
      </div>

      {/* Streak Freeze */}
      <div className="flex items-center w-full p-4 gap-x-4 border-t-2">
        <div className="flex items-center justify-center w-[60px] h-[60px]">
          <ShieldCheck className="h-10 w-10 text-suk-warning" />
        </div>
        <div className="flex-1">
          <p className="text-foreground text-base lg:text-xl font-bold">
            İstikrar Koruma
          </p>
          <p className="text-muted-foreground text-sm">
            Bir gün hedefini tutturamasan bile istikrarın bozulmasın.
            {localFreezeCount > 0 && (
              <span className="text-suk-warning font-medium"> ({localFreezeCount} adet mevcut)</span>
            )}
          </p>
        </div>
        <Button
          variant="warning"
          onClick={onBuyStreakFreeze}
          disabled={pending || localPoints < freezeCost}
        >
          <div className="flex items-center">
            <Image src="/points_icon.svg" alt="Puan" height={20} width={20} />
            <p>{freezeCost}</p>
          </div>
        </Button>
      </div>

      {/* PWA install — yüklüyse "Yüklendi", yüklenebilirse "Yükle" butonu. */}
      <InstallAppCard />

    </div>
  );
};

import Image from "next/image";
import Link from "next/link";

import { Button } from "@/components/ui/button";

const FEATURES = [
  {
    icon: "/learn.svg",
    title: "Sınıfına göre dersler",
    text: "5–12. sınıf, LGS, TYT-AYT ve İngilizce. Kısa derslerle her gün biraz ilerle.",
  },
  {
    icon: "/games.svg",
    title: "Beyin oyunları",
    text: "Dikkat, hafıza ve hız oyunlarıyla mola verirken de çalış.",
  },
  {
    icon: "/leaderboard_icon.svg",
    title: "Okulunla yarış",
    text: "Okulunu seç; puanların okul ve Türkiye sıralamasına yazılsın.",
  },
  {
    icon: "/private_lesson.svg",
    title: "Özel ders",
    text: "Öğretmene doğrudan yaz ya da ilan aç, öğretmenler sana ulaşsın.",
  },
] as const;

/**
 * Ziyaretçi için eğitim platformu tanıtımı. Oturumu olan kullanıcıyı
 * middleware doğrudan `/learn`e gönderir; sayfa kullanıcıya özel veri içermez.
 */
export default function Home() {
  return (
    <div className="mx-auto flex w-full max-w-[988px] flex-1 flex-col gap-12 px-4 py-10">
      <div className="flex flex-col items-center gap-8 lg:flex-row lg:gap-12">
        <div className="relative aspect-square w-56 shrink-0 sm:w-72 lg:w-[360px]">
          <Image src="/hero.svg" fill alt="" sizes="(max-width: 640px) 224px, 360px" priority />
        </div>
        <div className="flex flex-col items-center gap-y-6 text-center lg:items-start lg:text-left">
          <h1 className="max-w-[520px] text-2xl font-extrabold text-foreground lg:text-4xl">
            Öğren, yarış, geliş. Hepsi ücretsiz, hepsi tek yerde.
          </h1>
          <p className="max-w-[480px] text-base text-muted-foreground">
            E-posta ve şifreyle hemen kayıt ol, okulunu seç, sınıfına uygun dersle başla.
          </p>
          <div className="flex w-full max-w-[330px] flex-col gap-y-3">
            <Button size="lg" variant="primary" className="w-full" asChild>
              <Link href="/create-account">Ücretsiz başla</Link>
            </Button>
            <Button size="lg" variant="primaryOutline" className="w-full" asChild>
              <Link href="/login">Zaten hesabım var</Link>
            </Button>
          </div>
        </div>
      </div>

      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <li key={f.title} className="flex items-start gap-4 rounded-2xl border-2 border-border bg-card p-5">
            <Image src={f.icon} alt="" width={40} height={40} className="shrink-0" />
            <div>
              <h2 className="font-bold text-foreground">{f.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

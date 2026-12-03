import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth";
import AirHarp from "@/components/air-harp/air-harp";

export const metadata: Metadata = {
  title: "Air Harp — Havada ışıktan teller çal",
  description: "Kameranla ellerini takip eden, havaya gerdiğin ışık tellerini parmaklarınla çaldığın etkileşimli müzik deneyimi.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/**
 * Tam ekran deneyim: (main) düzenindeki kenar çubuğu/alt menü olmadan
 * kendi route grubunda durur. Middleware zaten girişi zorunlu kılıyor;
 * burada sunucu tarafında ikinci bir kontrol yapıyoruz.
 */
export default async function AirHarpPage() {
  const user = await getServerUser();
  if (!user) redirect("/login?next=/air-harp");
  return <AirHarp />;
}

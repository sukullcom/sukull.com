import type { Metadata } from "next";
import { cookies } from "next/headers";
import AirHarp from "@/components/air-harp/air-harp";

export const metadata: Metadata = {
  title: "Air Harp — Havada ışıktan teller çal",
  description: "Kameranla ellerini takip eden, havaya gerdiğin ışık tellerini parmaklarınla çaldığın etkileşimli müzik deneyimi.",
};

export const dynamic = "force-dynamic";

/** Herkese açık tam ekran etkileşimli arp deneyimi. */
export default function AirHarpPage() {
  const signedIn = cookies()
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  return <AirHarp backHref={signedIn ? "/games" : "/air"} backLabel={signedIn ? "Oyunlar" : "Enstrümanlar"} />;
}

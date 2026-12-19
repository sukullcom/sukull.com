import type { Metadata } from "next";
import { cookies } from "next/headers";
import AirPiano from "@/components/air-piano/air-piano";

export const metadata: Metadata = {
  title: "Air Piano — Havada piyano çal",
  description: "Kameranla parmaklarını takip eden, havada parmağını bükerek tuşlara bastığın etkileşimli piyano.",
};

export const dynamic = "force-dynamic";

/** Herkese açık tam ekran etkileşimli piyano deneyimi. */
export default function AirPianoPage() {
  const signedIn = cookies()
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  return <AirPiano backHref={signedIn ? "/games" : "/air"} backLabel={signedIn ? "Oyunlar" : "Enstrümanlar"} />;
}

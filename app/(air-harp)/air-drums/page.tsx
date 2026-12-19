import type { Metadata } from "next";
import { cookies } from "next/headers";
import AirDrums from "@/components/air-drums/air-drums";

export const metadata: Metadata = {
  title: "Air Drums — Havada bateri çal",
  description: "Kameranla ellerini takip eden, sanal bagetle havada vurarak çaldığın etkileşimli bateri.",
};

export const dynamic = "force-dynamic";

/** Herkese açık tam ekran etkileşimli bateri deneyimi. */
export default function AirDrumsPage() {
  const signedIn = cookies()
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("-auth-token"));
  return <AirDrums backHref={signedIn ? "/games" : "/"} backLabel={signedIn ? "Oyunlar" : "Ana sayfa"} />;
}

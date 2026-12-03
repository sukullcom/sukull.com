import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth";
import AirPiano from "@/components/air-piano/air-piano";

export const metadata: Metadata = {
  title: "Air Piano — Havada piyano çal",
  description: "Kameranla parmaklarını takip eden, havada parmağını bükerek tuşlara bastığın etkileşimli piyano.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Air Harp ile aynı tam ekran route grubunda; yalnızca üyeler. */
export default async function AirPianoPage() {
  const user = await getServerUser();
  if (!user) redirect("/login?next=/air-piano");
  return <AirPiano />;
}

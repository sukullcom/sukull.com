import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth";
import AirDrums from "@/components/air-drums/air-drums";

export const metadata: Metadata = {
  title: "Air Drums — Havada bateri çal",
  description: "Kameranla ellerini takip eden, sanal bagetle havada vurarak çaldığın etkileşimli bateri.",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

/** Air Harp ile aynı tam ekran route grubunda; yalnızca üyeler. */
export default async function AirDrumsPage() {
  const user = await getServerUser();
  if (!user) redirect("/login?next=/air-drums");
  return <AirDrums />;
}

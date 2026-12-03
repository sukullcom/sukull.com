import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth";

/** Oyunlar yalnızca giriş ister; kurs seçimi gerekmez. */
export default async function GamesLayout({ children }: { children: ReactNode }) {
  const user = await getServerUser();
  if (!user) redirect("/login?next=/games");
  return <>{children}</>;
}

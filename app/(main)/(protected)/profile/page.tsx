import { getProfileDataOnServer } from "@/actions/profile";
import ProfilePageClient from "./profile-page-client";
import { getRequestLogger } from "@/lib/logger";
import { getServerUser } from "@/lib/auth";
import { redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect";

export default async function ProfilePage() {
  // Önce auth — login değilse profile fetch'lerini denemek "Giriş yapmanız
  // gerekiyor" exception'ı atıyor ve error_log'a düşüyordu (bkz. log 3445+).
  // Login değilse temiz bir redirect ile login sayfasına gönder.
  const user = await getServerUser();
  if (!user) {
    redirect("/login?next=/profile");
  }

  try {
    const profile = await getProfileDataOnServer();

    return <ProfilePageClient profile={profile} allSchools={[]} />;
  } catch (error) {
    // Server actions içeride redirect atabilir; bunu yakalayıp yeniden
    // fırlatmak Next.js'in redirect'i işlemesi için zorunlu.
    if (isRedirectError(error)) {
      throw error;
    }
    (await getRequestLogger({ labels: { module: "profile/page" } }))
      .error({ message: "fetch profile data failed", error, location: "app/(main)/(protected)/profile/page" });
    return (
      <div className="flex items-center justify-center py-20 px-6 text-center">
        <p className="text-muted-foreground">Profil verileri yüklenirken bir hata oluştu. Lütfen sayfayı yenileyin.</p>
      </div>
    );
  }
}

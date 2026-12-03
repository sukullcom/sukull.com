import { redirect } from "next/navigation";

/**
 * Eski kredi sayfası kaldırıldı: Sukull ödeme almıyor, özel ders mesajlaşması ve
 * ilanlar ücretsiz. Eski bağlantılar /private-lesson sayfasına yönlenir.
 */
export default function RetiredPaymentPage(): never {
  redirect("/private-lesson");
}

import { redirect } from "next/navigation";

/**
 * Premium abonelik ödemesi kaldırıldı: Sukull ödeme almıyor, özel ders mesajlaşması ve
 * ilanlar ücretsiz. Eski bağlantılar /shop sayfasına yönlenir.
 */
export default function RetiredPaymentPage(): never {
  redirect("/shop");
}

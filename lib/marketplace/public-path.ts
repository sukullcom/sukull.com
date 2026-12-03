/** Giriş olmadan açılan vitrin. `/hizmet-veren` buraya girmez. */
export function isPublicMarketplacePath(pathname: string): boolean {
  return pathname === "/hizmet-ver" || pathname === "/hizmet" || pathname.startsWith("/hizmet/");
}

/** Reklam görseli için sabit örnek ekran. İlan listesine ve site haritasına girmez. */
export function isPublicExamplePath(pathname: string): boolean {
  return pathname === "/ornek/kaleci-kiralama";
}

export function isPublicShareImage(pathname: string): boolean {
  return pathname.includes("opengraph-image") || pathname.includes("twitter-image");
}

/**
 * Hizmet pazarı kapatıldı (Sukull tekrar eğitim platformu). Bu sayfalar ana
 * sayfaya yönlenir; kod yerinde durur. `/bildirim/iptal` e-postalardaki
 * abonelikten çıkma bağlantısı olduğu için açık kalır.
 */
const RETIRED_MARKETPLACE_PREFIXES = [
  "/hizmet",
  "/hizmet-ver",
  "/hizmet-veren",
  "/talep",
  "/islerim",
  "/ayarlar",
  "/ornek",
] as const;

export function isRetiredMarketplacePath(pathname: string): boolean {
  return RETIRED_MARKETPLACE_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

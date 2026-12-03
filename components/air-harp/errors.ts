export type ErrorKind =
  | "denied"
  | "notFound"
  | "inUse"
  | "insecure"
  | "unsupported"
  | "model"
  | "unknown";

export interface ErrorInfo {
  title: string;
  body: string;
  steps?: string[];
  retry: boolean;
}

export function classifyError(err: unknown): ErrorKind {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "notFound";
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") return "inUse";
  return "unknown";
}

function browserSteps(): string[] {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isIOS = /iPhone|iPad|iPod/.test(ua);
  const isAndroid = /Android/.test(ua);
  const isSafari = /^((?!chrome|android|crios|fxios).)*safari/i.test(ua);
  if (isIOS) {
    return [
      "Ayarlar → Safari → Kamera bölümünü aç.",
      "“Sor” ya da “İzin Ver” seç.",
      "Bu sayfaya dönüp “Tekrar dene”ye dokun.",
    ];
  }
  if (isAndroid) {
    return [
      "Adres çubuğundaki kilit/ayar simgesine dokun.",
      "İzinler → Kamera → İzin ver.",
      "Sayfayı yenile.",
    ];
  }
  if (isSafari) {
    return ["Safari menüsü → Bu Web Sitesi için Ayarlar.", "Kamera: İzin Ver.", "Sayfayı yenile."];
  }
  return [
    "Adres çubuğunun solundaki kilit / ayar simgesine tıkla.",
    "Kamera iznini “İzin ver” yap.",
    "Sayfayı yenile ya da “Tekrar dene”ye bas.",
  ];
}

export function describeError(kind: ErrorKind, app = "Air Harp"): ErrorInfo {
  switch (kind) {
    case "denied":
      return {
        title: "Kamera izni verilmedi",
        body: `${app} ellerini görebilmek için kameraya ihtiyaç duyuyor. Görüntün yalnızca cihazında işlenir; hiçbir yere gönderilmez ve kaydedilmez.`,
        steps: browserSteps(),
        retry: true,
      };
    case "notFound":
      return {
        title: "Kamera bulunamadı",
        body: "Bu cihazda kullanılabilir bir kamera yok gibi görünüyor. Harici kamera kullanıyorsan bağlı olduğundan emin ol.",
        retry: true,
      };
    case "inUse":
      return {
        title: "Kamera başka bir uygulamada açık",
        body: "Kamera şu an başka bir uygulama ya da sekme tarafından kullanılıyor (Zoom, Meet, FaceTime…). Onu kapatıp tekrar dene.",
        retry: true,
      };
    case "insecure":
      return {
        title: "Güvenli bağlantı gerekli",
        body: "Tarayıcılar kamerayı yalnızca güvenli (https) bağlantıda açar. Lütfen sayfayı https://sukull.com üzerinden aç.",
        retry: false,
      };
    case "unsupported":
      return {
        title: "Tarayıcın desteklemiyor",
        body: "Bu tarayıcı kamera erişimini desteklemiyor. Chrome, Edge, Safari ya da Firefox'un güncel sürümünü dene. Uygulama içi tarayıcılarda (Instagram, TikTok) çalışmayabilir; bağlantıyı gerçek tarayıcıda aç.",
        retry: false,
      };
    case "model":
      return {
        title: "El takip modeli yüklenemedi",
        body: "İnternet bağlantını kontrol edip tekrar dene. Sorun sürerse tarayıcını güncellemeyi dene.",
        retry: true,
      };
    default:
      return {
        title: "Bir şeyler ters gitti",
        body: "Kamera başlatılırken beklenmedik bir hata oluştu. Sayfayı yenileyip tekrar dene.",
        retry: true,
      };
  }
}

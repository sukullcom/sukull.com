export type ErrorKind =
  | "denied"
  | "systemDenied"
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

type PolicyLike = { allowsFeature?: (feature: string) => boolean };
export type DocumentWithPolicy = Document & {
  permissionsPolicy?: PolicyLike;
  featurePolicy?: PolicyLike;
};

const POLICY_RELOAD_KEY = "sukull.camera-policy-reload";
const POLICY_RELOAD_COOLDOWN_MS = 10_000;

/**
 * Next.js istemci-içi geçişle (ör. /games → /air-piano veya /login → /air-piano)
 * gelindiyse belge, önceki sayfanın `Permissions-Policy: camera=()` başlığını
 * korur ve tarayıcı site izni olsa bile kamerayı reddeder.
 */
export function isCameraBlockedByDocumentPolicy(doc?: DocumentWithPolicy | null): boolean {
  const d = doc ?? (typeof document !== "undefined" ? (document as DocumentWithPolicy) : null);
  if (!d) return false;
  const policy = d.permissionsPolicy ?? d.featurePolicy;
  if (typeof policy?.allowsFeature !== "function") return false;
  try {
    return policy.allowsFeature("camera") === false;
  } catch {
    return false;
  }
}

/**
 * Belge düzeyi `Permissions-Policy` başlığını almak için sayfayı en fazla bir
 * kez (10 sn koruma penceresiyle) tam olarak yeniler.
 */
export function reloadOnceForCameraPolicy(opts?: {
  pathname?: string;
  now?: number;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  reload?: () => void;
}): boolean {
  if (typeof window === "undefined" && !opts?.reload) return false;
  const pathname = opts?.pathname ?? window.location.pathname;
  const now = opts?.now ?? Date.now();
  const storage =
    opts && "storage" in opts
      ? opts.storage
      : (() => {
          try {
            return window.sessionStorage;
          } catch {
            return null;
          }
        })();

  if (!storage) return false;

  try {
    const prev = storage.getItem(POLICY_RELOAD_KEY);
    if (prev) {
      const sep = prev.lastIndexOf(":");
      const prevPath = sep > 0 ? prev.slice(0, sep) : "";
      const prevAt = sep > 0 ? Number(prev.slice(sep + 1)) : NaN;
      if (prevPath === pathname && Number.isFinite(prevAt) && now - prevAt < POLICY_RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    storage.setItem(POLICY_RELOAD_KEY, `${pathname}:${now}`);
  } catch {
    return false;
  }

  if (opts?.reload) opts.reload();
  else window.location.reload();
  return true;
}

/**
 * `getUserMedia` izin hatası verdiğinde belge politikası bayatsa ya da site izni
 * aslında `granted` durumundaysa tek seferlik tam yenilemeyle kurtarır.
 */
export async function tryRecoverCameraPolicy(): Promise<boolean> {
  if (isCameraBlockedByDocumentPolicy()) {
    return reloadOnceForCameraPolicy();
  }
  try {
    const perm = await navigator.permissions?.query({ name: "camera" as PermissionName });
    if (perm?.state === "granted") {
      return reloadOnceForCameraPolicy();
    }
  } catch {
    /* Permissions API desteklenmiyor */
  }
  return false;
}

export function classifyError(err: unknown): ErrorKind {
  const e = err as { name?: string; message?: string } | null | undefined;
  const name = e?.name ?? "";
  const message = e?.message ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    if (/by system/i.test(message)) return "systemDenied";
    return "denied";
  }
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

function systemSteps(): string[] {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/Macintosh|Mac OS X/i.test(ua)) {
    return [
      "Sistem Ayarları → Gizlilik ve Güvenlik → Kamera bölümünü aç.",
      "Kullandığın tarayıcı için kamera iznini açık yap.",
      "Tarayıcıyı yeniden başlatıp bu sayfada “Tekrar dene”ye bas.",
    ];
  }
  if (/Windows/i.test(ua)) {
    return [
      "Ayarlar → Gizlilik ve güvenlik → Kamera bölümünü aç.",
      "Masaüstü uygulamalarının kamerana erişmesine izin ver.",
      "Tarayıcıyı yeniden başlatıp “Tekrar dene”ye bas.",
    ];
  }
  return [
    "Cihaz ayarlarından tarayıcı için kamera iznini aç.",
    "Sayfayı yenileyip “Tekrar dene”ye bas.",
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
    case "systemDenied":
      return {
        title: "Cihaz kamera erişimini engelliyor",
        body: `Tarayıcı izni açık olsa da işletim sistemin tarayıcının kameraya erişmesine izin vermiyor.`,
        steps: systemSteps(),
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

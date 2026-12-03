/**
 * MediaPipe Hand Landmarker sarmalayıcısı.
 *
 * Model ve WASM kendi sunucumuzdan gelir (public/vendor/air-harp), dış CDN'e
 * bağımlılık yok. Görüntü tamamen tarayıcıda işlenir, hiçbir yere gönderilmez.
 * Önce GPU (WebGL) denenir, olmazsa CPU'ya düşülür.
 */

import type { HandLandmarker, HandLandmarkerResult } from "@mediapipe/tasks-vision";

const ASSET_BASE = "/vendor/air-harp";
const MODEL_URL = `${ASSET_BASE}/hand_landmarker.task`;
const WASM_BASE = `${ASSET_BASE}/wasm`;

export type Delegate = "GPU" | "CPU";

export interface HandTracker {
  detect(video: HTMLVideoElement, timestampMs: number): HandLandmarkerResult;
  delegate: Delegate;
  close(): void;
}

let modelPromise: Promise<Uint8Array> | null = null;

/** Modeli indirir (ilerleme bildirimli). Giriş ekranında önceden çağrılır. */
export function preloadModel(onProgress?: (ratio: number) => void): Promise<Uint8Array> {
  if (!modelPromise) {
    modelPromise = fetchWithProgress(MODEL_URL, onProgress).catch((err) => {
      modelPromise = null;
      throw err;
    });
  } else if (onProgress) {
    void modelPromise.then(() => onProgress(1));
  }
  return modelPromise;
}

async function fetchWithProgress(url: string, onProgress?: (ratio: number) => void): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok || !res.body) throw new Error(`Model indirilemedi (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 7_800_000;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress?.(Math.min(0.99, received / total));
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  onProgress?.(1);
  return out;
}

export async function createHandTracker(onProgress?: (ratio: number) => void): Promise<HandTracker> {
  const [{ FilesetResolver, HandLandmarker }, model] = await Promise.all([
    import("@mediapipe/tasks-vision"),
    preloadModel(onProgress),
  ]);
  const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);

  const make = (delegate: Delegate) =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });

  let landmarker: HandLandmarker;
  let delegate: Delegate = "GPU";
  try {
    landmarker = await make("GPU");
  } catch {
    delegate = "CPU";
    landmarker = await make("CPU");
  }

  let lastTs = 0;
  return {
    delegate,
    detect(video, timestampMs) {
      // MediaPipe zaman damgalarının kesin artan olmasını ister.
      const ts = timestampMs <= lastTs ? lastTs + 1 : timestampMs;
      lastTs = ts;
      return landmarker.detectForVideo(video, ts);
    },
    close() {
      try {
        landmarker.close();
      } catch {
        /* zaten kapalı */
      }
    },
  };
}

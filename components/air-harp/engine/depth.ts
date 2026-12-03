/**
 * Derinlik ile çalma (deneysel).
 *
 * Tek bir web kamerası uzaklığı doğrudan ölçemez; ama el kameraya
 * yaklaştıkça görüntüde büyür. Önce kullanıcının rahat duruşundaki el
 * büyüklüğü ölçülür (kalibrasyon). Sonra el bundan belirgin biçimde büyükse
 * "öne itilmiş" sayılır: parmak tellerin içindedir ve geçtiği tel çalar.
 * El geride dururken teller sessizdir; istediğin tele çakışmadan gidebilirsin.
 *
 * Titreşimle sürekli açılıp kapanmasın diye giriş ve çıkış eşikleri farklıdır.
 */

import type { TrackedHand } from "./hands";

/** Kalibrasyon için gereken durağan kare sayısı (~1,3 sn). */
const CALIBRATION_SAMPLES = 40;
/** Kalibrasyonda el "duruyor" sayılır (normalize koordinat / saniye). */
const STILL_SPEED = 0.35;
/** İçeri girer girmez gelen kısa geçiş sayılmasın: eli öne itmek parmağı da kaydırır. */
const ENTER_GRACE_MS = 90;
/** Rahat duruş zamanla kayarsa (kullanıcı geri yaslandı) referans yavaşça uyar. */
const ADAPT_SECONDS = 7;

interface HandDepth {
  inside: boolean;
  since: number;
  ratio: number;
  lastX: number;
  lastY: number;
  lastT: number;
}

export interface DepthStatus {
  calibrating: boolean;
  /** Kalibrasyon ilerlemesi 0..1 */
  progress: number;
  /** En az bir el içeride mi */
  inside: boolean;
}

export class DepthGate {
  /** 0 (az itmek yeter) .. 1 (çok itmek gerekir) */
  sensitivity = 0.5;
  /** Referansın yavaşça uyarlanması. 3B Arp'ta kapalı: orada el bilerek
   *  uzun süre yakın/uzak katmanlarda durur, referans kaymamalı. */
  adapt = true;
  private baseline: number | null = null;
  private samples: number[] = [];
  private hands = new Map<number, HandDepth>();

  get enterRatio(): number {
    return 1.07 + 0.14 * this.sensitivity;
  }

  get exitRatio(): number {
    return 1 + (this.enterRatio - 1) * 0.5;
  }

  get calibrating(): boolean {
    return this.baseline === null;
  }

  reset(): void {
    this.baseline = null;
    this.samples = [];
    this.hands.clear();
  }

  update(hands: TrackedHand[], now: number): void {
    const seen = new Set<number>();
    for (const h of hands) {
      // Takip eli bir an kaybederse (kısa bekleme süresinde) durumu koru.
      seen.add(h.id);
      if (!h.visible || !h.size) continue;
      const w = h.norm[0];
      let st = this.hands.get(h.id);
      if (!st) {
        st = { inside: false, since: now, ratio: 1, lastX: w.x, lastY: w.y, lastT: now };
        this.hands.set(h.id, st);
      }
      const dt = Math.max(0.001, (now - st.lastT) / 1000);
      const speed = Math.hypot(w.x - st.lastX, w.y - st.lastY) / dt;
      st.lastX = w.x;
      st.lastY = w.y;
      st.lastT = now;

      if (this.baseline === null) {
        if (speed < STILL_SPEED) this.samples.push(h.size);
        if (this.samples.length >= CALIBRATION_SAMPLES) {
          const sorted = [...this.samples].sort((a, b) => a - b);
          this.baseline = sorted[Math.floor(sorted.length / 2)];
        }
        continue;
      }

      st.ratio = h.size / this.baseline;
      if (!st.inside && st.ratio >= this.enterRatio) {
        st.inside = true;
        st.since = now;
      } else if (st.inside && st.ratio <= this.exitRatio) {
        st.inside = false;
        st.since = now;
      }
      if (this.adapt && !st.inside && st.ratio < this.exitRatio) {
        // Geride dururken referansı yavaşça güncelle (oturuş değişirse).
        const a = Math.min(1, dt / ADAPT_SECONDS);
        this.baseline += (h.size - this.baseline) * a;
      }
    }
    this.hands.forEach((_, id) => {
      if (!seen.has(id)) this.hands.delete(id);
    });
  }

  /** Bu el telleri çalabilir mi (içeride ve giriş anını geçmiş). */
  canPluck(hand: TrackedHand, now: number): boolean {
    const st = this.hands.get(hand.id);
    return !!st && st.inside && now - st.since >= ENTER_GRACE_MS;
  }

  isInside(hand: TrackedHand): boolean {
    return !!this.hands.get(hand.id)?.inside;
  }

  /** El büyüklüğünün rahat duruşa oranı (>1 yakın, <1 uzak); kalibrasyonda null. */
  ratio(hand: TrackedHand): number | null {
    if (this.baseline === null) return null;
    const st = this.hands.get(hand.id);
    return st ? st.ratio : null;
  }

  /** 0 = rahat duruş, 1 = içeri girme eşiği. */
  progress(hand: TrackedHand): number {
    const st = this.hands.get(hand.id);
    if (!st || this.baseline === null) return 0;
    return Math.max(0, Math.min(1, (st.ratio - 1) / (this.enterRatio - 1)));
  }

  status(): DepthStatus {
    let inside = false;
    this.hands.forEach((h) => {
      if (h.inside) inside = true;
    });
    return {
      calibrating: this.calibrating,
      progress: Math.min(1, this.samples.length / CALIBRATION_SAMPLES),
      inside,
    };
  }
}

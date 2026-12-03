/**
 * Parmakla tuşa basma algılayıcısı.
 *
 * Eller "teslim olur gibi" kalkık, avuç kameraya dönük, parmaklar yukarıda
 * durur. Tuşa basmak için tek bir parmak kameraya doğru eğilir. Bunu iki
 * işaretle ölçeriz:
 *
 *   1. Kısalma: kameraya doğru eğilen parmak görüntüde kısalır. Parmak boyu
 *      avuç boyuna bölünür; el bütünüyle öne/arkaya yatınca ikisi birlikte
 *      kısaldığı için oran değişmez, yalnızca parmak bükülünce değişir.
 *   2. Bükülme açısı: parmağın (eklem → uç) avuca (bilek → eklem) göre 3B
 *      açısı. Modelin derinlik tahmini kusursuz değil; kısalma ile birlikte
 *      kullanılınca birbirini tamamlar.
 *
 * Göreli karar: basan parmak diğerlerinden farklı hareket eder. Bir parmağın
 * puanı, kendi bükülmesinden diğer parmakların (baş parmak hariç) ortanca
 * bükülmesi çıkarılarak bulunur. El bütünüyle kapanırsa, yatarsa ya da takip
 * tüm parmakları birlikte oynatırsa puanlar birbirini götürür; yalnızca tek
 * başına bükülen parmak öne çıkar.
 *
 * Her parmağın kendi "rahat" değeri (taban) sürekli ve yavaşça öğrenilir.
 * Basma = tabana göre belirgin ve HIZLI bükülme. Kasıt şartları:
 *   - Yavaş kayma basma sayılmaz (bükülme hızı eşiği).
 *   - Bir parmak bükülünce komşuları da anatomik olarak biraz bükülür; en
 *     çok bükülene göre belirgin biçimde az bükülenler sayılmaz.
 *   - 4 parmak birlikte kapanırsa bu yumruk/el indirmedir: ses yok. Yumrukta
 *     parmaklar aynı karede değil ~100 ms içinde sırayla kapanır; bu yüzden
 *     birden çok parmak birlikte bükülmeye başladığında karar kısa bir süre
 *     ertelenir (yalnız o durumda: tek parmak basışı gecikmesiz çalar).
 *   - El hızla hareket ederken yeni basma alınmaz.
 */

import type { TrackedHand } from "@/components/air-harp/engine/hands";

export interface FingerDef {
  name: string;
  /** avuç vektörü: from → to */
  palm: [number, number];
  /** parmak vektörü: from → to */
  finger: [number, number];
  tip: number;
  /** Eşik çarpanı: baş parmak daha az esnek ölçülür. */
  gain: number;
}

export const FINGERS: FingerDef[] = [
  { name: "Baş", palm: [1, 2], finger: [2, 4], tip: 4, gain: 0.8 },
  { name: "İşaret", palm: [0, 5], finger: [5, 8], tip: 8, gain: 1 },
  { name: "Orta", palm: [0, 9], finger: [9, 12], tip: 12, gain: 1 },
  { name: "Yüzük", palm: [0, 13], finger: [13, 16], tip: 16, gain: 1 },
  { name: "Serçe", palm: [0, 17], finger: [17, 20], tip: 20, gain: 1 },
];

/** Kısalma eşiği (taban boyunun %'si) ve açı eşiği (derece) — duyarlılık 0.5'te. */
const SHORTEN_ON = 0.17;
const ANGLE_ON = 23;
/** Diğer parmakların ortanca bükülmesinin ne kadarı düşülür. */
const REL_K = 0.85;
/** Basılı kalma / bırakma eşiği (basma puanının oranı). */
const RELEASE_AT = 0.5;
/**
 * Puan bu kadar süre (ms) eşiğin altında kalmadıkça bırakılmaz / adaylık
 * düşmez. Kameraya doğru bükülen parmak kendini gölgeler ve model ucunu tek
 * tük karelerde düz sanır; bu titreşim notayı kesip yeniden çaldırmasın.
 */
const LOW_HOLD = 75;
/** Yumuşatılmış puan bunun altına inince parmak yeniden basmaya hazır. */
const ARM_AT = 1;
/** Basma olmadan bu kadar bükülen parmak, düzelene kadar basamaz. */
const DISARM_AT = 1.4;
const REARM_MS = 140;
/**
 * Basma puanının artış hızı en az bu olmalı (puan/saniye). Hız tek kareden
 * değil, son RATE_WINDOW ms'deki en düşük puandan ölçülür: tek karelik
 * takip gürültüsü yavaş bükülmeyi "hızlı" gösteremez.
 */
const MIN_RATE = 5.5;
const RATE_WINDOW = 170;
/** Komşu parmak bastırma oranı. */
const COUPLING = 0.68;
/** El bu hızdan hızlıysa yeni basma yok (normalize koordinat/saniye). */
const HAND_MOVE_LIMIT = 0.9;
/** Taban öğrenme zaman sabiti (s). */
const BASE_TAU = 1.4;
const BASE_TAU_FAST = 0.35;
/** Yarı bükük duran parmak için çok yavaş öğrenme: yeni rahat duruş. */
const BASE_TAU_SLOW = 6;
/** Yumruk şüphesi: bu puanın üstündeki (baş parmak hariç) parmak sayısı. */
const FIST_LEVEL = 0.5;
/**
 * Karar bekletme süreleri (ms). Yumruğun ilk karesi, komşusunu da biraz büken
 * tek bir basışla aynı görünür; ancak zamanla ayrılır: tek basışta komşu
 * parmak bir oranda kalır, yumrukta öndekine yetişir ve diğerleri de katılır.
 *  - CONFIRM_WAIT: her basış bir kamera karesi (30 fps'de) doğrulanır: başka
 *    parmak da kıpırdamaya başladı mı? Yumrukta ikinci parmak ~30 ms geriden gelir.
 *  - PEER_WAIT: başka bir parmak öndekine yetişiyor (akor ya da yumruk).
 *  - FIST_WAIT: üç parmak birlikte kapanıyor.
 */
const CONFIRM_WAIT = 30;
const PEER_WAIT = 90;
const FIST_WAIT = 135;
/** Komşu parmak öndekinin bu oranına ulaştıysa "yetişiyor" sayılır. */
const PEER_RATIO = 0.45;

export interface PressEvent {
  type: "down" | "up";
  handId: number;
  finger: number;
  /** Basma anındaki parmak ucu (bükülmeden hemen önceki konum). */
  x: number;
  y: number;
  velocity: number;
  /** Yanlış başlatılmış notayı hemen sustur (ör. yumruk anlaşıldı). */
  cancel?: boolean;
}

interface FingerState {
  base: { ratio: number; angle: number } | null;
  /** Parmağın kendi bükülmesi (diğerlerinden bağımsız), tek karelik düşüşler doldurulmuş */
  raw: number;
  /** Bir önceki karenin ham bükülmesi */
  rawPrev: number;
  /**
   * Parmak düzken ucun, parmak köküne göre konumu. Bükülünce uç kayar ama
   * kök yerinde kalır: hedef = kök + bu fark, yani parmağın bükülmeden önce
   * durduğu tuş. Bükerken komşu tuşa kaymaz.
   */
  restOff: { x: number; y: number } | null;
  /** Parmağın hedeflediği nokta (ekran): bükülmeden önceki uç konumu */
  aim: { x: number; y: number } | null;
  /** Göreli puan: 1'de basma eşiği */
  score: number;
  /** Diğer parmakların yumuşatılmış ortanca bükülmesi */
  common: number;
  pressed: boolean;
  /** Yumruk vb. nedeniyle yok sayılıyor: bırakılana kadar sessiz. */
  blocked: boolean;
  pressedAt: number;
  /** Aday olduğu an (0 = aday değil); karar beklerken adaylık korunur. */
  candAt: number;
  /** Adaylık anındaki şiddet ve bükülme öncesi uç konumu. */
  candVel: number;
  candPos: { x: number; y: number };
  /** Puanın bırakma eşiğinin altına indiği an (0 = üstünde) */
  lowSince: number;
  /** Basılıyken ulaşılan en yüksek puan: bırakma eşiği buna göre uyarlanır. */
  peak: number;
  /**
   * Basmaya hazır mı: parmak düz (ya da hafif bükük) durumdan yola çıkmalı.
   * Basma olmadan yavaşça derin bükülen parmak, düzelene kadar silahsızlanır;
   * takip titremesinin düşüp geri sıçraması basma sayılmaz.
   */
  armed: boolean;
  /** Silahsız parmağın düzelmeye başladığı an (yeniden hazır olmak için süre) */
  armLow: number;
  /** Son ~260 ms: zaman, uç konumu, puan, hız ölçümü için yumuşatılmış puan */
  hist: { t: number; x: number; y: number; s: number; m: number }[];
}

interface HandState {
  fingers: FingerState[];
  /** Parmak köklerinin ortası (bilek kadraj dışında kalabilir, kökler kalmaz) */
  wrist: { x: number; y: number; t: number } | null;
  moving: boolean;
  /** Bilek kadrajda mı (değilse açı ölçümü güvenilmez) */
  wristIn: boolean;
}

export interface FingerView {
  /** 0..1+ — 1'de basma eşiği */
  score: number;
  pressed: boolean;
  blocked: boolean;
  /** Hedeflenen nokta: parmağın bükülmeden önceki uç konumu (ekran) */
  aim: { x: number; y: number } | null;
}

export class PressDetector {
  /** 0 (hafif bükmek yeter) .. 1 (belirgin bükmek gerekir) */
  sensitivity = 0.5;
  /** Baş parmakla basılabilsin mi */
  thumb = true;
  private hands = new Map<number, HandState>();

  private get scale(): number {
    return 0.55 + 0.75 * this.sensitivity;
  }

  reset(): void {
    this.hands.clear();
  }

  /** Görünür eller için bir takip karesi işler; basma/bırakma olaylarını döndürür. */
  update(hands: TrackedHand[], now: number, videoW: number, videoH: number): PressEvent[] {
    const events: PressEvent[] = [];
    const seen = new Set<number>();
    for (const h of hands) {
      seen.add(h.id);
      let hs = this.hands.get(h.id);
      if (!hs) {
        hs = { fingers: FINGERS.map(() => newFinger()), wrist: null, moving: false, wristIn: true };
        this.hands.set(h.id, hs);
      }
      if (!h.visible || h.norm.length < 21) continue;
      this.updateHand(h, hs, now, videoW, videoH, events);
    }
    // Kaybolan eller: basılı parmakları bırak.
    this.hands.forEach((hs, id) => {
      if (seen.has(id)) return;
      hs.fingers.forEach((f, i) => {
        if (f.pressed && !f.blocked) events.push({ type: "up", handId: id, finger: i, x: 0, y: 0, velocity: 0 });
      });
      this.hands.delete(id);
    });
    return events;
  }

  private updateHand(h: TrackedHand, hs: HandState, now: number, W: number, H: number, events: PressEvent[]): void {
    const P = (i: number) => {
      const n = h.norm[i];
      return { x: n.x * W, y: n.y * H, z: n.z * W };
    };
    // El hızı: parmak köklerinin ortası (bilek kadraj dışında tahmin edilir ve titrer).
    const kn = [5, 9, 13, 17].map((i) => h.norm[i]);
    const w = { x: (kn[0].x + kn[1].x + kn[2].x + kn[3].x) / 4, y: (kn[0].y + kn[1].y + kn[2].y + kn[3].y) / 4 };
    const wr = h.norm[0];
    hs.wristIn = wr.x > 0.01 && wr.x < 0.99 && wr.y > 0.01 && wr.y < 0.97;
    if (hs.wrist) {
      const dt = Math.max(0.001, (now - hs.wrist.t) / 1000);
      const sp = Math.hypot(w.x - hs.wrist.x, w.y - hs.wrist.y) / dt;
      hs.moving = sp > HAND_MOVE_LIMIT;
    }
    hs.wrist = { x: w.x, y: w.y, t: now };

    // Ölçek: parmak kökleri arası genişlik (işaret kökü → serçe kökü). Bilekten
    // bağımsızdır; elin öne/arkaya yatması tüm parmakları birlikte etkilediği
    // için göreli puanda birbirini götürür.
    const palmLen2d = Math.max(1, Math.hypot(P(17).x - P(5).x, P(17).y - P(5).y));
    const scale = this.scale;

    // 1) Her parmağın puanı
    FINGERS.forEach((def, i) => {
      const f = hs.fingers[i];
      const a0 = P(def.palm[0]);
      const a1 = P(def.palm[1]);
      const b0 = P(def.finger[0]);
      const b1 = P(def.finger[1]);
      const ratio = Math.hypot(b1.x - b0.x, b1.y - b0.y) / palmLen2d;
      const angle = angleDeg(
        { x: a1.x - a0.x, y: a1.y - a0.y, z: a1.z - a0.z },
        { x: b1.x - b0.x, y: b1.y - b0.y, z: b1.z - b0.z },
      );
      if (!f.base) f.base = { ratio, angle };
      const shorten = 1 - ratio / Math.max(1e-3, f.base.ratio);
      const bend = angle - f.base.angle;
      // Bilek kadraj dışındaysa açı (bilek→kök referanslı) güvenilmez: yalnız kısalma.
      const angleScore = hs.wristIn || i === 0 ? bend / (ANGLE_ON * scale * def.gain) : 0;
      const raw = Math.max(shorten / (SHORTEN_ON * scale * def.gain), angleScore, 0);
      // Tek karelik düşüş doldurma: kameraya doğru bükülen parmak kendini
      // gölgeler, model ucu tek tük karelerde düz sanır. İki karenin büyüğü:
      // yükselişi geciktirmez, düşüşü bir kare geciktirir.
      f.raw = Math.max(raw, f.rawPrev);
      f.rawPrev = raw;

      // Taban öğrenme: yalnızca basılı değilken. Parmak tabandan daha düzse
      // hızlı, yarı bükük duruyorsa çok yavaş uyum.
      if (!f.pressed && !f.blocked && raw < 1.4) {
        const last = f.hist[f.hist.length - 1];
        const dt = last ? (now - last.t) / 1000 : 0.033;
        const straighter = ratio > f.base.ratio || angle < f.base.angle;
        const tau = straighter ? BASE_TAU_FAST : raw < 0.55 ? BASE_TAU : BASE_TAU_SLOW;
        const k = Math.min(1, dt / tau);
        f.base.ratio += (ratio - f.base.ratio) * k;
        f.base.angle += (angle - f.base.angle) * k;
      }
    });

    // 1b) Göreli puan: baş parmak bağımsız; diğerleri, kalan üç parmağın
    // ortanca bükülmesine göre.
    FINGERS.forEach((def, i) => {
      const f = hs.fingers[i];
      let score = f.raw;
      if (i !== 0) {
        const others = [1, 2, 3, 4].filter((j) => j !== i).map((j) => hs.fingers[j].raw).sort((a, b) => a - b);
        // Ortak terim hafifçe yumuşatılır: titreme farka gürültü eklemesin.
        // Yükselişte hızlı izler (yumruk geç fark edilmesin), inişte yavaş.
        const k = others[1] > f.common ? 0.6 : 0.3;
        f.common += (others[1] - f.common) * k;
        score = Math.max(0, f.raw - REL_K * f.common);
      }
      f.score = score;
      const tip = h.pts[def.tip];
      const root = h.pts[def.finger[0]];
      const off = { x: tip.x - root.x, y: tip.y - root.y };
      if (!f.restOff || (score < 0.25 && !f.pressed)) {
        if (!f.restOff) f.restOff = off;
        else {
          f.restOff.x += (off.x - f.restOff.x) * 0.5;
          f.restOff.y += (off.y - f.restOff.y) * 0.5;
        }
      }
      const aim = { x: root.x + f.restOff.x, y: root.y + f.restOff.y };
      f.aim = aim;
      const prevM = f.hist.length ? f.hist[f.hist.length - 1].m : score;
      f.hist.push({ t: now, x: aim.x, y: aim.y, s: score, m: prevM + (score - prevM) * 0.55 });
      while (f.hist.length && now - f.hist[0].t > 260) f.hist.shift();
    });

    // 2) Bırakmalar (kısa düşüşler yok sayılır)
    // Hızlı çalışta parmak notalar arasında tam düzelmez: bırakma eşiği, o
    // basışın en derin noktasının bir oranıdır (en az RELEASE_AT).
    const relLevel = (f: FingerState) => (f.pressed && !f.blocked ? Math.max(RELEASE_AT, f.peak * 0.45) : RELEASE_AT);
    hs.fingers.forEach((f) => {
      if (f.pressed) f.peak = Math.max(f.peak, f.score);
      if (f.score >= relLevel(f)) f.lowSince = 0;
      else if (!f.lowSince) f.lowSince = now;
    });
    // Gerçek bırakmada puan kademeli düşer, yumuşatılmış puan da ardından iner;
    // titreşimde tek karede çakılıp geri döner (yumuşatılmış puan yüksek kalır).
    const low = (f: FingerState) => {
      if (!f.lowSince) return false;
      const m = f.hist.length ? f.hist[f.hist.length - 1].m : 0;
      return now - f.lowSince >= LOW_HOLD || m < relLevel(f);
    };
    hs.fingers.forEach((f, i) => {
      if (f.pressed && low(f)) {
        f.pressed = false;
        f.peak = 0;
        f.lowSince = 0;
        if (!f.blocked) events.push({ type: "up", handId: h.id, finger: i, x: 0, y: 0, velocity: 0 });
        f.blocked = false;
      } else if (f.blocked && !f.pressed && low(f)) {
        f.blocked = false;
      }
    });

    // 3) Basma adayları. Hızla eşiği geçen parmak aday olur ve karar verilene
    // kadar (bekleme sürerken) aday kalır; şiddeti ve konumu o an saklanır.
    const cands: number[] = [];
    hs.fingers.forEach((f) => {
      const m = f.hist.length ? f.hist[f.hist.length - 1].m : 0;
      // Yavaş bükülüp silahsızlanan parmak, kısa bir titreşim düşüşüyle değil,
      // gerçekten düzelince (REARM_MS boyunca) yeniden hazır olur.
      if (m < ARM_AT) {
        if (f.armed) return;
        if (!f.armLow) f.armLow = now;
        if (now - f.armLow >= REARM_MS) f.armed = true;
        return;
      }
      f.armLow = 0;
      // Yalnız yavaş bükülme silahsızlandırır (hızlı basış zaten aday olur).
      if (m >= DISARM_AT && f.score >= DISARM_AT && !f.candAt && !f.pressed && riseRate(f.hist) < MIN_RATE * 0.5) f.armed = false;
    });
    hs.fingers.forEach((f, i) => {
      if (f.pressed || f.blocked || (i === 0 && !this.thumb)) {
        f.candAt = 0;
        return;
      }
      if (f.candAt) {
        if (low(f)) f.candAt = 0;
        else cands.push(i);
        return;
      }
      if (!f.armed || f.score < 1 || riseRate(f.hist) < MIN_RATE) return;
      f.candAt = now;
      f.candVel = 0.3 + 0.7 * Math.max(0, Math.min(1, (riseRate(f.hist, "s") - MIN_RATE) / 14));
      f.candPos = onsetSample(f.hist);
      cands.push(i);
    });
    if (!cands.length) return;
    const block = (f: FingerState) => {
      f.pressed = true;
      f.blocked = true;
      f.pressedAt = now;
      f.candAt = 0;
    };

    // Yumruk / el indirme: dört parmak birden kapanıyor.
    const recent = hs.fingers.filter((f) => f.pressed && now - f.pressedAt < 150).length;
    const fistNow = [1, 2, 3, 4].every((i) => hs.fingers[i].raw >= 1) || cands.length + recent >= 4;
    if (fistNow) {
      hs.fingers.forEach((f, i) => {
        if (i === 0 && !this.thumb) return;
        if (f.pressed && !f.blocked) {
          // Az önce çalmaya başlayan nota da yumruğun parçasıymış: hemen sustur.
          if (now - f.pressedAt < 150) {
            f.blocked = true;
            events.push({ type: "up", handId: h.id, finger: i, x: 0, y: 0, velocity: 0, cancel: true });
          }
          return;
        }
        if (f.raw >= 1 || f.candAt) block(f);
      });
      return;
    }

    // Birlikte bükülen parmaklar: tek basış mı, akor mu, yumruk mu?
    let lead = cands[0];
    cands.forEach((i) => {
      if (hs.fingers[i].score > hs.fingers[lead].score) lead = i;
    });
    const L = hs.fingers[lead];
    const leadPast = scoreAt(L.hist, now - 40);
    let peers = 0;
    [1, 2, 3, 4].forEach((i) => {
      const f = hs.fingers[i];
      if (i === lead || (f.pressed && !f.blocked) || f.blocked) return;
      const moving = f.candAt > 0 || (f.score >= 0.2 && riseRate(f.hist) >= MIN_RATE * 0.5);
      if (!moving) return;
      const ratio = f.score / Math.max(0.01, L.score);
      const prev = scoreAt(f.hist, now - 40) / Math.max(0.3, leadPast);
      // Öndekine yetişiyor ya da zaten onunla aynı düzeyde.
      if (ratio >= PEER_RATIO || (ratio >= 0.3 && ratio - prev >= 0.1)) peers++;
    });
    const closing = [1, 2, 3, 4].filter((i) => hs.fingers[i].raw >= FIST_LEVEL * 1.4 && !hs.fingers[i].blocked).length;
    const wait = closing >= 3 ? FIST_WAIT : peers >= 1 ? PEER_WAIT : CONFIRM_WAIT;
    let since = now;
    cands.forEach((i) => (since = Math.min(since, hs.fingers[i].candAt)));
    if (now - since < wait) return;
    // Karar karesinde aday titremeyle düz görünüyorsa bir sonraki kareyi bekle.
    if (cands.some((i) => hs.fingers[i].score < 0.7)) return;

    // El hızla kayarken bükülen parmak sayılmaz; tekrar basmak için önce düzelmeli
    // (yoksa el durduğunda gecikmeli, istenmeyen bir nota çalardı).
    if (hs.moving) {
      cands.forEach((i) => block(hs.fingers[i]));
      return;
    }

    // Komşu parmak bastırma: işaret–serçe arası parmaklar tendonlarla birbirine
    // bağlıdır; biri bükülünce yakınındakiler de biraz bükülür. Yakın bir parmağa
    // (en çok iki parmak öte) göre belirgin biçimde az bükülen aday sayılmaz.
    // Basılı tutulanlar da karşılaştırılır: komşusu geç de olsa eşiği geçse nota
    // çalmaz. Baş parmak bağımsızdır, bu kurala girmez.
    const pull = (i: number) => {
      if (i === 0) return 0;
      let m = 0;
      hs.fingers.forEach((g, j) => {
        if (j === 0 || j === i || Math.abs(j - i) > 2) return;
        if (cands.includes(j) || (g.pressed && !g.blocked)) m = Math.max(m, g.score);
      });
      return m;
    };
    const accepted = cands.filter((i) => hs.fingers[i].score >= pull(i) * COUPLING);
    // Bastırılan aday basılmaz; daha da bükülürse (akorda geç kalan parmak)
    // sonraki karelerde yeniden değerlendirilir.
    cands.forEach((i) => {
      if (!accepted.includes(i)) hs.fingers[i].candAt = 0;
    });
    for (const i of accepted) {
      const f = hs.fingers[i];
      f.pressed = true;
      f.pressedAt = now;
      f.candAt = 0;
      events.push({ type: "down", handId: h.id, finger: i, x: f.candPos.x, y: f.candPos.y, velocity: f.candVel });
    }
  }

  /** Arayüz için parmak durumu. */
  view(handId: number, finger: number): FingerView | null {
    const f = this.hands.get(handId)?.fingers[finger];
    return f ? { score: f.score, pressed: f.pressed, blocked: f.blocked, aim: f.aim } : null;
  }
}

function newFinger(): FingerState {
  return { base: null, raw: 0, rawPrev: 0, restOff: null, aim: null, score: 0, common: 0, pressed: false, blocked: false, pressedAt: 0, candAt: 0, candVel: 0, candPos: { x: 0, y: 0 }, lowSince: 0, peak: 0, armed: true, armLow: 0, hist: [] };
}

function angleDeg(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const la = Math.hypot(a.x, a.y, a.z) || 1;
  const lb = Math.hypot(b.x, b.y, b.z) || 1;
  const c = (a.x * b.x + a.y * b.y + a.z * b.z) / (la * lb);
  return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
}

/** Son RATE_WINDOW ms'deki yükseliş hızı (puan/saniye). */
function riseRate(hist: { t: number; s: number; m: number }[], key: "s" | "m" = "m"): number {
  if (hist.length < 2) return 0;
  const last = hist[hist.length - 1];
  let min = last[key];
  for (let i = hist.length - 2; i >= 0 && last.t - hist[i].t <= RATE_WINDOW; i--) min = Math.min(min, hist[i][key]);
  return (last[key] - min) / (RATE_WINDOW / 1000);
}

/** Verilen andaki (ya da hemen önceki) puan. */
function scoreAt(hist: { t: number; s: number }[], t: number): number {
  for (let i = hist.length - 1; i >= 0; i--) if (hist[i].t <= t) return hist[i].s;
  return hist.length ? hist[0].s : 0;
}

/** Bükülme başlamadan hemen önceki uç konumu: tuş seçimi bükülmeyle kaymasın. */
function onsetSample(hist: { x: number; y: number; s: number }[]): { x: number; y: number } {
  for (let i = hist.length - 1; i >= 0; i--) if (hist[i].s < 0.35) return hist[i];
  return hist[0] ?? { x: 0, y: 0 };
}

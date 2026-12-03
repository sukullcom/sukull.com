/**
 * Canvas 2D çizimleri.
 *
 * Parıltı (glow) için shadowBlur kullanmıyoruz; mobilde çok pahalı. Bunun
 * yerine aynı yolu "lighter" (toplamalı) karışımla kalından inceye birkaç kez
 * çiziyoruz: geniş/soluk hale + orta katman + beyaz çekirdek.
 */

import { HAND_CONNECTIONS, type Point, type TrackedHand } from "./hands";
import type { HarpString } from "./strings";
import { noteName } from "./scale";

export interface Layout {
  width: number;
  height: number;
  videoW: number;
  videoH: number;
  scale: number;
  offX: number;
  offY: number;
}

export function computeLayout(width: number, height: number, videoW: number, videoH: number): Layout {
  const vw = videoW || 1280;
  const vh = videoH || 720;
  const scale = Math.max(width / vw, height / vh);
  return {
    width,
    height,
    videoW: vw,
    videoH: vh,
    scale,
    offX: (width - vw * scale) / 2,
    offY: (height - vh * scale) / 2,
  };
}

export function drawVideo(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, L: Layout, dim: number): void {
  ctx.save();
  ctx.translate(L.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, L.offX, L.offY, L.videoW * L.scale, L.videoH * L.scale);
  ctx.restore();
  if (dim > 0) {
    ctx.fillStyle = `rgba(4, 6, 18, ${dim})`;
    ctx.fillRect(0, 0, L.width, L.height);
  }
}

/** Telin titreşen hâlini hesaplayıp çizer. */
export function drawString(
  ctx: CanvasRenderingContext2D,
  s: HarpString,
  now: number,
  opts: { showNote: boolean; hover: boolean; ticks?: boolean },
): void {
  const { a, b } = s;
  const len = s.length;
  if (len < 1) return;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const nx = -uy;
  const ny = ux;

  const e = s.energyAt(now);
  const prox = s.proximity;
  const flashT = (now - s.flashAt) / 450;
  const flash = flashT >= 0 && flashT < 1 ? 1 - flashT : 0;
  const dying = s.dying ?? 0;
  const alive = 1 - dying;
  const hue = s.hue;
  const segs = Math.max(14, Math.min(56, Math.round(len / 10)));

  const xs = new Float32Array(segs + 1);
  const ys = new Float32Array(segs + 1);
  const jitterAmp = e > 0.12 ? e * 5 : 0;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    let d = s.displacement(t, now);
    if (jitterAmp && i > 0 && i < segs) d += (Math.random() - 0.5) * jitterAmp * Math.sin(Math.PI * t) * 2;
    if (dying) d += (Math.random() - 0.5) * 14 * dying * Math.sin(Math.PI * t);
    xs[i] = a.x + (b.x - a.x) * t + nx * d;
    ys[i] = a.y + (b.y - a.y) * t + ny * d;
  }

  const path = () => {
    ctx.beginPath();
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 1; i <= segs; i++) ctx.lineTo(xs[i], ys[i]);
  };

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";

  // Geniş hale
  path();
  ctx.strokeStyle = `hsla(${hue}, 100%, 60%, ${(0.05 + 0.22 * e + 0.14 * prox) * alive})`;
  ctx.lineWidth = 9 + 18 * e + 8 * prox;
  ctx.stroke();
  if (s.ready > 0.02) {
    path();
    ctx.strokeStyle = `hsla(${hue}, 100%, 88%, ${0.5 * s.ready * alive})`;
    ctx.lineWidth = 7 + 5 * s.ready;
    ctx.stroke();
  }
  if (flash > 0) {
    path();
    ctx.strokeStyle = `hsla(${s.flashHue}, 100%, 62%, ${0.55 * flash * alive})`;
    ctx.lineWidth = 22 * flash + 6;
    ctx.stroke();
  }
  // Orta katman
  path();
  ctx.strokeStyle = `hsla(${hue}, 100%, 66%, ${(0.14 + 0.42 * e) * alive})`;
  ctx.lineWidth = 3.5 + 6 * e;
  ctx.stroke();
  // Çekirdek
  path();
  // Renk kodlu tellerde (eğitim) çekirdek de renkli olsun: şeritteki notayla eşleşsin.
  const coreSat = s.hueOverride !== null ? 85 : 30 + 70 * e;
  const coreLight = s.hueOverride !== null ? 74 + 8 * prox : 93 - 8 * e;
  ctx.strokeStyle = `hsla(${hue}, ${coreSat}%, ${coreLight}%, ${0.95 * alive})`;
  ctx.lineWidth = (s.hueOverride !== null ? 3 : 2) + 0.8 * e;
  ctx.stroke();

  ctx.globalCompositeOperation = "source-over";

  // Cetvel çentikleri (referans videodaki gibi).
  const step = 16;
  const ticks = opts.ticks === false ? 0 : Math.floor(len / step);
  ctx.strokeStyle = `rgba(255,255,255,${0.32 * alive})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = 1; k < ticks; k++) {
    const t = (k * step) / len;
    const i = Math.min(segs, Math.round(t * segs));
    const L = k % 5 === 0 ? 6 : 3;
    ctx.moveTo(xs[i], ys[i]);
    ctx.lineTo(xs[i] + nx * L, ys[i] + ny * L);
  }
  ctx.stroke();

  // Uç kapakları
  for (const p of [a, b]) {
    ctx.strokeStyle = `rgba(255,255,255,${0.9 * alive})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x + nx * 8, p.y + ny * 8);
    ctx.lineTo(p.x - nx * 8, p.y - ny * 8);
    ctx.stroke();
    ctx.fillStyle = `hsla(${hue}, 100%, 85%, ${alive})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  if (s.label) {
    const low = a.y > b.y ? a : b;
    drawLabel(ctx, low.x, low.y + 22, s.label, hue, alive * (0.7 + 0.3 * Math.max(prox, e)));
  } else if (opts.showNote || opts.hover) {
    const mx = (a.x + b.x) / 2 - nx * 16;
    const my = (a.y + b.y) / 2 - ny * 16;
    drawLabel(ctx, mx, my, noteName(s.midi), hue, alive * (opts.hover ? 1 : 0.75));
  }
  ctx.restore();
}

export function drawLabel(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, hue: number, alpha = 1): void {
  ctx.save();
  ctx.font = "600 13px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif";
  const w = ctx.measureText(text).width + 14;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(8, 10, 24, 0.62)";
  roundRect(ctx, x - w / 2, y - 11, w, 22, 11);
  ctx.fill();
  ctx.strokeStyle = `hsla(${hue}, 100%, 70%, 0.7)`;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** İki çimdik arasındaki tel önizlemesi: kesikli çizgi + elektrik arkı. */
export function drawPreview(
  ctx: CanvasRenderingContext2D,
  p1: Point,
  p2: Point,
  now: number,
  label: string | null,
  hue: number,
  valid: boolean,
): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.setLineDash([7, 7]);
  ctx.lineDashOffset = -now / 25;
  ctx.strokeStyle = valid ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.4)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.stroke();
  ctx.setLineDash([]);

  if (valid) {
    ctx.globalCompositeOperation = "lighter";
    for (let k = 0; k < 2; k++) {
      const pts = lightning(p1, p2, 6, Math.min(22, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.025));
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = `hsla(${hue + k * 40}, 100%, 72%, 0.35)`;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = `hsla(${hue + k * 40}, 100%, 92%, 0.6)`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
  }

  for (const p of [p1, p2]) {
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  if (label) drawLabel(ctx, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2 - 22, label, hue, valid ? 1 : 0.6);
  ctx.restore();
}

/** Orta nokta kaydırmalı şimşek yolu. */
function lightning(a: Point, b: Point, depth: number, amp: number): Point[] {
  let pts: Point[] = [a, b];
  let disp = amp;
  for (let d = 0; d < depth; d++) {
    const next: Point[] = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const l = Math.hypot(dx, dy) || 1;
      const off = (Math.random() - 0.5) * 2 * disp;
      next.push({ x: (p.x + q.x) / 2 + (-dy / l) * off, y: (p.y + q.y) / 2 + (dx / l) * off });
      next.push(q);
    }
    pts = next;
    disp *= 0.55;
  }
  return pts;
}

export function drawHand(ctx: CanvasRenderingContext2D, hand: TrackedHand, showSkeleton: boolean, engaged: boolean): void {
  const pts = hand.pts;
  if (pts.length < 21) return;
  const alpha = hand.visible ? 1 : 0.35;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (showSkeleton) {
    ctx.strokeStyle = "rgba(74, 222, 128, 0.9)";
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const [i, j] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[j].x, pts[j].y);
    }
    ctx.stroke();
    ctx.fillStyle = "rgba(244, 63, 94, 0.95)";
    for (let i = 0; i < 21; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, i % 4 === 0 && i > 0 ? 3.6 : 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // İskelet kapalıyken yalnızca parmak uçları (nerede olduğunu görmek için).
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (const i of [4, 8, 12, 16, 20]) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Çimdik halkası: ne kadar kapandığını gösterir.
  const p = hand.pinchPoint;
  const r = 11;
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.stroke();
  if (hand.pinching || engaged) {
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.95)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
  } else if (hand.pinchStrength > 0.05) {
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hand.pinchStrength);
    ctx.stroke();
  }
  ctx.restore();
}

/** Tutulabilir uç vurgusu. */
export function drawGrabHint(ctx: CanvasRenderingContext2D, p: Point, now: number, hue: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(now / 140);
  ctx.save();
  ctx.strokeStyle = `hsla(${hue}, 100%, 80%, ${0.5 + 0.4 * pulse})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(p.x, p.y, 13 + 4 * pulse, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

// ------------------------------------------------------------ sabit modlar

/** Arp gövdesi: tellerin alt ve üst uçlarını birleştiren ince ışık kemerleri. */
export function drawHarpFrame(ctx: CanvasRenderingContext2D, strings: HarpString[], hue: number): void {
  if (strings.length < 2) return;
  const sorted = [...strings].sort((p, q) => p.a.x - q.a.x);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";
  for (const pick of ["top", "bottom"] as const) {
    const pts = sorted.map((s) => (pick === "top" ? (s.a.y < s.b.y ? s.a : s.b) : s.a.y < s.b.y ? s.b : s.a));
    const first = pts[0];
    const last = pts[pts.length - 1];
    const pad = (last.x - first.x) / (pts.length - 1) / 2;
    ctx.beginPath();
    ctx.moveTo(first.x - pad, first.y);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(last.x + pad, last.y);
    for (const [w, a] of [
      [10, 0.06],
      [3, 0.18],
      [1.2, 0.5],
    ] as const) {
      ctx.strokeStyle = `hsla(${hue}, 90%, 70%, ${a})`;
      ctx.lineWidth = w;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export interface PadBox {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  hue: number;
  active: boolean;
  /** 0..1 — parmak üzerinde bekliyor */
  hover: number;
  /** Seçildiği an (parlama) */
  pulseAt: number;
}

/** Akor modunun sol taraftaki akor kutuları. */
export function drawPads(ctx: CanvasRenderingContext2D, pads: PadBox[], now: number): void {
  ctx.save();
  for (const p of pads) {
    const pulseT = (now - p.pulseAt) / 500;
    const pulse = pulseT >= 0 && pulseT < 1 ? 1 - pulseT : 0;
    roundRect(ctx, p.x, p.y, p.w, p.h, Math.min(18, p.h / 3));
    ctx.fillStyle = p.active
      ? `hsla(${p.hue}, 85%, 55%, ${0.42 + 0.3 * pulse})`
      : `rgba(8, 10, 24, ${0.42 + 0.18 * p.hover})`;
    ctx.fill();
    ctx.lineWidth = p.active ? 2.5 : 1.2 + p.hover * 1.5;
    ctx.strokeStyle = p.active ? `hsla(${p.hue}, 100%, 82%, 0.95)` : `hsla(${p.hue}, 90%, 72%, ${0.35 + 0.5 * p.hover})`;
    ctx.stroke();
    if (pulse > 0) {
      ctx.globalCompositeOperation = "lighter";
      roundRect(ctx, p.x - 6 * pulse, p.y - 6 * pulse, p.w + 12 * pulse, p.h + 12 * pulse, Math.min(22, p.h / 3));
      ctx.strokeStyle = `hsla(${p.hue}, 100%, 75%, ${0.6 * pulse})`;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `700 ${Math.round(Math.min(26, p.h * 0.36))}px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillText(p.label, p.x + p.w / 2, p.y + p.h / 2 + 1);
  }
  ctx.restore();
}

/** Eğitim modunda çalınacak tel: nabız gibi atan halka + ok. */
export function drawTarget(ctx: CanvasRenderingContext2D, s: HarpString, now: number, strength: number): void {
  const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
  const pulse = 0.5 + 0.5 * Math.sin(now / 160);
  const hue = s.hue;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  // Telin tamamı boyunca geniş vurgu
  ctx.beginPath();
  ctx.moveTo(s.a.x, s.a.y);
  ctx.lineTo(s.b.x, s.b.y);
  ctx.strokeStyle = `hsla(${hue}, 100%, 65%, ${(0.16 + 0.16 * pulse) * strength})`;
  ctx.lineWidth = 34 + 10 * pulse;
  ctx.stroke();
  ctx.globalCompositeOperation = "source-over";
  if (strength > 0.6) {
    // İki yanda "buradan geç" okları
    const r = 26 + 6 * pulse;
    ctx.strokeStyle = `hsla(${hue}, 100%, 85%, ${0.65 + 0.3 * pulse})`;
    ctx.lineWidth = 3;
    for (const side of [-1, 1]) {
      const x = mid.x + side * (r + 10);
      ctx.beginPath();
      ctx.moveTo(x + side * 8, mid.y - 9);
      ctx.lineTo(x, mid.y);
      ctx.lineTo(x + side * 8, mid.y + 9);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(mid.x, mid.y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export interface LaneNote {
  label: string;
  hue: number;
  state: "done" | "current" | "next";
}

/** Eğitim modunda üstte sıradaki notaları gösteren şerit. */
export function drawLane(ctx: CanvasRenderingContext2D, notes: LaneNote[], cx: number, y: number, now: number, maxWidth: number): void {
  if (!notes.length) return;
  const gap = 8;
  const size = (i: number) => (notes[i].state === "current" ? 50 : 36);
  let total = 0;
  for (let i = 0; i < notes.length; i++) total += size(i) + (i ? gap : 0);
  const scale = Math.min(1, maxWidth / total);
  let x = cx - (total * scale) / 2;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  notes.forEach((n, i) => {
    const d = size(i) * scale;
    const r = d / 2;
    const px = x + r;
    x += d + gap * scale;
    const pulse = n.state === "current" ? 0.5 + 0.5 * Math.sin(now / 160) : 0;
    ctx.globalAlpha = n.state === "done" ? 0.35 : n.state === "next" ? Math.max(0.35, 0.9 - (i - 2) * 0.1) : 1;
    ctx.beginPath();
    ctx.arc(px, y, r, 0, Math.PI * 2);
    ctx.fillStyle = n.state === "current" ? `hsla(${n.hue}, 90%, 55%, 0.95)` : `hsla(${n.hue}, 70%, 35%, 0.8)`;
    ctx.fill();
    ctx.lineWidth = n.state === "current" ? 3 + 2 * pulse : 1.5;
    ctx.strokeStyle = `hsla(${n.hue}, 100%, 82%, 0.95)`;
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = `700 ${Math.round((n.state === "current" ? 15 : 12) * Math.max(0.8, scale))}px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif`;
    ctx.fillText(n.state === "done" ? "✓" : n.label, px, y + 1);
  });
  ctx.restore();
}

/** Nişan halkası: dolan yay = bekleme, tam halka = tel çalmaya hazır. */
export function drawAim(ctx: CanvasRenderingContext2D, p: Point, progress: number, armed: boolean, hue: number, now: number): void {
  ctx.save();
  ctx.lineCap = "round";
  const r = armed ? 15 + 2 * Math.sin(now / 90) : 15;
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(255,255,255,0.25)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = armed ? `hsla(${hue}, 100%, 80%, 0.95)` : "rgba(255,255,255,0.9)";
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, progress));
  ctx.stroke();
  if (armed) {
    ctx.fillStyle = `hsla(${hue}, 100%, 85%, 0.9)`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Derinlik imleci (işaret parmağı ucunda): halka el öne itildikçe dolar.
 * İçerideyken dolu ve parlak: parmak tellerin içinde, geçtiği tel çalar.
 */
export function drawDepthCursor(ctx: CanvasRenderingContext2D, p: Point, progress: number, inside: boolean, now: number): void {
  ctx.save();
  ctx.lineCap = "round";
  if (inside) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 110);
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = `rgba(120, 230, 255, ${0.22 + 0.1 * pulse})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = "rgba(160, 240, 255, 0.95)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const r = 22 - 8 * progress;
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,0.3)";
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    if (progress > 0.02) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = `rgba(160, 240, 255, ${0.5 + 0.4 * progress})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * progress);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export interface RulerMark {
  /** 0 (üst/yakın) .. 1 (alt/uzak) */
  pos: number;
  hue: number;
  label: string;
  active: boolean;
}

/**
 * 3B Arp derinlik göstergesi: dikey çubuk, her tel için bir durak (üst =
 * yakın, alt = uzak) ve elin şu anki derinliğini gösteren işaretçi.
 */
export function drawDepthRuler(
  ctx: CanvasRenderingContext2D,
  x: number,
  top: number,
  bottom: number,
  marks: RulerMark[],
  cursors: { pos: number; hue: number }[],
  now: number,
): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.stroke();
  ctx.font = "600 11px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif";
  ctx.textAlign = "center";
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.fillText("YAKIN", x, top - 14);
  ctx.fillText("UZAK", x, bottom + 20);
  for (const m of marks) {
    const y = top + (bottom - top) * m.pos;
    ctx.fillStyle = m.active ? `hsla(${m.hue}, 100%, 70%, 1)` : `hsla(${m.hue}, 70%, 55%, 0.55)`;
    ctx.beginPath();
    ctx.arc(x, y, m.active ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.textAlign = "right";
    ctx.fillStyle = m.active ? "#fff" : "rgba(255,255,255,0.55)";
    ctx.fillText(m.label, x - 14, y + 4);
  }
  const pulse = 0.5 + 0.5 * Math.sin(now / 120);
  for (const c of cursors) {
    const y = top + (bottom - top) * Math.max(-0.08, Math.min(1.08, c.pos));
    ctx.fillStyle = `hsla(${c.hue}, 100%, 75%, 0.95)`;
    ctx.beginPath();
    ctx.moveTo(x + 10, y);
    ctx.lineTo(x + 22, y - 8);
    ctx.lineTo(x + 22, y + 8);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.4 * pulse})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

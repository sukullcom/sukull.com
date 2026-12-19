"use client";

/**
 * Air Harp ve Air Piano'nun ortak arayüz parçaları: araç düğmeleri, başlatma
 * ve hata ekranları, ayar bileşenleri, kayıt/indirme yardımcıları.
 */

import Link from "next/link";
import { Loader2, RefreshCw, VideoOff } from "lucide-react";
import { describeError, type ErrorKind } from "./errors";

export type StartStep = "camera" | "model";

export function pickRecorderMime(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const candidates: [string, string][] = [
    ["video/mp4;codecs=avc1,mp4a.40.2", "mp4"],
    ["video/mp4", "mp4"],
    ["video/webm;codecs=vp9,opus", "webm"],
    ["video/webm;codecs=vp8,opus", "webm"],
    ["video/webm", "webm"],
  ];
  for (const [mime, ext] of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  }
  return null;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function formatTime(s: number): string {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function IconLink({ href, label, children }: { href: string; label: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 items-center justify-center rounded-full bg-black/40 backdrop-blur-md transition hover:bg-black/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
    >
      {children}
    </Link>
  );
}

export function ToolButton({
  label,
  onClick,
  disabled,
  active,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`flex h-10 w-10 items-center justify-center rounded-xl transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-35 ${
        active ? "bg-white/25" : "hover:bg-white/15"
      }`}
    >
      {children}
    </button>
  );
}

export function Divider() {
  return <span className="mx-0.5 hidden h-6 w-px bg-white/20 sm:block" />;
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-white/[0.06] px-2 py-2.5">
      <div className="text-lg font-bold tabular-nums">{value}</div>
      <div className="text-xs text-white/50">{label}</div>
    </div>
  );
}

export function StartingScreen({ step, progress }: { step: StartStep; progress: number }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-5 px-6 text-center">
      <Loader2 className="h-10 w-10 animate-spin text-cyan-300" />
      {step === "camera" ? (
        <>
          <p className="text-xl font-semibold">Kamera izni bekleniyor</p>
          <p className="max-w-sm text-white/65">Tarayıcının açtığı pencerede “İzin ver”e bas.</p>
        </>
      ) : (
        <>
          <p className="text-xl font-semibold">El takibi hazırlanıyor</p>
          <div className="h-2 w-64 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-cyan-400 transition-[width] duration-300"
              style={{ width: `${Math.max(8, Math.round(progress * 100))}%` }}
            />
          </div>
          <p className="text-sm text-white/50">İlk açılışta birkaç saniye sürebilir.</p>
        </>
      )}
    </div>
  );
}

export function ErrorScreen({
  kind,
  onRetry,
  app,
  backHref = "/games",
  backLabel = "Oyunlara dön",
}: {
  kind: ErrorKind;
  onRetry: () => void;
  app?: string;
  backHref?: string;
  backLabel?: string;
}) {
  const info = describeError(kind, app);
  return (
    <div className="absolute inset-0 flex items-center justify-center overflow-y-auto px-5 py-10">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.05] p-7 text-center shadow-2xl backdrop-blur">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-500/15">
          <VideoOff className="h-7 w-7 text-red-300" />
        </div>
        <h2 className="text-2xl font-bold">{info.title}</h2>
        <p className="mt-3 text-white/70">{info.body}</p>
        {info.steps && (
          <ol className="mt-5 space-y-2 text-left text-sm text-white/80">
            {info.steps.map((s, i) => (
              <li key={s} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-bold">
                  {i + 1}
                </span>
                <span className="pt-0.5">{s}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-7 flex flex-col gap-2 sm:flex-row sm:justify-center">
          {info.retry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-white px-6 py-3 font-semibold text-black transition hover:bg-white/90"
            >
              <RefreshCw className="h-4 w-4" /> Tekrar dene
            </button>
          )}
          <Link
            href={backHref}
            className="inline-flex items-center justify-center gap-2 rounded-full bg-white/10 px-6 py-3 font-semibold transition hover:bg-white/20"
          >
            {backLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function Shortcut({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-center gap-2">
      <kbd className="min-w-[3.25rem] rounded-md border border-white/20 bg-white/10 px-1.5 py-0.5 text-center text-xs font-semibold text-white">{k}</kbd>
      {v}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`rounded-lg px-2 py-1.5 text-sm transition ${value === o.value ? "bg-white text-black" : "bg-white/10 hover:bg-white/20"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mb-3">
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-white/50">{label}</div>
      {children}
    </div>
  );
}

export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg px-1 py-1.5 text-sm hover:bg-white/5">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? "bg-cyan-500" : "bg-white/20"}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? "left-[1.375rem]" : "left-0.5"}`} />
      </button>
    </label>
  );
}

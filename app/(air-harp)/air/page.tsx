import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Music2, Piano } from "lucide-react";

export const metadata: Metadata = {
  title: "Sukull Air — Havada Piyano ve Arp Çal",
  description:
    "Hesap gerekmeden kameranla havada piyano (Air Piano) ya da arp (Air Harp) çal.",
};

export default function AirHubPage() {
  return (
    <main className="relative flex min-h-dvh w-full items-center justify-center overflow-hidden bg-[#05060f] px-5 py-14 text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(56,189,248,0.14),transparent_55%),radial-gradient(ellipse_at_bottom,rgba(217,70,239,0.12),transparent_55%)]"
      />

      <div className="relative mx-auto flex w-full max-w-xl flex-col items-center text-center">
        <Link
          href="/"
          className="mb-3 text-xs font-semibold uppercase tracking-[0.28em] text-cyan-300/80 transition hover:text-cyan-200"
        >
          Sukull Lab
        </Link>

        <h1 className="bg-gradient-to-r from-amber-200 via-fuchsia-200 to-cyan-200 bg-clip-text text-4xl font-extrabold tracking-tight text-transparent sm:text-5xl">
          Havada Müzik Çal
        </h1>
        <p className="mt-3 max-w-md text-base text-white/70">
          Hesap gerekmez. Bir enstrüman seç, kameranı aç ve ellerinle çalmaya başla.
        </p>

        <div className="mt-9 grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Tam belge geçişi: /air-piano sayfasının Permissions-Policy: camera=(self) başlığını alması için <a> kullanılır. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/air-piano"
            className="group flex flex-col items-center rounded-3xl border border-white/10 bg-white/[0.05] p-7 transition hover:border-sky-300/40 hover:bg-white/[0.09] focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300"
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300/20 via-rose-400/20 to-sky-400/25 text-sky-200 ring-1 ring-white/15 transition group-hover:scale-105">
              <Piano className="h-8 w-8" />
            </div>
            <h2 className="mt-5 text-2xl font-bold tracking-tight">Air Piano</h2>
            <p className="mt-1.5 text-sm text-white/60">
              Havada parmağını bükerek tuşlara bas.
            </p>
            <span className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition group-hover:bg-sky-100">
              Piyano Aç
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </span>
          </a>

          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/air-harp"
            className="group flex flex-col items-center rounded-3xl border border-white/10 bg-white/[0.05] p-7 transition hover:border-fuchsia-300/40 hover:bg-white/[0.09] focus-visible:outline focus-visible:outline-2 focus-visible:outline-fuchsia-300"
          >
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-300/20 via-fuchsia-400/20 to-cyan-400/25 text-fuchsia-200 ring-1 ring-white/15 transition group-hover:scale-105">
              <Music2 className="h-8 w-8" />
            </div>
            <h2 className="mt-5 text-2xl font-bold tracking-tight">Air Harp</h2>
            <p className="mt-1.5 text-sm text-white/60">
              Havadaki ışık tellerine dokunarak çal.
            </p>
            <span className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition group-hover:bg-fuchsia-100">
              Arp Aç
              <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
            </span>
          </a>
        </div>

        <p className="mt-8 text-xs text-white/45">
          Kamera görüntün yalnızca cihazında işlenir; hiçbir yere gönderilmez.
        </p>
      </div>
    </main>
  );
}

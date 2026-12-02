import type { Metadata } from "next";
import { Bricolage_Grotesque, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { headers } from "next/headers";
import { connection } from "next/server";
import QRCode from "qrcode";
import { Suspense } from "react";
import { CHANNELS, LIVE_RUN, channelPath, normalizeChannel, normalizeRun } from "@/lib/channels";
import { FunnelBoard, type QrChannel } from "./funnel-board";
import "./zive.css";

// Blok 5 projector page: which channel brings players who actually book.
// /zive shows the run "blok5"; /zive?r=test-1 another run; ?qr=1 starts with big QR codes;
// ?tema=tmavy switches to the dark theme; ?kanaly=tiktok,instagram,plakat shows only those channels.
// Totals only, no personal data.

const display = Bricolage_Grotesque({
  subsets: ["latin", "latin-ext"],
  weight: ["500", "700", "800"],
  variable: "--font-display",
});
const body = IBM_Plex_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-body",
});
const mono = IBM_Plex_Mono({
  subsets: ["latin", "latin-ext"],
  weight: ["500", "600"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "Závod kanálů · Kurtík",
  robots: { index: false, follow: false },
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function LivePage({ searchParams }: PageProps<"/zive">) {
  return (
    <div className={`zive-screen ${display.variable} ${body.variable} ${mono.variable}`}>
      <Suspense fallback={<p className="zive-loading">Načítám závod kanálů…</p>}>
        <LiveContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function LiveContent({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { r, qr, tema, kanaly } = await searchParams;
  const run = normalizeRun(r) ?? LIVE_RUN;
  const picked = typeof kanaly === "string" ? kanaly.split(",").map((id) => normalizeChannel(id)) : [];
  const selected = CHANNELS.filter((channel) => picked.includes(channel.id));

  // QR codes point to the address this page was opened on (kurtik.vercel.app in class).
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "kurtik.vercel.app";
  const protocol =
    requestHeaders.get("x-forwarded-proto") ??
    (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");

  const channels: QrChannel[] = await Promise.all(
    (selected.length > 0 ? selected : CHANNELS).map(async (channel) => {
      const path = channelPath(channel.id, run);
      const url = `${protocol}://${host}${path}`;
      return {
        id: channel.id,
        name: channel.name,
        url,
        label: `${host}${path}`,
        svg: await QRCode.toString(url, {
          type: "svg",
          margin: 4, // white quiet zone of 4 modules (QR standard), part of the SVG itself
          errorCorrectionLevel: "M",
          color: { dark: "#15211B", light: "#FFFFFF" },
        }),
      };
    }),
  );

  return <FunnelBoard run={run} channels={channels} startWithQr={qr === "1"} dark={tema === "tmavy"} />;
}

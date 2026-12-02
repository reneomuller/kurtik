import { connection, type NextRequest } from "next/server";
import { isDemoMode } from "@/lib/bookings";
import { LIVE_RUN, normalizeRun } from "@/lib/channels";
import { getFunnel, getRuns } from "@/lib/events";

// Blok 5: totals for the projector page /zive, e.g. /api/trychtyr?r=blok5.
// Only counts per channel and step, never single visits.
export async function GET(request: NextRequest) {
  await connection();
  const run = normalizeRun(request.nextUrl.searchParams.get("r")) ?? LIVE_RUN;
  try {
    const [rows, runs] = await Promise.all([getFunnel(run), getRuns()]);
    return Response.json(
      { run, rows, runs, demo: isDemoMode(), at: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ error: "unavailable" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}

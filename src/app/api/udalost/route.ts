import { parseEvent, recordEvent } from "@/lib/events";

// Blok 5: one step of one visit (sent by track() in src/lib/tracking.ts). Totals are on /zive.
// Body: {"run":"blok5","channel":"tiktok","medium":null,"session":"<random uuid>","step":"navsteva"}
const MAX_BODY_LENGTH = 1000;

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_BODY_LENGTH) return new Response(null, { status: 413 });

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }
  const event = parseEvent(body);
  if (!event) return new Response(null, { status: 400 });

  const result = await recordEvent(event);
  return new Response(null, { status: result === "saved" ? 204 : 500 });
}

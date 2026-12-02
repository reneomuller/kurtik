// Blok 5: which channel brought the visitor, and how far they got.
// Link shape: https://kurtik.vercel.app/?k=tiktok&r=blok5
//   k = channel (standard utm_source works too), r = run (utm_campaign works too).
// Used on the server and in the browser, so nothing here reads env variables or the database.

// Channels with a QR code on /zive and a poster. Add a channel here and it gets its own QR.
export const CHANNELS = [
  { id: 'tiktok', name: 'TikTok' },
  { id: 'instagram', name: 'Instagram' },
  { id: 'plakat', name: 'Plakát v klubu' },
  { id: 'kamarad', name: 'Doporučení od kamaráda' },
] as const;

// Visitors whose link has no channel.
export const DIRECT_CHANNEL = { id: 'primo', name: 'Přímo (bez kanálu)' } as const;

// Run for visitors whose link has no ?r= (random visitors never mix with the class).
export const DEFAULT_RUN = 'web';
// Run that /zive shows when its address has no ?r=.
export const LIVE_RUN = 'blok5';

export const FUNNEL_STEPS = [
  { id: 'navsteva', name: 'Návštěva' },
  { id: 'vyber_terminu', name: 'Výběr termínu' },
  { id: 'formular', name: 'Formulář' },
  { id: 'rezervace', name: 'Rezervace' },
] as const;

// Fake door: the "Chcete Kurtík i na padel?" button only counts interest.
export const INTEREST_STEP = 'zajem_padel';

export type FunnelStep = (typeof FUNNEL_STEPS)[number]['id'];
export type Step = FunnelStep | typeof INTEREST_STEP;

// Same rules as the checks on the kurtik_events table (supabase/blok5-kanaly.sql).
const RUN_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const CHANNEL_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function isStep(value: unknown): value is Step {
  return value === INTEREST_STEP || FUNNEL_STEPS.some((step) => step.id === value);
}

export function isRun(value: unknown): value is string {
  return typeof value === 'string' && RUN_PATTERN.test(value);
}

export function isChannel(value: unknown): value is string {
  return typeof value === 'string' && CHANNEL_PATTERN.test(value);
}

// 'TikTok' → 'tiktok', 'Plakát v klubu' → 'plakat-v-klubu', 'facebook.com' → 'facebook-com'.
function slug(value: string, allowed: RegExp, maxLength: number): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(allowed, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, maxLength);
}

/** A run label from a link, or null when it's missing or unusable. */
export function normalizeRun(value: string | string[] | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const run = slug(value, /[^a-z0-9-]+/g, 40);
  return isRun(run) ? run : null;
}

/** A channel (or utm_medium) from a link, or null when it's missing or unusable. */
export function normalizeChannel(value: string | string[] | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const channel = slug(value, /[^a-z0-9_-]+/g, 32);
  return isChannel(channel) ? channel : null;
}

export function channelName(id: string): string {
  if (id === DIRECT_CHANNEL.id) return DIRECT_CHANNEL.name;
  return CHANNELS.find((channel) => channel.id === id)?.name ?? id;
}

/** Path of a channel link: '/?k=tiktok&r=blok5' */
export function channelPath(channel: string, run: string): string {
  return `/?k=${encodeURIComponent(channel)}&r=${encodeURIComponent(run)}`;
}

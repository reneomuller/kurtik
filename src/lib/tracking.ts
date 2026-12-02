// Browser only: remembers the channel from the link for this tab and sends steps to /api/udalost.
// Call track() only from effects and event handlers, never while rendering on the server.
// Measuring must never break booking, so every failure here is swallowed.
import {
  DEFAULT_RUN,
  DIRECT_CHANNEL,
  isChannel,
  isRun,
  isStep,
  normalizeChannel,
  normalizeRun,
  type Step,
} from './channels';

// sessionStorage: one tab = one visit. Nothing is stored in cookies, nothing about the person.
const STORAGE_KEY = 'kurtik_kanal';
const SESSION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Visit = {
  run: string;
  channel: string;
  medium: string | null;
  session: string; // random, only links the steps of one visit together
  sent: Step[];
};

// Fallback when the browser refuses sessionStorage (some private modes).
let memoryVisit: Visit | null = null;

// Random version-4 UUID; crypto.randomUUID() is missing on plain-http addresses (phones on a LAN).
function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function readVisit(): Visit | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Visit> | null;
    if (
      stored &&
      isRun(stored.run) &&
      isChannel(stored.channel) &&
      (stored.medium === null || isChannel(stored.medium)) &&
      typeof stored.session === 'string' &&
      SESSION_PATTERN.test(stored.session) &&
      Array.isArray(stored.sent)
    ) {
      return { ...stored, sent: stored.sent.filter(isStep) } as Visit;
    }
  } catch {
    // Unreadable or unavailable storage: fall back to memory.
  }
  return memoryVisit;
}

function saveVisit(visit: Visit): void {
  memoryVisit = visit;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(visit));
  } catch {
    // Memory copy is enough for this page.
  }
}

// The current visit. A link with ?k=/?r= (or utm_*) that differs from the stored one starts a new
// visit, so scanning a second channel's QR in the same tab counts for that channel.
function currentVisit(): Visit {
  const params = new URLSearchParams(window.location.search);
  const channel = normalizeChannel(params.get('k') ?? params.get('utm_source'));
  const run = normalizeRun(params.get('r') ?? params.get('utm_campaign'));
  const medium = normalizeChannel(params.get('utm_medium'));
  const stored = readVisit();

  const fromLink = channel !== null || run !== null;
  const linkRun = run ?? DEFAULT_RUN;
  const linkChannel = channel ?? DIRECT_CHANNEL.id;
  if (stored && (!fromLink || (stored.run === linkRun && stored.channel === linkChannel))) {
    return stored;
  }
  const visit: Visit = {
    run: fromLink ? linkRun : DEFAULT_RUN,
    channel: fromLink ? linkChannel : DIRECT_CHANNEL.id,
    medium: fromLink ? medium : null,
    session: newSessionId(),
    sent: [],
  };
  saveVisit(visit);
  return visit;
}

/** Sends a step once per visit; repeating it (reload, back button) does nothing. */
export function track(step: Step): void {
  try {
    const visit = currentVisit();
    if (visit.sent.includes(step)) return;
    saveVisit({ ...visit, sent: [...visit.sent, step] });

    const body = JSON.stringify({
      run: visit.run,
      channel: visit.channel,
      medium: visit.medium,
      session: visit.session,
      step,
    });
    // sendBeacon survives leaving the page; fetch with keepalive is the fallback.
    const queued = navigator.sendBeacon?.('/api/udalost', new Blob([body], { type: 'application/json' }));
    if (!queued) {
      fetch('/api/udalost', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    }
  } catch {
    // Never let measuring break the page.
  }
}

/** Whether this visit has already sent the step (the padel button shows its thank-you). */
export function hasTracked(step: Step): boolean {
  try {
    return readVisit()?.sent.includes(step) ?? false;
  } catch {
    return false;
  }
}

import { isChannel, isRun, isStep, type Step } from './channels';
import { getSupabase } from './supabase';

// Blok 5: anonymous steps per channel in the kurtik_events table (supabase/blok5-kanaly.sql).
// The public key may only insert them; totals come back through rpc('kurtik_funnel').
// Without Supabase keys (demo mode) the steps live in server memory, like demo bookings.

export type TrackedEvent = {
  run: string;
  channel: string;
  medium: string | null;
  session: string;
  step: Step;
};

const SESSION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A step sent by the browser, or null when anything in it is off. */
export function parseEvent(value: unknown): TrackedEvent | null {
  if (typeof value !== 'object' || value === null) return null;
  const { run, channel, medium, session, step } = value as Record<string, unknown>;
  if (!isRun(run) || !isChannel(channel) || !isStep(step)) return null;
  if (!(medium === null || medium === undefined || isChannel(medium))) return null;
  if (typeof session !== 'string' || !SESSION_PATTERN.test(session)) return null;
  return { run, channel, medium: medium ?? null, session, step };
}

// Postgres unique_violation: this visit already sent this step.
const UNIQUE_VIOLATION = '23505';

export async function recordEvent(event: TrackedEvent): Promise<'saved' | 'failed'> {
  const supabase = getSupabase();
  if (!supabase) {
    const store = demoEvents();
    const seen = store.some(
      (item) => item.run === event.run && item.session === event.session && item.step === event.step,
    );
    if (!seen) store.push({ ...event, at: new Date().toISOString() });
    return 'saved';
  }

  // No .select() after insert: the public role may insert but not read events.
  const { error } = await supabase.from('kurtik_events').insert({
    run: event.run,
    channel: event.channel,
    medium: event.medium,
    session_id: event.session,
    step: event.step,
  });
  if (error && error.code !== UNIQUE_VIOLATION) {
    console.error('Saving event failed, code:', error.code || 'unknown');
    return 'failed';
  }
  return 'saved';
}

export type FunnelRow = { channel: string; step: Step; sessions: number };

/** Visitors per channel and step for one run. Totals only. */
export async function getFunnel(run: string): Promise<FunnelRow[]> {
  const supabase = getSupabase();
  if (!supabase) {
    const sessions = new Map<string, Set<string>>();
    for (const item of demoEvents().filter((event) => event.run === run)) {
      const key = `${item.channel} ${item.step}`;
      sessions.set(key, (sessions.get(key) ?? new Set()).add(item.session));
    }
    return [...sessions].map(([key, set]) => {
      const [channel, step] = key.split(' ');
      return { channel, step: step as Step, sessions: set.size };
    });
  }

  const { data, error } = await supabase.rpc('kurtik_funnel', { p_run: run });
  if (error) {
    console.error('Loading funnel failed, code:', error.code || 'unknown');
    throw new Error('Loading funnel failed');
  }
  return ((data ?? []) as { channel: string; step: string; sessions: number | string }[])
    .filter((row) => isStep(row.step))
    .map((row) => ({ channel: row.channel, step: row.step as Step, sessions: Number(row.sessions) }));
}

export type RunSummary = { run: string; sessions: number; lastEvent: string };

/** The latest runs (name, visitors, last event) for the run picker on /zive. */
export async function getRuns(): Promise<RunSummary[]> {
  const supabase = getSupabase();
  if (!supabase) {
    const runs = new Map<string, { sessions: Set<string>; lastEvent: string }>();
    for (const item of demoEvents()) {
      const run = runs.get(item.run) ?? { sessions: new Set<string>(), lastEvent: item.at };
      run.sessions.add(item.session);
      if (item.at > run.lastEvent) run.lastEvent = item.at;
      runs.set(item.run, run);
    }
    return [...runs]
      .map(([run, value]) => ({ run, sessions: value.sessions.size, lastEvent: value.lastEvent }))
      .sort((a, b) => b.lastEvent.localeCompare(a.lastEvent));
  }

  const { data, error } = await supabase.rpc('kurtik_funnel_runs');
  if (error) {
    console.error('Loading runs failed, code:', error.code || 'unknown');
    throw new Error('Loading runs failed');
  }
  return ((data ?? []) as { run: string; sessions: number | string; last_event: string }[]).map((row) => ({
    run: row.run,
    sessions: Number(row.sessions),
    lastEvent: row.last_event,
  }));
}

// Kept on globalThis so every route shares it and it survives dev reloads.
type DemoEvent = TrackedEvent & { at: string };
const demoStore = globalThis as typeof globalThis & { kurtikDemoEvents?: DemoEvent[] };

function demoEvents(): DemoEvent[] {
  demoStore.kurtikDemoEvents ??= [];
  return demoStore.kurtikDemoEvents;
}

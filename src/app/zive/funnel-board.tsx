"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { FUNNEL_STEPS, INTEREST_STEP, channelName, type FunnelStep, type Step } from "@/lib/channels";

export type QrChannel = { id: string; name: string; url: string; label: string; svg: string };

type FunnelResponse = {
  run: string;
  rows: { channel: string; step: Step; sessions: number }[];
  runs: { run: string; sessions: number; lastEvent: string }[];
  demo: boolean;
  at: string;
};

type ChannelStats = {
  id: string;
  name: string;
  steps: Record<FunnelStep, number>;
  interest: number;
  conversion: number | null; // bookings / visits
  interval: [number, number] | null; // 95% Wilson interval of the conversion
};

const REFRESH_MS = 2000;

// The board is designed for 1920 × 1080. On any landscape screen (a 1280 × 720 projector, a laptop,
// the deck's iframe) it is laid out at that size and scaled to fit, so nothing falls below the fold
// and everything keeps its proportions. Phones and narrow windows get the normal scrolling layout.
const DESIGN_WIDTH = 1920;
const DESIGN_HEIGHT = 1080;

function subscribeToResize(onChange: () => void) {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function viewportKey(): string {
  return `${window.innerWidth}x${window.innerHeight}`;
}

type Fit = { scale: number; width: number; top: number };

function fitFor(key: string): Fit | null {
  const [width, height] = key.split("x").map(Number);
  if (!width || !height || width < 1000 || width < height * 1.2) return null;
  const scale = Math.min(width / DESIGN_WIDTH, height / DESIGN_HEIGHT);
  return { scale, width: width / scale, top: (height - DESIGN_HEIGHT * scale) / 2 };
}

const percentFormat = new Intl.NumberFormat("cs-CZ", { style: "percent", maximumFractionDigits: 0 });
const timeFormat = new Intl.DateTimeFormat("cs-CZ", {
  timeZone: "Europe/Prague",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});
const pluralRules = new Intl.PluralRules("cs-CZ");

function percent(value: number): string {
  return percentFormat.format(value);
}

/** 1 rezervace, 3 rezervace, 5 rezervací */
function bookings(count: number): string {
  return `${count} ${pluralRules.select(count) === "other" ? "rezervací" : "rezervace"}`;
}

/** 1 člověk, 3 lidé, 5 lidí */
function people(count: number): string {
  const category = pluralRules.select(count);
  return `${count} ${category === "one" ? "člověk" : category === "few" ? "lidé" : "lidí"}`;
}

/** [0.16, 0.75] → '16–75 %' */
function percentRange([low, high]: [number, number]): string {
  return `${Math.round(low * 100)}–${percent(high)}`;
}

/** after "na": 1 návštěvu, 3 návštěvy, 5 návštěv */
function visitsAfterNa(count: number): string {
  const category = pluralRules.select(count);
  return `${count} ${category === "one" ? "návštěvu" : category === "few" ? "návštěvy" : "návštěv"}`;
}

/** 1 zájemce, 3 zájemci, 5 zájemců */
function interested(count: number): string {
  const category = pluralRules.select(count);
  return `${count} ${category === "one" ? "zájemce" : category === "few" ? "zájemci" : "zájemců"}`;
}

// Wilson score interval: where the true conversion probably is, given so few visitors.
function wilson(successes: number, trials: number): [number, number] | null {
  if (trials === 0) return null;
  const z = 1.96;
  const p = successes / trials;
  const denominator = 1 + (z * z) / trials;
  const center = (p + (z * z) / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) / denominator;
  return [Math.max(0, center - half), Math.min(1, center + half)];
}

function buildStats(rows: FunnelResponse["rows"], channelIds: string[]): ChannelStats[] {
  const ids = [...channelIds];
  for (const row of rows) if (!ids.includes(row.channel)) ids.push(row.channel);

  return ids.map((id) => {
    const count = (step: Step) => rows.find((row) => row.channel === id && row.step === step)?.sessions ?? 0;
    const steps = Object.fromEntries(FUNNEL_STEPS.map((step) => [step.id, count(step.id)])) as Record<
      FunnelStep,
      number
    >;
    const visits = steps.navsteva;
    return {
      id,
      name: channelName(id),
      steps,
      interest: count(INTEREST_STEP),
      conversion: visits > 0 ? Math.min(1, steps.rezervace / visits) : null,
      interval: wilson(Math.min(steps.rezervace, visits), visits),
    };
  });
}

// Most bookings wins; on a tie the higher conversion; still tied = nobody leads.
function findLeader(stats: ChannelStats[]): { leader: ChannelStats | null; tied: ChannelStats[] } {
  const ranked = stats
    .filter((channel) => channel.steps.rezervace > 0)
    .sort((a, b) => b.steps.rezervace - a.steps.rezervace || (b.conversion ?? 0) - (a.conversion ?? 0));
  if (ranked.length === 0) return { leader: null, tied: [] };
  const [first] = ranked;
  const tied = ranked.filter(
    (channel) => channel.steps.rezervace === first.steps.rezervace && channel.conversion === first.conversion,
  );
  return tied.length > 1 ? { leader: null, tied } : { leader: first, tied: [] };
}

export function FunnelBoard({
  run,
  channels,
  startWithQr,
  dark,
}: {
  run: string;
  channels: QrChannel[];
  startWithQr: boolean;
  dark: boolean;
}) {
  const router = useRouter();
  const fit = fitFor(useSyncExternalStore(subscribeToResize, viewportKey, () => ""));
  const [data, setData] = useState<FunnelResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [bigQr, setBigQr] = useState(startWithQr);

  // Poll the totals every 2 s while the tab is visible.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      if (!document.hidden) {
        try {
          const response = await fetch(`/api/trychtyr?r=${encodeURIComponent(run)}`, { cache: "no-store" });
          if (!response.ok) throw new Error(String(response.status));
          const json = (await response.json()) as FunnelResponse;
          if (!stopped) {
            setData(json);
            setOffline(false);
          }
        } catch {
          if (!stopped) setOffline(true);
        }
      }
      if (!stopped) timer = setTimeout(load, REFRESH_MS);
    }
    load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [run]);

  // Q toggles the big QR codes (for the scanning minute).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "q" || event.key === "Q") setBigQr((value) => !value);
      if (event.key === "Escape") setBigQr(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Channels with a QR code always have a row; any other channel only once it has visitors.
  const stats = buildStats(
    data?.rows ?? [],
    channels.map((channel) => channel.id),
  );
  const shown = stats.filter(
    (channel) => channels.some((known) => known.id === channel.id) || channel.steps.navsteva > 0,
  );
  const { leader, tied } = findLeader(shown);
  const totalVisits = shown.reduce((sum, channel) => sum + channel.steps.navsteva, 0);
  const totalBookings = shown.reduce((sum, channel) => sum + channel.steps.rezervace, 0);
  const totalInterest = stats.reduce((sum, channel) => sum + channel.interest, 0);
  const maxVisits = Math.max(1, ...shown.map((channel) => channel.steps.navsteva));

  let headline = "Naskenujte QR svého kanálu";
  let subline = "Každá řada třídy má jeden kanál. Otevřete Kurtík a zarezervujte si kurt.";
  if (leader) {
    headline = `Vede ${leader.name}`;
    subline = `Konverze ${percent(leader.conversion ?? 0)}: ${bookings(leader.steps.rezervace)} na ${visitsAfterNa(leader.steps.navsteva)}.`;
  } else if (tied.length > 1) {
    headline = "Zatím nerozhodně";
    subline = `${tied.map((channel) => channel.name).join(", ")}: shodně ${bookings(tied[0].steps.rezervace)}.`;
  } else if (totalVisits > 0) {
    headline = "Kdo zarezervuje první?";
    subline = `Zatím ${people(totalVisits)} na webu, žádná rezervace.`;
  }

  // The small-n warning uses the leader's (or the busiest channel's) own numbers.
  const example =
    leader ??
    [...shown]
      .sort((a, b) => b.steps.navsteva - a.steps.navsteva)
      .find((channel) => channel.steps.navsteva > 0);

  const runs = data?.runs ?? [];
  const runOptions = runs.some((item) => item.run === run)
    ? runs
    : [{ run, sessions: 0, lastEvent: "" }, ...runs];

  return (
    <div
      className={fit ? "zive-board zive-fit" : "zive-board"}
      data-theme={dark ? "dark" : "light"}
      data-size={shown.length > 4 ? "many" : undefined}
      style={
        fit
          ? {
              width: fit.width,
              height: DESIGN_HEIGHT,
              transform: `translateY(${fit.top}px) scale(${fit.scale})`,
            }
          : undefined
      }
    >
      <header className="zive-top">
        <div>
          <p className="zive-kicker">Kurtík · závod kanálů</p>
          <h1 className="zive-headline">{headline}</h1>
          <p className="zive-subline">{subline}</p>
        </div>
        <div className="zive-status">
          <p className={offline ? "zive-pill-warn" : "zive-pill"}>
            <span aria-hidden="true" className={offline ? "zive-dot-warn" : "zive-dot"} />
            {offline ? "Spojení vypadlo, zkouším znovu" : "Živě"}
          </p>
          <p className="zive-totals">
            <strong>{people(totalVisits)}</strong> · {bookings(totalBookings)}
          </p>
          <p className="zive-run-label">
            běh <code>{run}</code>
            {data?.demo && <span className="zive-demo"> · ukázkový režim (bez databáze)</span>}
          </p>
        </div>
      </header>

      <main className="zive-main">
        <div className="zive-left">
          <section className="zive-funnel" aria-label="Trychtýř po kanálech">
            <div className="zive-funnel-head" aria-hidden="true">
              <span>Kanál</span>
              {FUNNEL_STEPS.map((step, index) => (
                <span key={step.id}>
                  <small>{index + 1}</small> {step.name}
                </span>
              ))}
              <span>Konverze</span>
              <span className="zive-head-interest">Zájem o padel</span>
            </div>

            {shown.map((channel) => {
              const isLeader = leader?.id === channel.id;
              return (
                <div key={channel.id} className={isLeader ? "zive-row-leader" : "zive-row"}>
                  <div className="zive-channel">
                    <span className="zive-channel-name">{channel.name}</span>
                    <span className="zive-channel-code">k={channel.id}</span>
                    {isLeader && <span className="zive-badge">Vede</span>}
                  </div>
                  {FUNNEL_STEPS.map((step, index) => {
                    const value = channel.steps[step.id];
                    const visits = channel.steps.navsteva;
                    return (
                      <div key={step.id} className="zive-cell">
                        <span className="zive-number" key={value}>
                          {value}
                        </span>
                        <span className="zive-track" aria-hidden="true">
                          <span className="zive-bar" style={{ width: `${(value / maxVisits) * 100}%` }} />
                        </span>
                        <span className="zive-share">
                          {index === 0
                            ? "\u00a0"
                            : visits > 0
                              ? `${percent(Math.min(1, value / visits))} návštěv`
                              : "–"}
                        </span>
                      </div>
                    );
                  })}
                  <div className="zive-conversion">
                    <span className="zive-conversion-value">
                      {channel.conversion === null ? "–" : percent(channel.conversion)}
                    </span>
                    <span className="zive-share">
                      {channel.interval ? `nejspíš ${percentRange(channel.interval)}` : "zatím bez návštěv"}
                    </span>
                  </div>
                  <div className="zive-interest">
                    <span className="zive-interest-value" key={channel.interest}>
                      {channel.interest}
                    </span>
                    <span className="zive-share">
                      {channel.steps.navsteva > 0
                        ? `${percent(Math.min(1, channel.interest / channel.steps.navsteva))} návštěv`
                        : "\u00a0"}
                    </span>
                  </div>
                </div>
              );
            })}
          </section>
          <section className="zive-cards">
            <div className="zive-card">
              <p className="zive-card-kicker">Falešné dveře: padel</p>
              <p className="zive-card-value">
                {interested(totalInterest)}
                <span>
                  {" "}
                  {totalVisits > 0 ? `· ${percent(Math.min(1, totalInterest / totalVisits))} návštěv` : ""}
                </span>
              </p>
              <p className="zive-card-note">
                Tlačítko jen měří zájem. Padel neexistuje a web to po klepnutí řekne.
              </p>
            </div>
            <div className="zive-card-warn">
              <p className="zive-card-kicker">Pozor na malá čísla</p>
              {example && example.interval && example.conversion !== null ? (
                <p className="zive-card-text">
                  {example.name}: {example.steps.rezervace} z {example.steps.navsteva} je{" "}
                  {percent(example.conversion)}. Při tak malém vzorku může být skutečná konverze kdekoli mezi{" "}
                  <strong>
                    {percent(example.interval[0])} a {percent(example.interval[1])}
                  </strong>
                  .
                </p>
              ) : (
                <p className="zive-card-text">
                  Až přibudou návštěvy, ukážeme, jak moc čísla při malém vzorku kolísají.
                </p>
              )}
              <p className="zive-card-note">„Nejspíš“ = 95% interval spolehlivosti (Wilson).</p>
            </div>
          </section>
        </div>

        <aside className="zive-side">
          <h2 className="zive-side-title">Váš kanál = váš QR</h2>
          <div className="zive-qr-grid">
            {channels.map((channel) => (
              <figure key={channel.id} className="zive-qr-card">
                <div className="zive-qr" dangerouslySetInnerHTML={{ __html: channel.svg }} />
                <figcaption>
                  <span className="zive-qr-name">{channel.name}</span>
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="zive-hint">
            Odkaz nese kanál i běh: <code>{channels[0]?.label}</code>. <code>k</code> = kanál, <code>r</code>{" "}
            = běh; standardní <code>utm_source</code> a <code>utm_campaign</code> fungují stejně.
          </p>
          <button type="button" className="zive-qr-toggle" onClick={() => setBigQr(true)}>
            Zvětšit QR <kbd>Q</kbd>
          </button>
        </aside>
      </main>

      <footer className="zive-footer">
        <span>
          {data ? `Aktualizováno ${timeFormat.format(new Date(data.at))}` : "Načítám…"} · obnovuje se každé 2
          s · pořadí: nejvíc rezervací, při shodě vyšší konverze · žádná jména ani e-maily, jen součty
        </span>
        <label className="zive-run-picker">
          Běh{" "}
          <select
            value={run}
            onChange={(event) => {
              const params = new URLSearchParams(window.location.search);
              params.set("r", event.target.value);
              router.push(`/zive?${params}`);
            }}
          >
            {runOptions.map((item) => (
              <option key={item.run} value={item.run}>
                {item.run} ({people(item.sessions)})
              </option>
            ))}
          </select>
        </label>
      </footer>

      {bigQr && (
        <div className="zive-qr-overlay" role="dialog" aria-label="QR kódy kanálů">
          <h2 className="zive-overlay-title">Naskenujte QR svého kanálu</h2>
          <div
            className="zive-qr-overlay-grid"
            style={{ gridTemplateColumns: `repeat(${channels.length}, minmax(0, 380px))` }}
          >
            {channels.map((channel) => (
              <figure key={channel.id} className="zive-qr-big-card">
                <div className="zive-qr" dangerouslySetInnerHTML={{ __html: channel.svg }} />
                <figcaption>
                  <span className="zive-qr-big-name">{channel.name}</span>
                  <span className="zive-qr-link">{channel.label}</span>
                </figcaption>
              </figure>
            ))}
          </div>
          <button type="button" className="zive-qr-toggle" onClick={() => setBigQr(false)}>
            Zpět na závod <kbd>Q</kbd>
          </button>
        </div>
      )}
    </div>
  );
}

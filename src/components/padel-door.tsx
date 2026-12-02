"use client";

import { useState, useSyncExternalStore } from "react";
import { INTEREST_STEP } from "@/lib/channels";
import { hasTracked, track } from "@/lib/tracking";

// Blok 5 fake door: padel doesn't exist yet. The button only counts interest (zajem_padel)
// and then says so honestly. No name, no e-mail, no promise.
function subscribe() {
  return () => {};
}

export function PadelDoor() {
  // Clicked earlier in this visit (sessionStorage); on the server always "not yet".
  const clickedBefore = useSyncExternalStore(
    subscribe,
    () => hasTracked(INTEREST_STEP),
    () => false,
  );
  const [clicked, setClicked] = useState(false);
  const done = clicked || clickedBefore;

  return (
    <section
      aria-labelledby="padel-title"
      className="mt-6 flex flex-col gap-3 rounded-2xl border border-line bg-card p-4 shadow-card sm:flex-row sm:items-center sm:justify-between sm:p-5"
    >
      <div>
        <h2 id="padel-title" className="font-bold">
          Chcete Kurtík i na padel?
        </h2>
        {done ? (
          <p role="status" className="mt-1 text-green-mid">
            Děkujeme. Padel zatím nenabízíme, teprve zjišťujeme zájem. Podle počtu zájemců se rozhodneme,
            jestli ho přidáme.
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted">Stačí jedno klepnutí, nic dalšího od vás nechceme.</p>
        )}
      </div>
      {!done && (
        <button
          type="button"
          onClick={() => {
            track(INTEREST_STEP);
            setClicked(true);
          }}
          className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border-2 border-green bg-white px-5 font-bold text-green hover:bg-green-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <span aria-hidden="true">👉</span> Dejte vědět
        </button>
      )}
    </section>
  );
}

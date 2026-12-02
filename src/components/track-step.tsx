"use client";

import { useEffect } from "react";
import type { Step } from "@/lib/channels";
import { track } from "@/lib/tracking";

// Blok 5: counts that this visit reached a step (once per visit). Renders nothing.
export function TrackStep({ step }: { step: Step }) {
  useEffect(() => {
    track(step);
  }, [step]);
  return null;
}

"use client";

import type { Mode } from "@/lib/tab-machine";

interface ModeSwitchProps {
  mode: Mode;
  /** Set while a tab is open: practice and real money never mix on one tab. */
  locked: boolean;
  onChange: (mode: Mode) => void;
}

const MODES: { id: Mode; label: string; detail: string }[] = [
  { id: "real", label: "Real money", detail: "Your wallet, Celo mainnet" },
  { id: "practice", label: "Practice", detail: "No money moves" },
];

/** Chooses between the tab that runs in the page and the one that moves the visitor's own dollars. */
export function ModeSwitch({ mode, locked, onChange }: ModeSwitchProps) {
  return (
    <div
      className="mode-switch"
      role="radiogroup"
      aria-label="How to run the tab"
      title={locked ? "Close the open tab to switch." : undefined}
    >
      {MODES.map((option) => (
        // biome-ignore lint/a11y/useSemanticElements: a two-way switch reads better than native radios and keeps their semantics.
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === mode}
          disabled={locked && option.id !== mode}
          onClick={() => onChange(option.id)}
        >
          <b>{option.label}</b>
          <small>{option.detail}</small>
        </button>
      ))}
    </div>
  );
}

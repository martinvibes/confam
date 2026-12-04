"use client";

import type { ReactNode } from "react";

export interface PickerOption<Id extends string> {
  id: Id;
  /** A one or two character mark for the coin, such as "$" or "₦". */
  mark: string;
  label: string;
  detail?: string;
}

interface PickerProps<Id extends string> {
  label: ReactNode;
  options: readonly PickerOption<Id>[];
  value: Id;
  onChange: (id: Id) => void;
  /** Set while a tab is open: a tab is in one token, so the choice is fixed until it closes. */
  locked: boolean;
  align?: "start" | "end";
}

/** A row of token pills. One is always chosen. */
export function Picker<Id extends string>({
  label,
  options,
  value,
  onChange,
  locked,
  align,
}: PickerProps<Id>) {
  return (
    <div className="side" data-align={align ?? "start"}>
      <span className="side-label">{label}</span>
      <div
        className="picker"
        role="radiogroup"
        aria-label={typeof label === "string" ? label : undefined}
        title={locked ? "A tab is in one token. Close it to choose again." : undefined}
      >
        {options.map((option) => (
          // biome-ignore lint/a11y/useSemanticElements: a pill group reads better than native radios and keeps their semantics.
          <button
            key={option.id}
            type="button"
            role="radio"
            className="pick"
            aria-checked={option.id === value}
            disabled={locked && option.id !== value}
            onClick={() => onChange(option.id)}
          >
            <i className="coin" aria-hidden="true">
              {option.mark}
            </i>
            {option.label}
            {option.detail ? <small>{option.detail}</small> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

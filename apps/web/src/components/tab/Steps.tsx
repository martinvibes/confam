import { Check } from "lucide-react";
import type { Stage } from "@/lib/tab-machine";

const STEPS: { stage: Exclude<Stage, "done">; label: string }[] = [
  { stage: "open", label: "Open the tab" },
  { stage: "work", label: "Let the agent work" },
  { stage: "pay", label: "Pay the seller" },
  { stage: "close", label: "Close the tab" },
];

/** The four moves of a tab, in order, with the visitor's place among them. */
export function Steps({ stage }: { stage: Stage }) {
  const at = stage === "done" ? STEPS.length : STEPS.findIndex((step) => step.stage === stage);
  return (
    <ol className="steps">
      {STEPS.map((step, index) => {
        const state = index < at ? "done" : index === at ? "now" : "todo";
        return (
          <li key={step.stage} data-state={state} aria-current={state === "now" ? "step" : undefined}>
            <span className="n" aria-hidden="true">
              {state === "done" ? <Check size={13} strokeWidth={3.5} /> : index + 1}
            </span>
            <span className="step-name">{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

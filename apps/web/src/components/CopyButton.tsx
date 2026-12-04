"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useToast } from "./Toasts";

export function CopyButton({ text, what }: { text: string; what: string }) {
  const notify = useToast();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      notify("success", `Copied the ${what}.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      notify(
        "error",
        `Couldn't copy the ${what}.`,
        "Your browser blocked clipboard access. Select the text and copy it by hand.",
      );
    }
  };

  return (
    <button type="button" className="icon-btn" onClick={copy} aria-label={`Copy the ${what}`}>
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
    </button>
  );
}

"use client";

import { useEffect, useState } from "react";
import { formatRate } from "@/lib/money";
import { Logo } from "./Logo";
import { useRate } from "./RateProvider";

const SECTIONS = [
  { id: "tabs", label: "Tabs" },
  { id: "how", label: "How it works" },
  { id: "jobs", label: "Jobs" },
  { id: "developers", label: "Developers" },
] as const;

export function Header() {
  const rate = useRate();
  const [scrolled, setScrolled] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Mark the section that is under the header as the current one.
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setCurrent(entry.target.id);
        }
      },
      { rootMargin: "-45% 0px -50% 0px" },
    );
    for (const { id } of SECTIONS) {
      const node = document.getElementById(id);
      if (node) observer.observe(node);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <header className="site-header" data-scrolled={scrolled}>
      <div className="wrap">
        <a className="wordmark" href="#top" aria-label="Confam, back to top">
          <Logo />
          Confam
        </a>

        <nav className="nav-pill" aria-label="Sections">
          {SECTIONS.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={current === id ? "true" : undefined}>
              {label}
            </a>
          ))}
        </nav>

        <div className="header-end">
          <span
            className="rate-chip"
            title={
              rate.unreachable
                ? "Textile could not be reached; this is the last rate read"
                : "From Textile FX"
            }
          >
            <i className="dot" data-state={rate.unreachable ? "stale" : "live"} />
            <span>
              $1 = <b>₦{formatRate(rate.cngnPerUsdt)}</b>
            </span>
          </span>
          <a className="btn btn-primary btn-sm" href="#tabs">
            Run a tab
          </a>
        </div>
      </div>
    </header>
  );
}

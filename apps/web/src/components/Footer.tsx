import { DESIGN_URL, REPO_URL, SITE_TAGLINE, X402_SPEC_URL } from "@/lib/config";
import { Logo } from "./Logo";

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="wrap">
        <div>
          <span className="wordmark">
            <Logo />
            Confam
          </span>
          <p>{SITE_TAGLINE}</p>
        </div>
        <nav aria-label="Project links">
          <a href={REPO_URL}>GitHub</a>
          <a href={DESIGN_URL}>Design</a>
          <a href={X402_SPEC_URL}>x402 batch-settlement</a>
        </nav>
      </div>
      <div className="wrap footnote">Rates from Textile FX. Built on Celo for Agents Open for Business.</div>
    </footer>
  );
}

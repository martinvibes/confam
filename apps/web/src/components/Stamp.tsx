import { useId } from "react";

/**
 * The Confam stamp: proof that something happened onchain.
 * It is only ever drawn next to a result that a transaction backs.
 */
export function Stamp({ className, ink = "var(--navy)" }: { className?: string; ink?: string }) {
  const id = useId();
  const top = `${id}-top`;
  const bottom = `${id}-bottom`;
  return (
    <svg
      viewBox="0 0 200 200"
      className={`stamp ${className ?? ""}`}
      role="img"
      aria-label="Confam stamp: proven onchain"
    >
      <defs>
        <path id={top} d="M 30,100 A 70,70 0 0 1 170,100" />
        <path id={bottom} d="M 22,100 A 78,78 0 0 0 178,100" />
      </defs>
      <circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" strokeWidth="3" />
      <circle
        cx="100"
        cy="100"
        r="89"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="1.5 4.2"
      />
      <text
        fontFamily="var(--font-display)"
        fontWeight="800"
        fontSize="19"
        letterSpacing="5"
        fill="currentColor"
        textAnchor="middle"
      >
        <textPath href={`#${top}`} startOffset="50%">
          CONFAM
        </textPath>
      </text>
      <text
        fontFamily="var(--font-display)"
        fontWeight="700"
        fontSize="10.5"
        letterSpacing="3.2"
        fill="currentColor"
        textAnchor="middle"
      >
        <textPath href={`#${bottom}`} startOffset="50%">
          PROVEN ONCHAIN
        </textPath>
      </text>
      <circle cx="100" cy="100" r="46" fill="currentColor" />
      <path
        d="M80 101 l14 14 l27 -31"
        stroke={ink}
        strokeWidth="9"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

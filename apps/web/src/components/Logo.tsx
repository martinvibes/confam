/** The Confam mark: the stamp, reduced to a seal and a tick. */
export function Logo() {
  return (
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="12.5" fill="none" stroke="var(--gold)" strokeWidth="2" />
      <circle cx="14" cy="14" r="8" fill="var(--gold)" />
      <path
        d="M10.4 14.2l2.5 2.5 4.7-5.4"
        stroke="var(--on-gold)"
        strokeWidth="2.2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

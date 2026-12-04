/**
 * The engraved rosette behind the hero figure: overlaid hypotrochoids, the pattern banknotes use
 * to make a number hard to forge. Computed once on the server.
 */
function curve(R: number, r: number, d: number, turns: number, steps = 1100): string {
  let path = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2 * turns;
    const x = (R - r) * Math.cos(t) + d * Math.cos(((R - r) / r) * t);
    const y = (R - r) * Math.sin(t) - d * Math.sin(((R - r) / r) * t);
    path += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return path;
}

const CURVES: [number, number, number, number][] = [
  [420, 52, 96, 13],
  [420, 35, 60, 7],
  [300, 39, 120, 13],
  [300, 25, 44, 5],
  [180, 27, 70, 9],
];

export function Rosette() {
  return (
    <svg className="rosette" viewBox="-490 -490 980 980" aria-hidden="true">
      {CURVES.map(([R, r, d, turns]) => (
        <path
          key={`${R}-${r}`}
          d={curve(R, r, d, turns)}
          fill="none"
          stroke="var(--gold)"
          strokeWidth="0.7"
          opacity="0.55"
        />
      ))}
    </svg>
  );
}

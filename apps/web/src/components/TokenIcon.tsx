/** A token's own icon, as its issuer publishes it. Decorative: the name is always written beside it. */
export function TokenIcon({ src, size = 28 }: { src: string; size?: number }) {
  return (
    // biome-ignore lint/performance/noImgElement: a static export has no image optimiser, and these are 128px files.
    <img className="coin" src={src} alt="" width={size} height={size} decoding="async" />
  );
}

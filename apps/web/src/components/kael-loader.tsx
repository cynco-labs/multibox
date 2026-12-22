// Kael's loading indicators, drawn as pixel art from the brand kit.
// - "inline": three cubes bobbing, 24 × 10 px, for buttons, rows and overlays.
// - "mascot": the loading mascot, 64 px, for a whole page or panel. Hooded in
//   dark mode and white-haired in light mode; CSS in styles.css shows one.
// Both fall back to a still image when the user prefers reduced motion.

type KaelLoaderProps = {
  variant?: "inline" | "mascot";
  // Announce the loader to assistive technology. Leave it out when nearby text
  // already says what is loading.
  label?: string;
  className?: string;
};

export function KaelLoader({ variant = "inline", label, className }: KaelLoaderProps) {
  const a11y = label ? { role: "status", "aria-label": label } : { "aria-hidden": true };
  if (variant === "mascot") {
    return (
      <span {...a11y} className={className ? `kael-mark kael-loader-mascot ${className}` : "kael-mark kael-loader-mascot"}>
        <Frames className="kael-mark-light" still="/brand/white-hair/mascot.svg" moving="/brand/white-hair/loading.svg" size={64} />
        <Frames className="kael-mark-dark" still="/brand/hooded/mascot.svg" moving="/brand/hooded/loading.svg" size={64} />
      </span>
    );
  }
  return (
    <span {...a11y} className={className ? `kael-loader-inline ${className}` : "kael-loader-inline"}>
      <Frames still="/brand/cubes.svg" moving="/brand/loading-small.svg" size={24} height={10} />
    </span>
  );
}

function Frames({ className, still, moving, size, height = size }: { className?: string; still: string; moving: string; size: number; height?: number }) {
  return (
    <picture className={className}>
      <source media="(prefers-reduced-motion: reduce)" srcSet={still} />
      <img src={moving} alt="" width={size} height={height} />
    </picture>
  );
}

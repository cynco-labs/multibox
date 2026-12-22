type KaelLoaderProps = {
  variant?: "inline" | "mascot";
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

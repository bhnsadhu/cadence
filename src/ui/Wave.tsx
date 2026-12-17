/** A small bar waveform from peak levels (0..1), drawn centered. */
export function Wave({
  peaks,
  width,
  height,
  color,
  bar = 2.1,
  opacity = 0.9,
  className,
  stretch = false,
}: {
  peaks: number[];
  width: number;
  height: number;
  color: string;
  bar?: number;
  opacity?: number;
  className?: string;
  /** Fill the parent's box instead of keeping the drawn size. */
  stretch?: boolean;
}) {
  const step = width / Math.max(1, peaks.length);
  const w = Math.min(bar, step * 0.8);
  const min = Math.min(1.5, height * 0.1);
  return (
    <svg
      className={className}
      width={stretch ? undefined : width}
      height={stretch ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      fill={color}
      opacity={opacity}
      aria-hidden="true"
    >
      {peaks.map((p, i) => {
        const h = Math.max(min, p * height);
        return <rect key={i} x={i * step + (step - w) / 2} y={(height - h) / 2} width={w} height={h} rx={Math.min(1.1, w / 2)} />;
      })}
    </svg>
  );
}

export function PlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 1.5v9l7.5-4.5z" fill="currentColor" />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="2" y="2" width="8" height="8" rx="1.5" fill="currentColor" />
    </svg>
  );
}

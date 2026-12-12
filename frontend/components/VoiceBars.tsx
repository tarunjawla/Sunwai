const SHAPE = [0.35, 0.6, 0.85, 0.55, 1, 0.7, 0.9, 0.5, 0.3];

/** Bars that follow the person's voice, so they can see they are being heard. */
export function VoiceBars({ level, waiting = false }: { level: number; waiting?: boolean }) {
  // Speech usually peaks around 0.05 to 0.2; the square root makes quiet voices visible.
  const loudness = Math.min(1, Math.sqrt(level) * 2.4);
  return (
    <div aria-hidden className="flex h-12 items-center justify-center gap-1.5">
      {SHAPE.map((height, i) => (
        <span
          key={i}
          className={`h-full w-1.5 rounded-full bg-ink transition-transform duration-75 ${waiting ? "animate-waiting" : ""}`}
          style={
            waiting
              ? { transform: "scaleY(0.15)", animationDelay: `${i * 90}ms` }
              : { transform: `scaleY(${Math.max(0.12, height * loudness)})` }
          }
        />
      ))}
    </div>
  );
}

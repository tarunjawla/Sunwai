/**
 * The line that Hindi letters hang from, with a voice hanging from it instead.
 * The same drawing, on a yellow tile, is in app/icon.svg.
 */
export function Logo({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="8 12 48 40" fill="currentColor" className={className}>
      <rect x="9" y="14" width="46" height="7" rx="1.5" />
      <rect x="13" y="18" width="6" height="18" rx="3" />
      <rect x="24" y="18" width="6" height="33" rx="3" />
      <rect x="35" y="18" width="6" height="24" rx="3" />
      <rect x="46" y="18" width="6" height="12" rx="3" />
    </svg>
  );
}

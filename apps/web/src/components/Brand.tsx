/**
 * The Twiggy Genie mark: a chat bubble whose bottom half is a bowl. Ask, and it's served.
 * The three dots are Genie typing. Drawn for this app.
 */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="mark-dome" d="M8 30a24 21 0 0 1 48 0z" />
      <path className="mark-bowl" d="M8 34h48c0 11-10 20-24 20-3 0-6-.4-8.600-1.200L13 59l3-9.500C11 46 8 40.300 8 34z" />
      <circle className="mark-dot" cx="22" cy="22" r="2.800" />
      <circle className="mark-dot" cx="32" cy="22" r="2.800" />
      <circle className="mark-dot" cx="42" cy="22" r="2.800" />
    </svg>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand" aria-label="Twiggy Genie">
      <Mark />
      <span className="wordmark" aria-hidden="true">{!compact && <b>twiggy</b>} <i>genie</i></span>
    </span>
  );
}

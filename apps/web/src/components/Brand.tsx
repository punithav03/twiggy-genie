/** The Twiggy Genie mark: a bowl with one wisp of steam that ends in a twig leaf. Drawn for this app. */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path className="mark-bowl" d="M3.5 17.500h25a12.500 12.500 0 0 1-25 0z" />
      <path className="mark-wisp" d="M16 14.200c-4.200-3.400 3.600-5.200-.4-9.400" />
      <path className="mark-leaf" d="M17.200 4.600c1.200-3 4.600-3.900 7.600-3.200-.3 3.200-2.600 5.900-6.200 5.600-.9-.1-1.600-1.100-1.400-2.400z" />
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

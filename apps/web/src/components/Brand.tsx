export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className="brand">
      <span className="logo" aria-hidden="true">T</span>
      <span>{compact ? 'Genie' : 'Twiggy Genie'}</span>
    </span>
  );
}

interface ReplayBrandMarkProps {
  className?: string
}

export function ReplayBrandMark({ className = 'size-8' }: ReplayBrandMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      aria-hidden="true"
      data-mark="market-replay-loop"
    >
      <rect x="2" y="2" width="60" height="60" rx="15" fill="var(--color-surface-2)" stroke="var(--color-line-strong)" strokeWidth="2.2" />
      <path d="M23 48L33 16h8L31 48h-8z" fill="var(--color-focus)" />
      <path d="M36 48L46 16h8L44 48h-8z" fill="var(--color-ink)" />
      <path d="M11 32l8-7v14l-8-7z" fill="var(--color-ink)" />
    </svg>
  )
}

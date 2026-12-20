import type { ReactNode } from 'react'

interface RowProps { label: string; detail: ReactNode; children: ReactNode }

export function SettingRow({ label, detail, children }: RowProps) {
  return <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-4">
    <div className="min-w-0 flex-[1_1_15rem]">
      <p className="text-ui-control font-medium text-ink">{label}</p>
      <p className="mt-1 max-w-prose text-ui-table leading-5 text-muted">{detail}</p>
    </div>
    {children}
  </div>
}

interface ToggleProps { name: string; value: boolean; change: (value: boolean) => void; disabled?: boolean }

export function Switch({ name, value, change, disabled }: ToggleProps) {
  return <button type="button" role="switch" aria-label={name} aria-checked={value} disabled={disabled}
    onClick={() => change(!value)} className="group flex min-h-(--ui-button) items-center gap-3 text-ui-table font-medium text-muted aria-checked:text-active-bright disabled:opacity-60">
    {value ? 'On' : 'Off'}
    <span className="flex h-5 w-9 items-center rounded-full bg-line-strong px-1 group-aria-checked:justify-end group-aria-checked:bg-active">
      <span className="size-3 rounded-full bg-ink group-aria-checked:bg-on-active" />
    </span>
  </button>
}

interface SectionProps { title: string; description: ReactNode; children: ReactNode }

export function SettingsPage({ title, description, children }: SectionProps) {
  return <section className="p-4 sm:p-6">
    <div className="border-b border-line pb-4">
      <h2 className="text-ui-section font-semibold text-ink">{title}</h2>
      <p className="mt-1 max-w-prose text-ui-body text-muted">{description}</p>
    </div>
    {children}
  </section>
}

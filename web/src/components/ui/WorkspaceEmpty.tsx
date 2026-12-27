import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

interface WorkspaceEmptyProps {
  icon: LucideIcon
  title: string
  detail: string
  children?: ReactNode
}

export function WorkspaceEmpty({ icon: Icon, title, detail, children }: WorkspaceEmptyProps) {
  return <div className="workspace-empty">
    <Icon size={30} strokeWidth={1.6} aria-hidden />
    <div role="status">
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
    {children && <div className="workspace-empty-actions">{children}</div>}
  </div>
}

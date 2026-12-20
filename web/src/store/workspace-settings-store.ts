import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { preferenceStorage } from './preference-sync'
import { executionModelSchema, type ExecutionModel } from '../fill-engine/execution-model'

export const MAX_EXECUTION_COST = 1_000_000

export interface ExecutionCostOverride {
  spreadTicks: number
  commissionPerSide: number
}

export interface JournalTemplate {
  id: string
  name: string
  body: string
  favorite: boolean
  createdAt: number
  updatedAt: number
}

interface WorkspaceSettingsState {
  executionCosts: Record<string, ExecutionCostOverride>
  journalTemplates: JournalTemplate[]
  executionModel?: ExecutionModel
  saveExecution: (costs: Record<string, ExecutionCostOverride>, model: ExecutionModel | undefined) => void
  addTemplate: () => string
  duplicateTemplate: (id: string) => string | null
  updateTemplate: (id: string, patch: Partial<Pick<JournalTemplate, 'name' | 'body' | 'favorite'>>) => void
  deleteTemplate: (id: string) => void
}

const starterTemplate: JournalTemplate = {
  id: 'template-daily-review',
  name: 'Daily review',
  body: '## Plan\n- Market context:\n- Key level:\n- Risk limit:\n\n## Review\n- What worked:\n- What changes next time:',
  favorite: true,
  createdAt: 0,
  updatedAt: 0,
}

function identifier(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

function validatedCosts(value: ExecutionCostOverride): ExecutionCostOverride {
  const { spreadTicks, commissionPerSide } = value
  if (!Number.isFinite(spreadTicks) || spreadTicks < 0 || spreadTicks > MAX_EXECUTION_COST
    || !Number.isFinite(commissionPerSide) || commissionPerSide < 0 || commissionPerSide > MAX_EXECUTION_COST) {
    throw new Error('Invalid execution costs. Reset costs in workspace settings.')
  }
  return { spreadTicks, commissionPerSide: Math.round(commissionPerSide * 100) / 100 }
}

export const useWorkspaceSettingsStore = create<WorkspaceSettingsState>()(persist((set) => ({
  executionCosts: {},
  journalTemplates: [starterTemplate],
  saveExecution: (costs, model) => set(state => ({
    executionModel: model === undefined ? undefined : executionModelSchema.parse(model),
    executionCosts: { ...state.executionCosts,
      ...Object.fromEntries(Object.entries(costs).map(([symbol, value]) => [symbol, validatedCosts(value)])) },
  })),
  addTemplate: () => {
    const id = identifier('template')
    const now = Date.now()
    set((state) => ({ journalTemplates: [...state.journalTemplates, { id, name: 'Untitled template', body: '', favorite: false, createdAt: now, updatedAt: now }] }))
    return id
  },
  duplicateTemplate: (id) => {
    let duplicateId: string | null = null
    set((state) => {
      const source = state.journalTemplates.find((template) => template.id === id)
      if (!source) return state
      duplicateId = identifier('template')
      const now = Date.now()
      return { journalTemplates: [...state.journalTemplates, { ...source, id: duplicateId, name: `${source.name} copy`, favorite: false, createdAt: now, updatedAt: now }] }
    })
    return duplicateId
  },
  updateTemplate: (id, patch) => set((state) => ({
    journalTemplates: state.journalTemplates.map((template) => template.id === id ? { ...template, ...patch, name: patch.name?.trim() || template.name, updatedAt: Date.now() } : template),
  })),
  deleteTemplate: (id) => set((state) => ({ journalTemplates: state.journalTemplates.filter((template) => template.id !== id) })),
}), {
  name: 'market-replay:workspace-settings:v1',
  storage: createJSONStorage(() => preferenceStorage),
  partialize: (state) => ({ executionCosts: state.executionCosts, executionModel: state.executionModel, journalTemplates: state.journalTemplates }),
}))

export function executionCostFor(symbol: string): ExecutionCostOverride | undefined {
  const value = useWorkspaceSettingsStore.getState().executionCosts[symbol]
  return value === undefined ? undefined : validatedCosts(value)
}

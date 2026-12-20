import { useWorkspaceSettingsStore } from '../store/workspace-settings-store'
import { executionModelSchema, hasStress, type ExecutionModel } from './execution-model'

export function loadExecutionModel(): ExecutionModel | undefined {
  const model = useWorkspaceSettingsStore.getState().executionModel
  if (model === undefined) return undefined
  const parsed = executionModelSchema.safeParse(model)
  if (!parsed.success) throw new Error('Invalid execution model. Reset it in Trading settings.')
  if (parsed.data.latency === 'instant' && !hasStress(parsed.data)) return undefined
  return parsed.data
}

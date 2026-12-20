import { replayEngine } from '../replay/replay-engine'

export async function prepareToLeave() {
  const replay = replayEngine.getSnapshot()
  if (!replay.sessionId && replay.replayMode === 'active' &&
      !window.confirm('Leave temporary replay? Save it as a session first to keep your progress.')) return false
  return replayEngine.pauseForNavigation()
}

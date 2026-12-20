import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { z } from 'zod'
import { preferenceStorage } from './preference-sync'

const defaults = z.object({
  minDays: z.number().int().min(2).default(30),
  minR: z.number().nonnegative().default(0),
  stressCents: z.number().int().min(1).max(1_000_000).default(100),
  paths: z.number().int().min(100).max(10_000).default(2000),
})
type Defaults = z.infer<typeof defaults>

export const useResearchDefaults = create<Defaults & { update: (patch: Partial<Defaults>) => void }>()(
  persist((set) => ({
    ...defaults.parse({}),
    update: patch => set(state => defaults.parse({ ...state, ...patch })),
  }), {
    name: 'market-replay:research-defaults:v1',
    storage: createJSONStorage(() => preferenceStorage),
    merge: (stored, state) => {
      const parsed = defaults.safeParse(stored)
      return parsed.success ? { ...state, ...parsed.data } : state
    },
  }),
)

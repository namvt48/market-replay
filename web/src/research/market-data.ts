import { z } from 'zod'

export const marketSchema = z.object({
  at: z.number().int(), symbol: z.string(), feed: z.string(), digest: z.string(), gaps: z.number().int().nonnegative(),
  labels: z.record(z.string(), z.string()), values: z.record(z.string(), z.number().finite()), path: z.array(z.number().int()),
})
export type MarketContext = z.infer<typeof marketSchema>

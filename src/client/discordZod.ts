// Discord SDK 2.5.0 imports a private Zod 3 build. The Vite adapter routes
// those imports here until Discord can use a patched release directly.
import { array as zodArray, type ZodType } from 'zod'

export * from 'zod'

// Set a generous upper bound for SDK collections (including scopes and RPC
// origins). Zod can then reject oversized collections before visiting items.
export function array<T extends ZodType>(item: T) {
  return zodArray(item).max(4096)
}

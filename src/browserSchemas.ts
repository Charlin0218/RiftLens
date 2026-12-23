import { z } from 'zod'

// Zod probes dynamic code generation when constructing object schemas.
// Run the synchronous builder once per renderer or worker, under strict CSP.
export function browserSchemas<Schemas extends object>(create: () => Schemas) {
  let schemas: Schemas | undefined
  return () => {
    if (schemas) return schemas
    const { jitless } = z.config()
    try {
      z.config({ jitless: true })
      schemas = create()
      return schemas
    } finally {
      z.config({ jitless })
    }
  }
}

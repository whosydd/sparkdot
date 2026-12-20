import { createServerEntry, createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server'
import { withSecurityHeaders } from './server/security-headers'

const startEntry = createServerEntry({
  fetch: createStartHandler(defaultStreamHandler),
})

export default createServerEntry({
  fetch: async (request, requestOpts) => {
    const response = await startEntry.fetch(request, requestOpts)
    return withSecurityHeaders(response, request, import.meta.env.PROD)
  },
})

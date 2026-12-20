import { createFileRoute } from '@tanstack/react-router'
import { handleClientErrorRequest } from '../../server/client-errors'

export const Route = createFileRoute('/api/client-errors')({
  server: {
    handlers: {
      POST: async ({ request }) => handleClientErrorRequest(request),
    },
  },
})

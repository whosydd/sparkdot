import { createServerFn } from '@tanstack/react-start'
import { readPublicBaseUrl } from './site-meta.server'

export const getPublicBaseUrl = createServerFn({ method: 'GET' }).handler(() => {
  try {
    return readPublicBaseUrl()
  } catch (error) {
    console.error('Public base URL unavailable', error)
    return null
  }
})

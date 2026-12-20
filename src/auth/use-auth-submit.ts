import type { FormEvent } from 'react'
import { useState } from 'react'

export function useAuthSubmit({
  action,
  mapError,
  onSuccess,
}: {
  action: () => Promise<{ error: unknown }>
  mapError: (error: unknown) => string | null
  onSuccess: () => void
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    try {
      const result = await action()
      if (result.error) {
        const message = mapError(result.error)
        if (message) {
          setError(message)
          setPending(false)
          return
        }
      }
      setPending(false)
      onSuccess()
    } catch {
      const message = mapError(null)
      setPending(false)
      if (message) setError(message)
      else onSuccess()
    }
  }

  return { pending, error, handleSubmit }
}

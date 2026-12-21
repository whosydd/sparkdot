import { createContext, type ReactNode, useContext, useState } from 'react'
import type { DomainSession } from '../server/auth.server'

export type Session = DomainSession | null

type SessionContextValue = {
  session: Session
  updateSession: (session: Session) => void
}

const SessionContext = createContext<SessionContextValue | null>(null)

let clientSessionCache: Session | undefined

export function readCachedSession(): { hit: true; session: Session } | { hit: false } {
  if (typeof window === 'undefined' || clientSessionCache === undefined) return { hit: false }
  return { hit: true, session: clientSessionCache }
}

export function writeCachedSession(session: Session): void {
  if (typeof window === 'undefined') return
  clientSessionCache = session
}

export function SessionProvider({ initialSession, children }: { initialSession: Session; children: ReactNode }) {
  const [session, setSession] = useState<Session>(initialSession)
  const [syncedInitialSession, setSyncedInitialSession] = useState<Session>(initialSession)

  if (initialSession !== syncedInitialSession) {
    setSyncedInitialSession(initialSession)
    setSession(initialSession)
  }

  if (!readCachedSession().hit) writeCachedSession(initialSession)

  const updateSession = (nextSession: Session) => {
    writeCachedSession(nextSession)
    setSession(nextSession)
  }

  return <SessionContext.Provider value={{ session, updateSession }}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error('useSession must be used within SessionProvider')
  return context
}

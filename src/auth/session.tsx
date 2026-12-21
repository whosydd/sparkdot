import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { getSession } from '../server/auth.functions'
import type { DomainSession } from '../server/auth.server'

export type Session = DomainSession | null

type SessionContextValue = {
  session: Session
  user: DomainSession['user'] | null
  updateSession: (session: Session) => void
  updateUser: (updates: Partial<DomainSession['user']>) => void
  refreshSession: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

let clientSessionCache: { pathname: string; session: Session } | null = null

export function readCachedSession(pathname: string): { hit: true; session: Session } | { hit: false } {
  if (typeof window === 'undefined') return { hit: false }
  if (clientSessionCache?.pathname === pathname) return { hit: true, session: clientSessionCache.session }
  return { hit: false }
}

export function writeCachedSession(pathname: string, session: Session): void {
  if (typeof window === 'undefined') return
  clientSessionCache = { pathname, session }
}

function seedCachedSession(pathname: string, session: Session): void {
  if (typeof window === 'undefined' || clientSessionCache !== null) return
  clientSessionCache = { pathname, session }
}

export function SessionProvider({ initialSession, children }: { initialSession: Session; children: ReactNode }) {
  const [session, setSession] = useState<Session>(initialSession)
  const [syncedInitialSession, setSyncedInitialSession] = useState<Session>(initialSession)

  if (initialSession !== syncedInitialSession) {
    setSyncedInitialSession(initialSession)
    setSession(initialSession)
  }

  if (typeof window !== 'undefined') seedCachedSession(window.location.pathname, initialSession)

  useEffect(() => {
    if (typeof window !== 'undefined') writeCachedSession(window.location.pathname, session)
  }, [session])

  const value: SessionContextValue = {
    session,
    user: session?.user ?? null,
    updateSession: setSession,
    updateUser: (updates) => {
      setSession((current) => (current ? { ...current, user: { ...current.user, ...updates } } : current))
    },
    refreshSession: async () => {
      setSession(await getSession())
    },
  }

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error('useSession must be used within SessionProvider')
  return context
}

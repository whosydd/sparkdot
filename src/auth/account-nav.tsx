import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { authClient } from './client'
import { useSession } from './session'

export function AccountNav() {
  const { session, updateSession } = useSession()
  const navigate = useNavigate()
  const user = session?.user ?? null
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)

  const handleSignOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    setSignOutError(null)
    try {
      const result = await authClient.signOut()
      if (result.error) {
        setSignOutError('退出失败，请重试。')
        setSigningOut(false)
        return
      }
      updateSession(null)
      await navigate({ to: '/' })
    } catch {
      setSignOutError('退出失败，请重试。')
      setSigningOut(false)
    }
  }

  return (
    <nav className="header-auth" aria-label="账号" data-signed-in={user ? 'true' : 'false'}>
      {user ? (
        <>
          <Link className="header-auth-link" to="/submit">
            提交站点
          </Link>
          {user.role === 'reviewer' && (
            <Link className="header-auth-link" to="/moderation">
              审核队列
            </Link>
          )}
          <span className="header-auth-user" title={user.email}>
            {user.email}
          </span>
          <button className="header-auth-logout" type="button" onClick={handleSignOut} disabled={signingOut}>
            退出登录
          </button>
          {signOutError && (
            <span className="header-auth-error" role="alert">
              {signOutError}
            </span>
          )}
        </>
      ) : (
        <>
          <Link className="header-auth-link header-auth-guest-submit" to="/submit">
            提交站点
          </Link>
          <Link className="header-auth-link" to="/login">
            登录
          </Link>
          <Link className="header-auth-link is-primary" to="/register">
            注册
          </Link>
        </>
      )}
    </nav>
  )
}

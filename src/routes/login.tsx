import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { AuthPanel, AuthTextField } from '../auth/auth-form'
import { authClient } from '../auth/client'
import { loginErrorMessage } from '../auth/form-errors'
import {
  type AuthRedirectSearch,
  ensureSignedOut,
  PASSWORD_RESET_SUCCESS_VALUE,
  validateAuthRedirectSearch,
} from '../auth/redirect'
import { useAuthSubmit } from '../auth/use-auth-submit'
import { noindexHead } from '../site-meta'

export const Route = createFileRoute('/login')({
  validateSearch: (
    search: Record<string, unknown>,
  ): AuthRedirectSearch & { reset?: typeof PASSWORD_RESET_SUCCESS_VALUE } => ({
    ...validateAuthRedirectSearch(search),
    reset: search.reset === PASSWORD_RESET_SUCCESS_VALUE ? PASSWORD_RESET_SUCCESS_VALUE : undefined,
  }),
  beforeLoad: ({ context, search }) => ensureSignedOut(context.session, search),
  head: () => noindexHead('登录 — SparkDot', '登录 SparkDot 账号，继续提交站点并查看审核状态。'),
  component: LoginPage,
})

function LoginPage() {
  const search = Route.useSearch()
  const redirectTarget = search.redirect ?? '/'
  const notice =
    search.reset === PASSWORD_RESET_SUCCESS_VALUE
      ? '密码已重置，请使用新密码登录。'
      : search.redirect?.startsWith('/submit')
        ? '请先登录后提交站点。'
        : search.redirect?.startsWith('/moderation')
          ? '请先登录后访问审核队列。'
          : null
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { pending, error, handleSubmit } = useAuthSubmit({
    action: () => authClient.signIn.email({ email: email.trim(), password }),
    mapError: loginErrorMessage,
    onSuccess: () => window.location.assign(redirectTarget),
  })

  return (
    <AuthPanel
      kickerSuffix="SIGN IN"
      title="登录"
      lead="登录后可使用站点提交并查看自己的提交状态。"
      notice={notice}
      error={error}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <AuthTextField
          id="login-email"
          label="邮箱"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
        />
        <AuthTextField
          id="login-password"
          label="密码"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={setPassword}
        />
        <button className="auth-submit" type="submit" disabled={pending}>
          登录
        </button>
      </form>
      <p className="auth-switch">
        还没有账号？
        <Link to="/register" search={search.redirect ? { redirect: search.redirect } : {}}>
          注册新账号
        </Link>
        {' · '}
        <Link to="/forgot-password">忘记密码</Link>
      </p>
    </AuthPanel>
  )
}

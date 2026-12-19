import { useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { authClient } from '../auth/client'
import { AuthPanel, AuthTextField } from '../auth/auth-form'
import { registerErrorMessage } from '../auth/form-errors'
import { ensureSignedOut, validateAuthRedirectSearch } from '../auth/redirect'
import { useAuthSubmit } from '../auth/use-auth-submit'

export const Route = createFileRoute('/register')({
  validateSearch: validateAuthRedirectSearch,
  beforeLoad: ({ context, search }) => ensureSignedOut(context.session, search),
  head: () => ({
    meta: [
      { title: '注册 — SparkDot' },
      { name: 'description', content: '用邮箱和密码注册 SparkDot 账号，提交站点并查看审核状态。' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: RegisterPage,
})

function RegisterPage() {
  const search = Route.useSearch()
  const redirectTarget = search.redirect ?? '/'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const { pending, error, handleSubmit } = useAuthSubmit({
    action: () => {
      const normalizedEmail = email.trim()
      return authClient.signUp.email({
        name: normalizedEmail.split('@')[0] || 'SparkDot 用户',
        email: normalizedEmail,
        password,
      })
    },
    mapError: registerErrorMessage,
    onSuccess: () => window.location.assign(redirectTarget),
  })

  return (
    <AuthPanel
      kickerSuffix="SIGN UP"
      title="注册"
      lead="用邮箱和密码建立 SparkDot 账号，之后可以提交站点并查看审核状态。"
      error={error}
    >
      <form className="auth-form" onSubmit={handleSubmit}>
        <AuthTextField
          id="register-email"
          label="邮箱"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
        />
        <AuthTextField
          id="register-password"
          label="密码"
          name="password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          hint="密码至少需要 8 个字符。"
        />
        <button className="auth-submit" type="submit" disabled={pending}>
          注册
        </button>
      </form>
      <p className="auth-switch">
        已有账号？
        <Link to="/login" search={search.redirect ? { redirect: search.redirect } : {}}>
          直接登录
        </Link>
      </p>
    </AuthPanel>
  )
}

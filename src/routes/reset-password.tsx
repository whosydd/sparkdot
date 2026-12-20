import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { AuthPanel, AuthTextField } from '../auth/auth-form'
import { authClient } from '../auth/client'
import { INVALID_RESET_TOKEN_MESSAGE, resetPasswordErrorMessage } from '../auth/form-errors'
import { PASSWORD_RESET_SUCCESS_PATH } from '../auth/redirect'
import { useAuthSubmit } from '../auth/use-auth-submit'
import { getResetPasswordTokenStatus } from '../server/auth.functions'
import { noindexHead } from '../site-meta'

type ResetPasswordSearch = {
  token?: string
  error?: string
}

export const Route = createFileRoute('/reset-password')({
  validateSearch: (search: Record<string, unknown>): ResetPasswordSearch => ({
    token: typeof search.token === 'string' ? search.token : undefined,
    error: typeof search.error === 'string' ? search.error : undefined,
  }),
  loaderDeps: ({ search }) => ({ token: search.token ?? '', error: search.error ?? '' }),
  head: () => noindexHead('重置密码 — SparkDot', '通过密码重置链接为 SparkDot 账号设置新密码。'),
  loader: async ({ deps }) => {
    if (deps.error || !deps.token) return { status: 'invalid' as const }
    return getResetPasswordTokenStatus({ data: { token: deps.token } })
  },
  component: ResetPasswordPage,
})

function ResetPasswordPage() {
  const search = Route.useSearch()
  const { status } = Route.useLoaderData()
  const invalidTokenMessage = status === 'invalid' ? INVALID_RESET_TOKEN_MESSAGE : null
  const [password, setPassword] = useState('')
  const { pending, error, handleSubmit } = useAuthSubmit({
    action: () => authClient.resetPassword({ newPassword: password, token: search.token ?? '' }),
    mapError: resetPasswordErrorMessage,
    onSuccess: () => window.location.assign(PASSWORD_RESET_SUCCESS_PATH),
  })

  return (
    <AuthPanel
      kickerSuffix="RESET PASSWORD"
      title="重置密码"
      lead="设置新的账号密码，成功后需要使用新密码重新登录。"
      error={error ?? invalidTokenMessage}
    >
      {invalidTokenMessage ? (
        <p className="auth-switch">
          <Link to="/forgot-password">重新申请重置密码</Link>
        </p>
      ) : (
        <>
          <form className="auth-form" onSubmit={handleSubmit}>
            <AuthTextField
              id="reset-password-new"
              label="新密码"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={setPassword}
              hint="密码至少需要 8 个字符。"
            />
            <button className="auth-submit" type="submit" disabled={pending}>
              重置密码
            </button>
          </form>
          <p className="auth-switch">
            想起密码了？
            <Link to="/login">返回登录</Link>
          </p>
        </>
      )}
    </AuthPanel>
  )
}

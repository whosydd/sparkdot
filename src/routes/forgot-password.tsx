import { createFileRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { AuthPanel, AuthTextField } from '../auth/auth-form'
import { authClient } from '../auth/client'
import { forgotPasswordErrorMessage } from '../auth/form-errors'
import { useAuthSubmit } from '../auth/use-auth-submit'
import { noindexHead } from '../site-meta'

export const Route = createFileRoute('/forgot-password')({
  head: () => noindexHead('忘记密码 — SparkDot', '输入注册邮箱，申请 SparkDot 账号的密码重置邮件。'),
  component: ForgotPasswordPage,
})

function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const { pending, error, handleSubmit } = useAuthSubmit({
    action: () => authClient.requestPasswordReset({ email: email.trim() }),
    mapError: forgotPasswordErrorMessage,
    onSuccess: () => setSent(true),
  })

  return (
    <AuthPanel
      kickerSuffix="FORGOT PASSWORD"
      title="忘记密码"
      lead="输入注册邮箱，我们会发送密码重置链接。链接 1 小时内有效。"
      notice={sent ? '如果该邮箱已注册，我们已发送密码重置邮件，请查收。' : null}
      error={error}
    >
      <form
        className="auth-form"
        onSubmit={(event) => {
          setSent(false)
          void handleSubmit(event)
        }}
      >
        <AuthTextField
          id="forgot-password-email"
          label="邮箱"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={setEmail}
        />
        <button className="auth-submit" type="submit" disabled={pending}>
          发送重置邮件
        </button>
      </form>
      <p className="auth-switch">
        想起密码了？
        <Link to="/login">返回登录</Link>
      </p>
    </AuthPanel>
  )
}

import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { AuthShell } from '../auth/auth-shell'
import { getSubmissionAccess } from '../server/auth.functions'

export const Route = createFileRoute('/submit')({
  head: () => ({
    meta: [
      { title: '提交站点 — SparkDot' },
      { name: 'description', content: '向 SparkDot 提交待审核站点，并查看审核状态。' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  loader: async () => {
    const access = await getSubmissionAccess()
    if (access.status === 'anonymous') {
      throw redirect({ to: '/login', search: { redirect: '/submit' } })
    }
    return access
  },
  component: SubmitPage,
})

function SubmitPage() {
  const access = Route.useLoaderData()

  return (
    <AuthShell>
      <section className="auth-panel" aria-labelledby="submit-title">
        <p className="section-kicker">
          SUBMISSION <span>/ REGISTERED USER</span>
        </p>
        <h1 id="submit-title">提交站点</h1>
        <p className="auth-account">
          当前账号：<strong>{access.user.email}</strong>
        </p>
        <p className="auth-lead">AI 站点分析提交流程正在准备中。完成后可在这里提交待审核站点并查看审核状态。</p>
        <Link className="auth-back-link" to="/">
          返回资源库
        </Link>
      </section>
    </AuthShell>
  )
}

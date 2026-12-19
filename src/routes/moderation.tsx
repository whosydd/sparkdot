import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { AuthShell } from '../auth/auth-shell'
import { getModerationAccess } from '../server/auth.functions'

export const Route = createFileRoute('/moderation')({
  head: () => ({
    meta: [
      { title: '审核队列 — SparkDot' },
      { name: 'description', content: '审核员在 SparkDot 审核队列中确认、修改或拒绝待审核站点。' },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  loader: async () => {
    const access = await getModerationAccess()
    if (access.status === 'anonymous') {
      throw redirect({ to: '/login', search: { redirect: '/moderation' } })
    }
    return access
  },
  component: ModerationPage,
})

function ModerationPage() {
  const access = Route.useLoaderData()

  return (
    <AuthShell>
      {access.status === 'forbidden' ? (
        <section className="auth-panel" aria-labelledby="moderation-forbidden-title">
          <p className="section-kicker">
            MODERATION <span>/ FORBIDDEN</span>
          </p>
          <h1 id="moderation-forbidden-title">没有审核权限</h1>
          <p className="auth-lead">只有审核员可以访问审核队列。如果你认为这是误判，请联系 SparkDot 维护者。</p>
          <Link className="auth-back-link" to="/">
            返回资源库
          </Link>
        </section>
      ) : (
        <section className="auth-panel" aria-labelledby="moderation-title">
          <p className="section-kicker">
            MODERATION <span>/ REVIEWER</span>
          </p>
          <h1 id="moderation-title">审核队列</h1>
          <p className="auth-account">
            审核身份：<strong>{access.user.email}</strong>
          </p>
          <p className="auth-lead">待审核的提交将显示在这里。审核员可以在此确认、修改或拒绝待审核站点。</p>
          <Link className="auth-back-link" to="/">
            返回资源库
          </Link>
        </section>
      )}
    </AuthShell>
  )
}

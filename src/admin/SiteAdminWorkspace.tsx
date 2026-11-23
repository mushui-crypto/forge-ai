import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { apiClient, ApiClientError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { AgentTraceViewer } from '@/server-mode/AgentTraceViewer'
import './site-admin.css'

type SiteOverview = {
  counts: { users: number; projects: number }
  users: { id: string; email: string; display_name: string; status: string; created_at: string }[]
  page: number
  limit: number
  registrationEnabled: boolean
  agentTraceEnabled: boolean
}

const accountLabels: Record<string, string> = { active: '正常', suspended: '已暂停', disabled: '已停用' }

export default function SiteAdminWorkspace() {
  if (new URLSearchParams(location.search).get('view') === 'agent-trace') {
    return <div className="app-shell site-admin"><main>
      <AgentTraceViewer onBack={()=>location.assign('/admin')}/>
    </main></div>
  }
  return <SiteOverviewView/>
}

function SiteOverviewView() {
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [data, setData] = useState<SiteOverview>()
  const [error, setError] = useState<number>()
  useEffect(() => {
    const controller = new AbortController()
    apiClient.get<SiteOverview>(`/api/v1/auth/site-admin?page=${page}`, controller.signal).then(result => {
      if (!controller.signal.aborted) setData(result)
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof ApiClientError ? cause.status : 500)
    })
    return () => controller.abort()
  }, [page, attempt])

  function refresh(nextPage = page) {
    setError(undefined)
    setData(undefined)
    setPage(nextPage)
    setAttempt(value => value + 1)
  }

  return <div className="app-shell site-admin">
    <main>
      <header className="site-admin-heading">
        <div><a href="/?mode=server"><ArrowLeft size={16}/> 返回工作区</a><h1>站点管理</h1></div>
        <Button variant="outline" size="icon" aria-label="刷新站点数据" title="刷新站点数据" onClick={() => refresh()}><RefreshCw size={16}/></Button>
      </header>
      {error !== undefined ? <section className="server-card">
        <h2>{error === 401 ? '请先登录' : error === 403 ? '需要站点管理员权限' : '站点数据读取失败'}</h2>
        {error === 401 ? <a href="/?mode=server&next=admin">前往登录</a> : error !== 403 && <Button variant="outline" onClick={() => refresh()}>重试</Button>}
      </section> : !data ? <p role="status">正在读取站点数据…</p> : <>
        <dl className="server-card site-admin-overview">
          <div><dt>站点账号</dt><dd>{data.counts.users}</dd></div>
          <div><dt>项目总数</dt><dd>{data.counts.projects}</dd></div>
          <div><dt>公开注册</dt><dd>{data.registrationEnabled ? '已开启' : '已关闭'}</dd></div>
        </dl>
        {data.agentTraceEnabled&&<div><Button variant="outline" asChild><a href="/admin?view=agent-trace">全局执行记录</a></Button></div>}
        <section className="server-card site-admin-accounts">
          <h2>账号</h2>
          {data.users.length ? <div className="site-admin-scroll"><table>
            <thead><tr><th scope="col">名称</th><th scope="col">邮箱</th><th scope="col">状态</th><th scope="col">注册日期</th></tr></thead>
            <tbody>{data.users.map(user => <tr key={user.id}>
              <th scope="row">{user.display_name}</th><td>{user.email}</td><td>{accountLabels[user.status]}</td>
              <td><time dateTime={user.created_at}>{new Date(user.created_at).toLocaleDateString('zh-CN')}</time></td>
            </tr>)}</tbody>
          </table></div> : <p>暂无账号</p>}
          <nav aria-label="账号分页">
            <Button variant="ghost" size="icon-sm" aria-label="上一页" disabled={page === 1} onClick={() => refresh(page - 1)}><ChevronLeft/></Button>
            <span>第 {page} 页</span>
            <Button variant="ghost" size="icon-sm" aria-label="下一页" disabled={page * data.limit >= data.counts.users} onClick={() => refresh(page + 1)}><ChevronRight/></Button>
          </nav>
        </section>
      </>}
    </main>
  </div>
}

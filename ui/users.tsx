import { language, t } from '../public/locale.js'
import React, { useEffect, useState } from 'react'
import { App, Button, Card, Input, Modal, Select, Statistic, Table, Tag } from 'antd'
import { ArrowRight, ChevronRight, RefreshCw, Users, UserCheck, UserX } from 'lucide-react'
import { api, date } from './shared'

const statuses = {
  enabled: { label: t('Active'), color: 'green', icon: UserCheck },
  disabled: { label: t('Disabled'), color: 'red', icon: UserX },
}
type Status = keyof typeof statuses
const periods = { today: t('Today'), week: t('Last 7 days'), month: t('Last 30 days'), all: t('All time') }
type Usage = { days: number; created: number; calls: number; tokens: number | null; reported: number }
type User = {
  id: string
  username: string
  email: string
  registered: number | null
  status: Status
  canvases: number
  lastActive: number | null
  usage: Record<keyof typeof periods, Usage>
}
type Page = { items: User[]; total: number; page: number; pageSize: number; usageStarted: number }
const metrics = { total: { label: t('Registered users'), icon: Users }, ...statuses }

export function AdminOverview({ state, active }) {
  const { users, today, backups, preferences } = state
  const { daily, interval } = preferences
  const services = [
    [t('Models'), active?.name || t('Drawing assistant paused'), 'models'],
    [t('Autosave delay'), preferences.delay + t(' ms'), 'settings'],
    [t('Backup schedule'), interval === 24 ? t('Daily') : interval === 168 ? t('Weekly') : t('Manual'), 'backups'],
    [t('Latest backup'), backups.length ? date(Number(backups[0].split('-')[1])) : t('None'), 'backups'],
  ]
  return (
    <>
      <div className="overview-title">
        <h3>{t('Personal accounts')}</h3>
        <a href="/admin/users">{t('Manage users')} <ArrowRight size={15} /></a>
      </div>
      <div className="stats">
        {Object.entries(metrics).map(([key, { label, icon: Icon }]) => (
          <Card key={key} className={'account-stat ' + key}>
            <Statistic title={label} value={users[key]} />
            <Icon size={40} aria-hidden />
          </Card>
        ))}
      </div>
      <div className="overview-panels">
        <Card title={t('AI usage today')} extra={t('Resets at midnight in Beijing')}>
          <div className="daily-usage">
            <Statistic title={t('Users today')} value={today.users} />
            <Statistic title={t('Generation requests')} value={today.calls} />
          </div>
          <a className="service-row" href="/admin/settings">
            {t('Daily limit per user')} <span>{daily ? t(daily === 1 ? '{0} request' : '{0} requests', daily) : t('Off')}</span><ChevronRight size={16} />
          </a>
        </Card>
        <Card title={t('Platform settings')}>
          {services.map(([name, value, tab]) => (
            <a className="service-row" href={'/admin/' + tab} key={name}>
              {name}<span>{value}</span><ChevronRight size={16} />
            </a>
          ))}
        </Card>
      </div>
    </>
  )
}

const beijing = new Intl.DateTimeFormat(language, {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
})
const number = new Intl.NumberFormat(language)
const diagramCount = (count: number) => t(count === 1 ? '{0} diagram' : '{0} diagrams', number.format(count))

function TokenCount({ usage }: { usage: Usage }) {
  const { tokens, calls, reported } = usage
  if (tokens === null) return <span className="usage-missing">{t('No data')}</span>
  return <>
    {number.format(tokens)}
    {reported < calls && <small>{t('Reported for')} {number.format(reported)}/{number.format(calls)} {t('requests')}</small>}
  </>
}

function UsageDetails({ user, started }: { user: User; started: number }) {
  return (
    <div className="usage-details">
      <div className="usage-account">
        <strong>{user.username}</strong>
        <span>{user.email}</span>
        <Tag color={statuses[user.status].color}>{statuses[user.status].label}</Tag>
      </div>
      <dl>
        <div><dt>{t('Created in total')}</dt><dd>{diagramCount(user.usage.all.created)}</dd></div>
        <div><dt>{t('Current diagrams')}</dt><dd>{diagramCount(user.canvases)}</dd></div>
        <div><dt>{t('Last active')}</dt><dd>{user.lastActive ? beijing.format(user.lastActive) : t('No activity')}</dd></div>
        <div><dt>{t('Registered')}</dt><dd>{user.registered ? beijing.format(user.registered) : t('No activity')}</dd></div>
      </dl>
      <table aria-label={t('Usage by period')}>
        <thead>
          <tr><th>{t('Period')}</th><th>{t('Active days')}</th><th>{t('Diagrams created')}</th><th>{t('AI requests')}</th><th>AI Token</th></tr>
        </thead>
        <tbody>
          {Object.entries(periods).map(([key, label]) => {
            const usage = user.usage[key as keyof typeof periods]
            return (
              <tr key={key}>
                <th scope="row">{label}</th>
                <td>{number.format(usage.days)}</td>
                <td>{number.format(usage.created)}</td>
                <td>{number.format(usage.calls)}</td>
                <td><TokenCount usage={usage} /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="usage-notes">
        <p>{t('Periods follow Beijing time and include today. Sign-ins, browsing workspaces or templates, diagram edits, and AI requests count as activity.')}</p>
        <p>{t('Since')} {beijing.format(started)} {t('we track active days and tokens. Creation totals include diagrams kept at that time. Current counts exclude trash.')}</p>
        <p>{t('AI requests include failed calls. Token counts include only provider-reported usage. Partial totals show how many calls reported usage.')}</p>
      </div>
    </div>
  )
}

export function UserManagement() {
  const { message, modal } = App.useApp()
  const [filters, setFilters] = useState({ query: '', status: 'all', page: 1 })
  const [result, setResult] = useState<Page>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [selected, setSelected] = useState<User>()

  useEffect(() => {
    let current = true
    setLoading(true)
    setFailed(false)
    api('admin/users/search', filters)
      .then(data => {
        if (current) setResult(data)
      })
      .catch(error => {
        if (!current) return
        message.error(error.message)
        setResult(undefined)
        setFailed(true)
      })
      .finally(() => {
        if (current) setLoading(false)
      })
    return () => { current = false }
  }, [filters])

  function changeStatus(user: User) {
    const disabled = user.status !== 'disabled'
    const action = disabled ? t('Disable') : t('Enable')
    modal.confirm({
      title: t('{0} account “{1}”?', action, user.username),
      content: disabled
        ? t('This immediately revokes all sessions and agent connections. The workspace and its files are retained.')
        : t('The user can sign back in to their existing workspace.'),
      okText: action,
      okButtonProps: { danger: disabled },
      cancelText: t('Cancel'),
      async onOk() {
        try {
          await api('admin/users/status', { id: user.id, disabled })
          message.success(disabled ? t('Account disabled') : t('Account enabled'))
          setFilters(previous => ({ ...previous }))
        } catch (error) {
          message.error(error.message)
        }
      },
    })
  }

  return (
    <Card className="admin-users">
      <div className="user-tools">
        <Input.Search
          aria-label={t('Search by username or full Google email')}
          placeholder={t('Username or full Google email')}
          maxLength={254}
          allowClear
          enterButton={t('Search')}
          onSearch={query => setFilters({ ...filters, query: query.trim(), page: 1 })}
        />
        <Select
          aria-label={t('Account status')}
          value={filters.status}
          onChange={status => setFilters({ ...filters, status, page: 1 })}
          options={[
            { value: 'all', label: t('All statuses') },
            ...Object.entries(statuses).map(([value, { label }]) => ({ value, label })),
          ]}
        />
        <span>{t(result?.total === 1 ? '{0} user' : '{0} users', result?.total ?? '—')}</span>
        <Button aria-label={t('Refresh user list')} title={t('Refresh user list')} icon={<RefreshCw size={15} />}
          loading={loading} onClick={() => setFilters({ ...filters })} />
      </div>
      <Table<User>
        rowKey="id"
        loading={loading}
        dataSource={result?.items || []}
        locale={{
          emptyText: failed
            ? <Button onClick={() => setFilters({ ...filters })}>{t('Could not load users. Click to retry.')}</Button>
            : filters.query || filters.status !== 'all' ? t('No matching users') : t('No registered users'),
        }}
        pagination={{
          current: result?.page, total: result?.total, pageSize: result?.pageSize,
          hideOnSinglePage: true, showSizeChanger: false,
          onChange: page => setFilters({ ...filters, page }),
        }}
        columns={[
          {
            title: t('User'), dataIndex: 'username',
            render: (name, user) => (
              <div className="user-name">
                {name}
                <small>{user.email}</small>
              </div>
            ),
          },
          {
            title: t('Status'), dataIndex: 'status',
            render: (status: Status) => <Tag color={statuses[status].color}>{statuses[status].label}</Tag>,
          },
          {
            title: t('Total diagrams'), align: 'right', responsive: ['md'],
            render: (_, user) => <>
              {diagramCount(user.usage.all.created)}
              <small>{t('Current')} {diagramCount(user.canvases)}</small>
            </>,
          },
          {
            title: t('Last active'), dataIndex: 'lastActive', responsive: ['lg'],
            render: time => time ? beijing.format(time) : t('No activity'),
          },
          {
            title: t('Active in 30 days'), align: 'right', responsive: ['xl'],
            render: (_, user) => <div className="activity-days">
              {t(user.usage.month.days === 1 ? '{0} day' : '{0} days', user.usage.month.days)}
              <div aria-hidden><i style={{ width: user.usage.month.days / 30 * 100 + '%' }} /></div>
            </div>,
          },
          {
            title: t('Total AI requests'), align: 'right', responsive: ['xl'],
            render: (_, user) => number.format(user.usage.all.calls),
          },
          {
            title: t('Total AI tokens'), align: 'right', responsive: ['lg'],
            render: (_, user) => <TokenCount usage={user.usage.all} />,
          },
          {
            title: t('Actions'), align: 'right',
            render: (_, user) => (
              <div className="user-actions">
                <Button type="link" disabled={loading} onClick={() => setSelected(user)}>{t('Details')}</Button>
                <Button type="link" disabled={loading} danger={user.status !== 'disabled'}
                  onClick={() => changeStatus(user)}>
                  {user.status === 'disabled' ? t('Enable') : t('Disable')}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal title={t('User details')} open={!!selected} width={650} footer={null}
        onCancel={() => setSelected(undefined)}>
        {selected && result && <UsageDetails user={selected} started={result.usageStarted} />}
      </Modal>
    </Card>
  )
}

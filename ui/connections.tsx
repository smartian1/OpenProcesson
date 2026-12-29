import { t } from '../public/locale.js'
import React, { useEffect, useRef, useState } from 'react'
import { Alert, App, Button, Grid, Input, Modal, Spin, Table } from 'antd'
import { Copy, Plug, RefreshCw, Search } from 'lucide-react'
import { api, date } from './shared'

type Connection = {
  id: string
  name: string
  destination: string
  hostname: string | null
  username: string | null
  created: number
  expires: number
}
const pageSize = 5
const endpoint = location.origin + '/mcp'
const prompt = [
  t('Add OpenProcesson MCP to this agent over Streamable HTTP at ') + endpoint + t('.'),
  t('Register a separate client for this host and OS user. Supply the hostname and username of the process running the agent. Leave unavailable fields blank.'),
  t('For Codex, set X-OpenProcesson-Hostname and X-OpenProcesson-Username in this server’s http_headers before registration. Let me enter any non-ASCII values on the authorization page.'),
  t('For mcporter, POST JSON to ') + location.origin + t('/oauth/register with client_name, redirect_uris (["http://127.0.0.1/callback"]), hostname and username. Set oauthClientId to the returned client_id and auth to oauth.'),
  t('Start OAuth so I can approve access in my browser. Keep tokens in the client’s private credential store.'),
  t('Call list_folders to verify the connection and check that create_diagram, edit_diagram, get_diagram and find_diagrams are available.'),
  t('Generate a unique requestId per create or edit. Reuse it and the same parameters on retries. Use graph for direct drawing or prompt to use my AI quota.'),
  t('Remember the returned id. Use edit_diagram for revisions to the same diagram. Create another diagram only when I ask for one. Use find_diagrams to look up an unknown id by name.'),
  t('Show the PNG and edit link after creating or editing a diagram. If the preview fails, retry only get_diagram with the id.'),
].join('\n')

function DeviceDetails({ item }: { item: Connection }) {
  return <>
    {item.hostname && <div>{t('Host: ')}<bdi>{item.hostname}</bdi></div>}
    {item.username && <div>{t('OS user: ')}<bdi>{item.username}</bdi></div>}
  </>
}

export function Connections() {
  const [open, show] = useState(false)
  return (
    <>
      <button type="button" className="nav" onClick={() => show(true)}>
        <Plug size={18} /> {t('Connect agent')}
      </button>
      {open && <ConnectionDialog close={() => show(false)} />}
    </>
  )
}

function ConnectionDialog({ close }: { close: () => void }) {
  const { message, modal } = App.useApp()
  const { md, lg } = Grid.useBreakpoint()
  const [connections, setConnections] = useState<Connection[]>()
  const [failure, setFailure] = useState('')
  const [manual, setManual] = useState('')
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const latestRequest = useRef(0)

  const keyword = query.trim().toLowerCase()
  const matches = connections?.filter(item =>
    [item.name, item.destination, item.hostname, item.username].some(value => value?.toLowerCase().includes(keyword)),
  )
  const lastPage = Math.max(1, Math.ceil((matches?.length ?? 0) / pageSize))
  useEffect(() => {
    setPage(current => Math.min(current, lastPage))
  }, [lastPage])

  async function refresh() {
    const request = ++latestRequest.current
    setLoading(true)
    try {
      const data = await api('connections')
      if (request !== latestRequest.current) return
      setConnections(data)
      setFailure('')
    } catch (error) {
      if (request === latestRequest.current) setFailure(error.message)
    } finally {
      if (request === latestRequest.current) setLoading(false)
    }
  }
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('focus', refresh)
      latestRequest.current++
    }
  }, [])

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setManual('')
      message.success(t('Copied'))
    } catch {
      setManual(text)
    }
  }
  function revoke(item: Connection) {
    modal.confirm({
      title: <>{t('Revoke access for “')}<bdi>{item.name}</bdi>{t('”?')}</>,
      content: (
        <div className="connection-confirm">
          <div>{t('Callback URL: ')}{item.destination}</div>
          <DeviceDetails item={item} />
          <div>{t('Authorized: ')}{date(item.created)}</div>
          <div>{t('This connection will stop working immediately. Reconnect to authorize it again.')}</div>
        </div>
      ),
      okText: t('Revoke'), okButtonProps: { danger: true }, cancelText: t('Cancel'),
      async onOk() {
        try {
          await api('connections/revoke', { id: item.id })
          await refresh()
        } catch (error) {
          message.error(error.message)
        }
      },
    })
  }

  return (
    <Modal open title={t('Connect agent')} width={920} style={{ top: '5vh' }} footer={null} onCancel={close}>
      <div className="connections">
        <p>{t('Send the setup instructions to an agent that supports MCP OAuth, or add this server URL in your client.')}</p>
        <div className="endpoint">
          <code>{endpoint}</code>
          <Button icon={<Copy size={15} />} onClick={() => copy(endpoint)}>{t('Copy URL')}</Button>
        </div>
        <Button type="primary" icon={<Copy size={16} />} onClick={() => copy(prompt)}>{t('Copy setup instructions')}</Button>
        {manual && <Input.TextArea readOnly aria-label={t('Copy manually')} value={manual} autoSize
          onFocus={event => event.target.select()} />}
        <p>{t('The instructions ask the agent for its hostname and OS username. Check or enter these on the authorization page, then select “Allow access”.')}</p>
        <div className="connection-heading">
          <strong>{t('Authorized connections')}</strong>
          {matches && !failure && <span role="status">{t(matches.length === 1 ? '{0} connection' : '{0} connections', matches.length)}</span>}
          <Input
            aria-label={t('Search by client, callback URL, host, or user')}
            placeholder={t('Search by client, callback URL, host, or user')}
            prefix={<Search size={15} />}
            allowClear
            value={query}
            onChange={event => {
              setQuery(event.target.value)
              setPage(1)
            }}
          />
          <Button type="text" loading={loading} icon={<RefreshCw size={15} />} onClick={refresh}>{t('Refresh')}</Button>
        </div>
        {failure ? <Alert type="error" message={t('Could not load connections: ') + failure} /> : !connections ? <Spin /> : (
          <Table<Connection>
            rowKey="id"
            size="small"
            tableLayout="fixed"
            loading={loading}
            dataSource={matches}
            locale={{ emptyText: connections.length ? t('No matching connections') : t('No agents connected') }}
            pagination={{
              current: page, pageSize, hideOnSinglePage: true, showSizeChanger: false,
              onChange: setPage,
            }}
            columns={[
              {
                title: t('Client / callback URL'),
                render: (_, item) => (
                  <div className="connection-info">
                    <strong dir="auto">{item.name}</strong>
                    <div>{item.destination}</div>
                    {!lg && <DeviceDetails item={item} />}
                    {!md && <>
                      <div>{t('Authorized on')} {date(item.created)}</div>
                      <div>{t('Expires on')} {date(item.expires)}</div>
                    </>}
                  </div>
                ),
              },
              {
                title: t('Host'), dataIndex: 'hostname', width: 140, hidden: !lg, className: 'connection-info',
                render: value => <bdi>{value}</bdi>,
              },
              {
                title: t('OS user'), dataIndex: 'username', width: 120, hidden: !lg, className: 'connection-info',
                render: value => <bdi>{value}</bdi>,
              },
              { title: t('Authorized'), dataIndex: 'created', width: 155, hidden: !md, render: date },
              { title: t('Expires'), dataIndex: 'expires', width: 155, hidden: !md, render: date },
              {
                title: t('Actions'), width: 88, align: 'center',
                render: (_, item) => (
                  <Button type="link" danger disabled={loading} onClick={() => revoke(item)}>{t('Revoke')}</Button>
                ),
              },
            ]}
          />
        )}
      </div>
    </Modal>
  )
}

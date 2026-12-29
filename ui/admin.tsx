import { t } from '../public/locale.js'
import React, { useEffect, useState } from 'react'
import {
  App,
  Button,
  Input,
  Form,
  InputNumber,
  Modal,
  Spin,
  Tag,
  Select,
  Checkbox,
  Empty,
  Space,
  Card,
  Result,
} from 'antd'
import {
  LayoutDashboard,
  SlidersHorizontal,
  Database,
  Users,
  RefreshCw,
  Boxes,
  LogOut,
} from 'lucide-react'
import { api, Logo, LanguageButton, date, Preview } from './shared'
import { AdminOverview, UserManagement } from './users'
const sections: any = {
  overview: [t('Overview'), LayoutDashboard],
  users: [t('Users'), Users],
  models: [t('Models'), Boxes],
  settings: [t('Drawing settings'), SlidersHorizontal],
  backups: [t('Backup and restore'), Database],
}
export default function Admin() {
  const { modal, message } = App.useApp()
  const [state, set] = useState<any>(),
    [failed, setFailed] = useState(false),
    [editor, edit] = useState<any>(null),
    [loading, busy] = useState(false)
  const tab = location.pathname.split('/')[2] || 'overview'
  const title = sections[tab]?.[0] || t('Overview')
  function error(e: any) {
    message.error(e.message)
  }
  async function refresh() {
    setFailed(false)
    try {
      set(await api('admin/state'))
    } catch (e) {
      setFailed(true)
      error(e)
    }
  }
  useEffect(() => {
    document.title = title + ' · OpenProcesson'
    if (tab !== 'users') {
      refresh()
    }
  }, [])
  async function perform(action: string, params: any = {}) {
    busy(true)
    try {
      const data = await api('admin/action', { action, ...params })
      if (action === 'test')
        modal.success({
          title: t('Drawing test passed'),
          content: (
            <>
              <p>
                {data.latency} ms · Token {data.tokens ?? t('Unavailable')}
              </p>
              <div style={{ height: 170 }}>
                <Preview doc={data.doc} />
              </div>
            </>
          ),
        })
      else if (action === 'verify')
        modal.success({
          title: t('Restore test passed'),
          content: t('Backup contains ') + data.count + t(' items. Folders and version history verified.'),
        })
      else message.success(action === 'draft' ? t('Draft saved. Test the connection before enabling it.') : t('Done'))
      edit(null)
      await refresh()
    } catch (e) {
      error(e)
    } finally {
      busy(false)
    }
  }
  const active = state?.profiles.find((p) => p.id === state.active)
  return (
    <div className="shell admin">
      <aside>
        <Logo href="/admin" />
        {Object.entries(sections).map(([k, [label, Icon]]: any) => (
          <a key={k} className={'nav ' + (tab === k ? 'active' : '')}
            href={'/admin/' + k} aria-current={tab === k ? 'page' : undefined}>
            <Icon size={18} />
            {label}
          </a>
        ))}
        <div className="bottom">
          <button
            className="nav"
            onClick={async () => {
              try {
                await api('session', { logout: true })
                window.dispatchEvent(new Event('admin-logout'))
                location.replace('/admin/login')
              } catch (e) {
                error(e)
              }
            }}
          >
            <LogOut size={18} />
            {t('Sign out of admin')}
          </button>
        </div>
      </aside>
      <main>
        <header>
          <h2>{title}</h2>
          {tab === 'overview' && (
            <Button icon={<RefreshCw size={15} />} onClick={refresh}>{t('Refresh')}</Button>
          )}
          <LanguageButton />
        </header>
        {tab === 'users' && <UserManagement />}
        {tab !== 'users' && !state && (failed
          ? <Result status="warning" title={t('Could not load admin data')} extra={<Button onClick={refresh}>{t('Retry')}</Button>} />
          : <Spin />)}
        {tab === 'overview' && state && <AdminOverview state={state} active={active} />}
        {tab === 'models' && state && (
          <>
            <Space wrap>
              <Button type="primary" onClick={() => edit({ timeout: 45 })}>
                {t('Add model')}
              </Button>
              <Button disabled={!active} onClick={() => perform('activate', { id: 'local' })}>
                {t('Pause assistant')}
              </Button>{' '}
              {t('Current default')}　{active?.name || t('Assistant paused')}
            </Space>
            <p>{t('The test sends a two-node drawing request. Your provider may charge for it. Editing a connection keeps the previous version for rollback.')}</p>
            {!state.profiles.length && <Empty description={t('No models configured')} />}
            {state.profiles.map((p: any) => (
              <Card
                key={p.id}
                title={
                  <>
                    {p.name}　
                    <Tag color={p.enabled ? 'blue' : 'default'}>
                      {p.id === state.active
                        ? t('Default')
                        : p.enabled
                          ? t('Enabled')
                          : p.tested
                            ? t('Tested')
                            : t('Draft')}
                    </Tag>
                  </>
                }
              >
                <p>
                  {p.model}　·　{p.url}　·　{p.hasKey ? t('Key saved') : t('No key')}　·　{p.timeout}s
                </p>
                <Space wrap>
                  <Button loading={loading} onClick={() => perform('test', { id: p.id })}>
                    {t('Test connection')}
                  </Button>
                  <Button
                    type="primary"
                    disabled={!p.tested || state.active === p.id || loading}
                    onClick={() => perform('activate', { id: p.id })}
                  >
                    {t('Set as default')}
                  </Button>
                  {p.id !== 'env' && (
                    <>
                      <Button onClick={() => edit(p)}>{t('Edit as new version')}</Button>
                      <Button
                        disabled={!p.tested || state.active === p.id}
                        onClick={() => perform(p.enabled ? 'disable' : 'enable', { id: p.id })}
                      >
                        {p.enabled ? t('Disable') : t('Enable')}
                      </Button>
                      <Button
                        danger
                        disabled={state.active === p.id}
                        onClick={() =>
                          modal.confirm({
                            title: t('Delete this model configuration?'),
                            onOk: () => perform('delete', { id: p.id }),
                          })
                        }
                      >
                        {t('Delete')}
                      </Button>
                    </>
                  )}
                </Space>
              </Card>
            ))}
            <Modal
              open={!!editor}
              title={t('Chat Completions compatible API')}
              footer={null}
              onCancel={() => edit(null)}
              destroyOnClose
            >
              {editor && (
                <Form
                  layout="vertical"
                  initialValues={editor}
                  onFinish={(values) => perform('draft', { ...values, id: editor.id })}
                >
                  {['name', 'url', 'model'].map((key, i) => (
                    <Form.Item
                      key={key}
                      label={[t('Connection name'), t('Full API URL'), t('Model ID')][i]}
                      name={key}
                      rules={[{ required: true, message: t('This field is required') }]}
                    >
                      <Input
                        placeholder={key === 'url' ? 'http://127.0.0.1:11434/v1/chat/completions' : ''}
                      />
                    </Form.Item>
                  ))}
                  <Form.Item
                    name="key"
                    label={editor.hasKey ? t('API key (leave blank to reuse)') : t('API key (optional)')}
                  >
                    <Input.Password autoComplete="new-password" />
                  </Form.Item>
                  {editor.hasKey && (
                    <Form.Item name="clear" valuePropName="checked">
                      <Checkbox>{t('Remove saved key')}</Checkbox>
                    </Form.Item>
                  )}
                  <Space wrap>
                    <Form.Item name="timeout" label={t('Timeout (seconds)')}>
                      <InputNumber min={2} max={120} />
                    </Form.Item>
                    <Form.Item name="temperature" label={t('Temperature')}>
                      <InputNumber min={0} max={2} step={0.1} />
                    </Form.Item>
                    <Form.Item name="maxTokens" label={t('Maximum output tokens')}>
                      <InputNumber min={128} max={100000} />
                    </Form.Item>
                  </Space>
                  <Button type="primary" htmlType="submit" loading={loading}>
                    {t('Save draft')}
                  </Button>
                </Form>
              )}
            </Modal>
          </>
        )}
        {tab === 'settings' && state && (
          <Card>
            <Form
              layout="vertical"
              initialValues={{
                retention: 30,
                limit: 100,
                daily: 20,
                interval: 0,
                ...state.preferences,
              }}
              onFinish={(v) => perform('settings', v)}
            >
              <Space wrap align="start">
                <Form.Item
                  name="delay"
                  label={t('Autosave delay after editing (ms)')}
                  extra={t('Continuous edits are saved every 30 seconds.')}
                >
                  <InputNumber min={200} max={10000} />
                </Form.Item>
                {[
                  ['retention', t('Snapshots per diagram'), 1, 200],
                  ['limit', t('Maximum generated nodes'), 2, 500],
                  ['daily', t('Daily AI requests per user (0 to disable)'), 0, 1000],
                ].map(([key, label, min, max]: any) => (
                  <Form.Item name={key} key={key} label={label}>
                    <InputNumber min={min} max={max} />
                  </Form.Item>
                ))}
              </Space>
              <Form.Item label={t('Drawing prompt')} name="prompt" extra={
                <details>
                  <summary style={{ cursor: 'pointer' }}>{t('View built-in diagram rules')}</summary>
                  <Input.TextArea readOnly rows={10} value={state.drawingGuide} aria-label={t('Built-in diagram rules')} />
                </details>
              }>
                <Input.TextArea rows={6} maxLength={4000} placeholder={t('Add instructions or leave blank to use the built-in rules')} />
              </Form.Item>
              <Form.Item name="interval" label={t('Backup schedule while running')}>
                <Select
                  options={[
                    { value: 0, label: t('Manual') },
                    { value: 24, label: t('Daily') },
                    { value: 168, label: t('Weekly') },
                  ]}
                />
              </Form.Item>
              <Button htmlType="submit" type="primary">
                {t('Save settings')}
              </Button>
            </Form>
          </Card>
        )}
        {tab === 'backups' && state && (
          <>
            <p>{t('Backups in the local data directory include files, folders, versions, and drawing settings. Store model keys and the admin password separately.')}</p>
            <Button type="primary" onClick={() => perform('backup')}>
              {t('Back up now')}
            </Button>
            {state.backups.map((file: string) => (
              <Card key={file}>
                <Space>
                  {date(Number(file.split('-')[1]))}
                  <Button onClick={() => perform('verify', { file })}>{t('Verify and test restore')}</Button>
                  <Button
                    danger
                    onClick={() =>
                      modal.confirm({
                        title: t('Restore the library from this backup?'),
                        content: t('OpenProcesson will back up the current library before replacing it.'),
                        okText: t('Restore'),
                        cancelText: t('Cancel'),
                        onOk: () => perform('restore', { file }),
                      })
                    }
                  >
                    {t('Restore')}
                  </Button>
                </Space>
              </Card>
            ))}
          </>
        )}
      </main>
    </div>
  )
}

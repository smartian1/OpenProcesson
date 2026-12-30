import enUS from 'antd/locale/en_US'
import zhCN from 'antd/locale/zh_CN'
import { language, t } from '../public/locale.js'
import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, Checkbox, Modal, Input, Select, Dropdown, App, ConfigProvider, Empty } from 'antd'
import {
  Plus,
  Upload,
  Clock3,
  Star,
  Files,
  Trash2,
  Blocks,
  Search,
  Grid2X2,
  List,
  ArrowDownUp,
  Ellipsis,
  Folder,
  FolderInput,
  FolderPlus,
  Workflow,
  ChevronRight,
  HardDrive,
  FilePlus2,
  CircleX,
} from 'lucide-react'
import { api, Logo, LanguageButton, Thumbnail, bytes, date, download } from './shared'
import { mermaidFlow, valid } from '../public/graph.js'
import { TemplateGallery } from './templates'
import { Connections } from './connections'
import './style.css'
const Admin = React.lazy(() => import('./admin'))
const tabs: any = {
  recent: [t('Recent'), Clock3],
  files: [t('My files'), Files],
  favorites: [t('Favorites'), Star],
  trash: [t('Trash'), Trash2],
  templates: [t('Templates'), Blocks],
}
const home = '/diagrams'
const viewKey = 'view:' + document.querySelector<HTMLMetaElement>('meta[name=workspace]')?.content
function Workspace() {
  const { message, modal } = App.useApp()
  const [listing, setListing] = useState<{ query: string; files: any[] }>({ query: '', files: [] }),
    [selected, select] = useState<string[]>([]),
    [q, search] = useState(''),
    [sort, order] = useState('modified')
  const [list, toggle] = useState(localStorage.getItem(viewKey) === 'list'),
    [dialog, show] = useState(''),
    [value, input] = useState(''),
    [targets, target] = useState<any[]>([])
  const [filter, filterBy] = useState('all')
  const [working, busy] = useState(false)
  const [history, setHistory] = useState<any[]>([]),
    [page, setPage] = useState(1)
  const parent = new URLSearchParams(location.search).get('folder')
  const tab = location.pathname.split('/').pop() || 'files'
  const section = tabs[tab] ? tab : 'files'
  useEffect(() => {
    document.title = tabs[section][0] + ' · OpenProcesson'
  }, [section])
  const trash = section === 'trash'
  const [personal, setPersonal] = useState(false)
  const gallery = section === 'templates' && !personal
  const fileQuery = gallery ? '' : q
  const activeQuery = useRef(fileQuery)
  const listingRequest = useRef(0)
  const { files: all } = listing
  const searching = listing.query !== fileQuery
  const fileSelection = section === 'files'
  const folders = all.filter((f) => f.kind === 'folder' && !f.deleted)
  function path(id: string | null) {
    const chain: any[] = []
    while (id) {
      const f = folders.find((x) => x.id === id)
      if (!f) break
      chain.unshift(f)
      id = f.parent
    }
    return chain
  }
  const folderUrl = (id: string | null) => (id ? home + '?folder=' + id : home)
  const visible = all
    .filter((f) => {
      if (searching) return false
      if (filter !== 'all' && filter !== f.kind) return false
      if (trash) return f.deleted && (!q || f.match)
      if (f.deleted || f.kind === 'component') return false
      if (section === 'templates') return !gallery && f.kind === 'template' && (!q || f.match)
      if (q) return !!f.match
      if (section === 'recent') return !!f.opened
      if (section === 'favorites') return f.favorite
      return f.parent === parent && f.kind !== 'template'
    })
    .sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, language)
        : b[section === 'recent' ? 'opened' : sort] - a[section === 'recent' ? 'opened' : sort],
    )
  const directory = visible.filter((f) => f.kind === 'folder')
  const cards = visible.filter((f) => f.kind !== 'folder').slice(0, page * 40)
  const shownFiles = cards.filter((f) => f.kind === 'doc')
  const selectedIds = new Set(selected)
  const chosen = (fileSelection ? [...directory, ...cards] : visible).filter((f) => selectedIds.has(f.id))
  const chosenFiles = chosen.filter((f) => f.kind === 'doc')
  const allShownSelected = shownFiles.length > 0 && chosenFiles.length === shownFiles.length
  const fileCount = all.filter((f) => f.kind === 'doc' && !f.deleted).length
  const transfer = dialog === 'Move or copy'
  const destination = transfer || dialog === 'Move to'

  useEffect(() => {
    if (fileSelection && chosen.length !== selected.length) select(chosen.map((f) => f.id))
  })

  function report(e: any) {
    message.error(e.message || t('Action failed'))
  }
  async function refresh() {
    const query = activeQuery.current
    const request = ++listingRequest.current
    try {
      const files = await api('files?q=' + encodeURIComponent(query))
      if (request === listingRequest.current) setListing({ query, files })
    } catch (e) {
      if (request === listingRequest.current) report(e)
    }
  }
  useEffect(() => {
    activeQuery.current = fileQuery
    const timer = setTimeout(refresh, 160)
    select([])
    setPage(1)
    return () => {
      clearTimeout(timer)
      listingRequest.current++
    }
  }, [fileQuery, gallery])
  useEffect(() => {
    if (location.hash.startsWith('#node=')) {
      location.replace('/editor/legacy' + location.hash)
      return
    }
    document.title = tabs[section][0] + ' · OpenProcesson'
  }, [])
  function open(f: any, target: '_self' | '_blank' = '_self') {
    if (trash) return
    if (f.kind === 'template' && target === '_self')
      return api('docs/' + f.id)
        .then((d) => create(d.doc))
        .catch(report)
    const url =
      f.kind === 'folder' ? folderUrl(f.id) : '/editor/' + f.id + (f.node ? '#node=' + f.node : '')
    if (target === '_blank') window.open(url, target, 'noopener')
    else location.href = url
  }
  function dialogFor(name: string, items: any[] = [], text = '') {
    target(items)
    input(text)
    show(name)
  }
  async function create(doc: any) {
    if (!valid(doc)) throw Error(t('Invalid diagram file'))
    const { id } = await api('files', {
      kind: 'doc',
      parent,
      name: doc.title,
      doc,
      requestId: crypto.randomUUID(),
    })
    location.href = '/editor/' + id
  }
  async function batch(action: string, items: any[], extra: any = {}) {
    await api('batch', { action, ids: items.map((f) => f.id), ...extra })
    select([])
    message.success(t('Done'))
    await refresh()
  }
  async function action(key: string, items: any[]) {
    const f = items[0]
    switch (key) {
      case 'open':
        return open(f)
      case 'newtab':
        return open(f, '_blank')
      case 'rename':
        return dialogFor('Rename', items, f.name)
      case 'move':
        return dialogFor('Move to', items)
      case 'history':
        setHistory(await api('docs/' + f.id + '/history'))
        return dialogFor('Version history', items)
      case 'link':
        await navigator.clipboard.writeText(location.origin + '/editor/' + f.id)
        message.success(t('Link copied'))
        return
      case 'export':
        for (const item of items) download(item.name, (await api('docs/' + item.id)).doc)
        return
      case 'info':
        modal.info({
          title: f.name,
          content: (
            <p>
              {t('My files /')}{' '}
              {path(f.parent)
                .map((s) => s.name)
                .join(' / ')}
              <br />
              {date(f.modified)} · {bytes(f.size)}
            </p>
          ),
        })
        return
      case 'trash':
      case 'purge':
        return modal.confirm({
          title:
            key === 'trash'
              ? t('Move the selected items to trash? ({0})', items.length)
              : t('Permanently delete the selected items? ({0})', items.length),
          content: items.some((item) => item.kind === 'folder') ? t('This includes everything inside the selected folders.') : undefined,
          okText: key === 'trash' ? t('Move to trash') : t('Delete permanently'),
          cancelText: t('Cancel'),
          okButtonProps: { danger: true },
          onOk: () => batch(key, items).catch(report),
        })
      default:
        return batch(key, items, { favorite: !f.favorite })
    }
  }
  function menu(items: any[]) {
    const f = items[0],
      single = items.length === 1,
      docs = items.every((x) => x.kind !== 'folder')
    const entries: any[] = trash
      ? [
          ['restore', t('Restore')],
          ['purge', t('Delete permanently')],
        ]
      : [
          single && ['open', f.kind === 'template' ? t('Create from template') : t('Open')],
          single && docs && ['newtab', t('Open in new tab')],
          single && ['rename', t('Rename')],
          docs && ['copy', t('Make a copy')],
          ['move', t('Move to')],
          ['favorite', f.favorite ? t('Remove from favorites') : t('Add to favorites')],
          single && docs && ['link', t('Copy file link')],
          docs && ['export', t('Export JSON')],
          single && docs && ['template', t('Save as template')],
          single && docs && ['history', t('Version history')],
          single && ['info', t('File details')],
          ['trash', t('Move to trash')],
        ]
    return {
      items: entries
        .filter(Boolean)
        .map(([key, label]) => ({ key, label, danger: ['trash', 'purge'].includes(key) })),
      onClick: ({ key }: any) => action(key, items).catch(report),
    }
  }
  function toggleFile(id: string) {
    const shownIds = new Set(shownFiles.map((f) => f.id))
    select((previous) => {
      const ids = previous.filter((id) => shownIds.has(id))
      return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]
    })
  }
  function choose(e: React.MouseEvent, f: any) {
    const additive = e.ctrlKey || e.metaKey
    if (fileSelection && f.kind !== 'doc') {
      if (!additive && !e.shiftKey) select([f.id])
      return
    }
    const range = fileSelection ? shownFiles : visible
    const anchor = range.findIndex((x) => x.id === selected[0])
    if (e.shiftKey && anchor !== -1) {
      const end = range.indexOf(f)
      select(range.slice(Math.min(anchor, end), Math.max(anchor, end) + 1).map((x) => x.id))
    } else if (additive) {
      if (fileSelection) toggleFile(f.id)
      else select(selectedIds.has(f.id) ? selected.filter((id) => id !== f.id) : [...selected, f.id])
    } else select([f.id])
  }
  function card(f: any) {
    const folder = f.kind === 'folder',
      checked = selectedIds.has(f.id),
      items = checked ? chosen : [f]
    const count = folder ? all.filter(x => x.parent === f.id && !x.deleted).length : 0
    return (
      <Dropdown key={f.id} trigger={['contextMenu']} menu={menu(items)}>
        <article
          className={(folder ? 'folder' : 'card') + (checked ? ' checked' : '')}
          draggable={!trash}
          onDragStart={(e) =>
            e.dataTransfer.setData('text/plain', JSON.stringify(items.map((t) => t.id)))
          }
          onDragOver={(e) => folder && e.preventDefault()}
          onDrop={(e) => {
            if (!folder || trash) return
            e.preventDefault()
            try {
              const ids = JSON.parse(e.dataTransfer.getData('text/plain'))
              batch(
                'move',
                visible.filter((x) => ids.includes(x.id)),
                { parent: f.id },
              ).catch(report)
            } catch {
              report(Error(t('Select files from the workspace')))
            }
          }}
          onClick={(e) => {
            // Dropdown menu clicks bubble through React portals outside the card.
            if (!e.currentTarget.contains(e.target as Node)) return
            if (trash || f.kind === 'template' || e.ctrlKey || e.metaKey || e.shiftKey) return choose(e, f)
            if (e.detail <= 1) open(f, folder ? '_self' : '_blank')
          }}
          onContextMenu={() => {
            if (!checked) select([f.id])
          }}
          onDoubleClick={f.kind === 'template' ? () => open(f) : undefined}
        >
          {fileSelection && f.kind === 'doc' && (
            <span className="file-checkbox" onClick={(e) => e.stopPropagation()}>
              <Checkbox aria-label={t('Select {0}', f.name)} checked={checked} onChange={() => toggleFile(f.id)} />
            </span>
          )}
          {folder ? <Folder fill="#ffbf41" stroke="#ffbf41" size={23} /> : <Thumbnail file={f} />}
          <div className="caption">
            {!folder && <Workflow size={16} color="#1686fa" />}
            <b title={f.name}>{f.name}</b>
            {folder && <small>{t(count === 1 ? '{0} item' : '{0} items', count)}</small>}
            {f.favorite === 1 && <Star size={15} fill="#ffbf41" color="#ffbf41" />}
            <Dropdown menu={menu(items)} trigger={['click']}>
              <button
                className="dots"
                aria-label={f.name + t(' more options')}
                onClick={(e) => e.stopPropagation()}
              >
                <Ellipsis size={17} />
              </button>
            </Dropdown>
          </div>
          {!folder && (
            <small>
              {q
                ? [t('My files'), ...path(f.parent).map((f) => f.name), f.match].join(' / ')
                : (trash ? t('Deleted ') : t('Updated ')) + date(f.removed || f.modified)}
              {list ? ' · ' + bytes(f.size) : ''}
            </small>
          )}
        </article>
      </Dropdown>
    )
  }
  async function submit(operation?: 'move' | 'copy') {
    busy(true)
    try {
      if (dialog === 'New folder') {
        await api('files', { kind: 'folder', parent, name: value })
        await refresh()
      } else if (dialog === 'New flowchart') return await create({ title: value, nodes: [], edges: [] })
      else if (dialog === 'Rename') await batch('rename', targets, { name: value })
      else if (destination) await batch(operation ?? 'move', targets, { parent: value || null })
      show('')
    } catch (e) {
      report(e)
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      if (
        dialog ||
        document.querySelector('.ant-modal') ||
        !chosen.length ||
        (e.target as HTMLElement).matches('input,textarea')
      )
        return
      if (e.key === 'Escape') select([])
      if (e.key === 'F2' && chosen.length === 1) action('rename', chosen)
      if (e.key === 'Delete' && !trash) action('trash', chosen)
      if (e.ctrlKey && e.key === 'd' && !trash) {
        e.preventDefault()
        action('copy', chosen).catch(report)
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  })
  const newItems = [
    { key: 'New flowchart', label: t('Blank flowchart') },
    { key: 'New folder', label: t('Folder') },
    { key: 'Templates', label: t('New from template') },
  ]
  return (
    <div className={section === 'templates' ? 'shell template-shell' : 'shell'}>
      <aside>
        <Logo />
        <Dropdown
          trigger={['click']}
          menu={{
            items: newItems,
            onClick: ({ key }) => {
              if (key === 'Templates') location.href = '/templates'
              else dialogFor(key, [], key === 'New flowchart' ? t('Untitled flowchart') : '')
            },
          }}
        >
          <Button type="primary" icon={<Plus size={19} />}>
            {t('New')}
          </Button>
        </Dropdown>
        <Button icon={<Upload size={17} />} onClick={() => document.getElementById('import')!.click()}>
          {t('Import')}
        </Button>
        <input
          id="import"
          hidden
          type="file"
          accept=".json,.mmd,.txt,.mermaid"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              if (file.size > 2000000) throw Error(t('File too large'))
              const raw = await file.text()
              await create(file.name.endsWith('.json') ? JSON.parse(raw) : mermaidFlow(raw))
            } catch (err) {
              report(err)
            }
          }}
        />
        <a className={'nav ' + (section === 'templates' ? 'active' : '')} href="/templates">
          <Blocks size={18} />
          {t('New from template')}
        </a>
        <hr />
        {['recent', 'files', 'favorites', 'trash'].map((key) => {
          const [label, Icon] = tabs[key]
          return (
            <React.Fragment key={key}>
              {key === 'trash' && <hr />}
              <a
                className={'nav ' + (key === section ? 'active' : '')}
                href={key === 'files' ? home : home + '/' + key}
              >
                <Icon size={19} />
                {label}
              </a>
              {key === 'files' &&
                section === 'files' &&
                folders
                  .filter((f) => !f.parent || path(parent).some((p) => p.id === f.parent))
                  .map((f) => (
                    <a
                      className={'tree ' + (parent === f.id ? 'active' : '')}
                      style={{ paddingLeft: 38 + path(f.parent).length * 12 }}
                      key={f.id}
                      href={folderUrl(f.id)}
                    >
                      <Folder size={15} />
                      {f.name}
                    </a>
                  ))}
            </React.Fragment>
          )
        })}
        <Connections />
        <div className="bottom">
          <small>
            <HardDrive size={15} /> {t(fileCount === 1 ? '{0} file' : '{0} files', fileCount)} ·{' '}
            {bytes(all.reduce((s, f) => s + f.size, 0))}
          </small>
        </div>
      </aside>
      <main
        onClick={(e) => {
          if (!(e.target as Element).closest('article,button,.ant-dropdown,.ant-select,.batch-tools')) select([])
        }}
      >
        <header>
          <Input
            allowClear
            value={q}
            onChange={(e) => search(e.target.value)}
            prefix={<Search size={17} />}
            placeholder={gallery ? t('Search templates or categories') : t('Search files, folders, or diagram text')}
          />
          <LanguageButton />
        </header>
        {section === 'templates' && (
          <div className="template-tabs">
            <h2>{t('Templates')}</h2>
            <button aria-pressed={gallery} onClick={() => setPersonal(false)}>{t('Built-in templates')}</button>
            <button aria-pressed={personal} onClick={() => setPersonal(true)}>{t('My templates')}</button>
          </div>
        )}
        {!gallery && <div className="tools">
          {section !== 'templates' && <h2>
            {q ? (
              t('Search results')
            ) : (
              <>
                <a href={section === 'files' ? home : location.pathname}>{tabs[section][0]}</a>
                {path(parent).map((f) => (
                  <React.Fragment key={f.id}>
                    <ChevronRight size={18} />
                    <a href={folderUrl(f.id)}>{f.name}</a>
                  </React.Fragment>
                ))}
              </>
            )}
          </h2>}
          {chosen.length > 0 && !(fileSelection && chosenFiles.length > 0) && (
            <Dropdown trigger={['click']} menu={menu(chosen)}>
              <Button>{t('{0} selected', chosen.length)}</Button>
            </Dropdown>
          )}
          {!trash && !personal && (
            <Button
              title={t('New folder')}
              icon={<FolderPlus size={17} />}
              onClick={() => dialogFor('New folder')}
            />
          )}
          {!personal && <Select
            aria-label={t('Filter by type')}
            value={filter}
            onChange={(type) => {
              filterBy(type)
              select([])
              setPage(1)
            }}
            options={[
              { value: 'all', label: t('All types') },
              { value: 'doc', label: t('Diagram') },
              { value: 'folder', label: t('Folder') },
              { value: 'template', label: t('Template') },
            ]}
          />}
          <Dropdown
            trigger={['click']}
            menu={{
              selectedKeys: [sort],
              items: [
                { key: 'modified', label: t('Last modified') },
                { key: 'name', label: t('Name') },
                { key: 'size', label: t('Size') },
              ],
              onClick: ({ key }) => order(key),
            }}
          >
            <Button title={t('Sort')} icon={<ArrowDownUp size={17} />} />
          </Dropdown>
          <Button
            title={t('Switch view')}
            icon={list ? <Grid2X2 size={17} /> : <List size={18} />}
            onClick={() => {
              localStorage.setItem(viewKey, list ? 'grid' : 'list')
              toggle(!list)
            }}
          />
        </div>}
        {fileSelection && chosenFiles.length > 0 && (
          <div className="batch-tools" role="group" aria-label={t('Bulk actions')}>
            <Checkbox
              checked={allShownSelected}
              indeterminate={!allShownSelected}
              aria-checked={allShownSelected ? true : 'mixed'}
              onChange={() => select(allShownSelected ? [] : shownFiles.map((f) => f.id))}
            >
              {t('Select all')}
            </Checkbox>
            <span role="status">{t('{0} selected', chosenFiles.length)}</span>
            <Button
              type="text"
              icon={<FolderInput size={17} />}
              onClick={() => dialogFor('Move or copy', chosenFiles, parent ?? '')}
            >
              {t('Move or copy')}
            </Button>
            <Button type="text" danger icon={<Trash2 size={17} />} onClick={() => action('trash', chosenFiles)}>
              {t('Delete')}
            </Button>
            <Button type="text" icon={<CircleX size={17} />} onClick={() => select([])}>
              {t('Cancel selection')}
            </Button>
          </div>
        )}
        {gallery && <TemplateGallery query={q} create={create} />}
        {section === 'templates' && personal && !visible.length && (
          <Empty description={q ? t('No matching templates') : t('Choose “Save as template” from a file menu to reuse it here.')} />
        )}
        {!!directory.length && (
          <>
            <h4>{t('Folders')}</h4>
            <div className="cards">{directory.map(card)}</div>
          </>
        )}
        {!!cards.length && (
          <>
            {section !== 'templates' && <h4>{t('Files')}</h4>}
            <div className={list ? 'rows' : 'cards'}>{cards.map(card)}</div>
            {cards.length < visible.length - directory.length && (
              <Button onClick={() => setPage(page + 1)}>{t('Load more')}</Button>
            )}
          </>
        )}
        {!searching && !visible.length && section !== 'templates' && (
          <Empty description={q ? t('No matches found') : trash ? t('Trash is empty') : t('No files yet')}>
            {!trash && !q && (
              <Button
                type="primary"
                icon={<FilePlus2 size={16} />}
                onClick={() => dialogFor('New flowchart', [], t('Untitled flowchart'))}
              >
                {t('New flowchart')}
              </Button>
            )}
          </Empty>
        )}
      </main>
      <Modal
        title={t(dialog)}
        open={!!dialog}
        onCancel={() => {
          if (!working) show('')
        }}
        onOk={() => submit()}
        confirmLoading={working}
        okText={t('OK')}
        cancelText={t('Cancel')}
        footer={
          transfer ? [
            <Button key="cancel" disabled={working} onClick={() => show('')}>{t('Cancel')}</Button>,
            <Button key="copy" disabled={working} onClick={() => submit('copy')}>{t('Copy here')}</Button>,
            <Button key="move" disabled={working} type="primary" onClick={() => submit('move')}>{t('Move here')}</Button>,
          ] : dialog === 'Version history' ? null : undefined
        }
        destroyOnClose
      >
        {destination ? (
          <Select
            aria-label={t('Destination folder')}
            style={{ width: '100%' }}
            disabled={working}
            value={value}
            onChange={input}
            options={[
              { label: t('My files'), value: '' },
              ...folders.map((f) => ({
                label: path(f.id)
                  .map((p) => p.name)
                  .join(' / '),
                value: f.id,
              })),
            ]}
          />
        ) : dialog === 'Version history' ? (
          history.length ? (
            history.map((r) => (
              <p key={r.version}>
                {date(r.created)} {t('· Version')} {r.version}{' '}
                <Button
                  onClick={async () => {
                    const f = targets[0]
                    try {
                      await api('docs/' + f.id + '/restore', { target: r.version, version: f.version })
                      show('')
                      refresh()
                    } catch (e) {
                      report(e)
                    }
                  }}
                >
                  {t('Restore this version')}
                </Button>
              </p>
            ))
          ) : (
            <Empty description={t('No snapshots yet')} />
          )
        ) : (
          <Input
            autoFocus
            maxLength={100}
            onPressEnter={() => submit()}
            value={value}
            onChange={(e) => input(e.target.value)}
          />
        )}
      </Modal>
    </div>
  )
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider
    locale={language === 'zh-CN' ? zhCN : enUS}
    button={{ autoInsertSpace: false }}
    theme={{
      token: { colorPrimary: '#087df1', borderRadius: 7, fontFamily: 'Microsoft YaHei, sans-serif' },
    }}
  >
    <App>
      <React.Suspense fallback={t('Loading…')}>
        {location.pathname.startsWith('/admin') ? <Admin /> : <Workspace />}
      </React.Suspense>
    </App>
  </ConfigProvider>,
)

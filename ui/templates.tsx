import { t } from '../public/locale.js'
import React, { useEffect, useRef, useState } from 'react'
import { App, Button, Checkbox, Empty, Modal, Pagination, Spin } from 'antd'
import { Preview } from './shared'

type Template = {
  id: string
  category: string
  vip: boolean
  doc: { title: string; nodes: unknown[]; edges: unknown[]; canvasColor?: string }
}

type Results = {
  categories: string[]
  hasVip: boolean
  items: Template[]
  page: number
  size: number
  total: number
}

export function TemplateGallery({ query, create }: { query: string; create: (doc: Template['doc']) => Promise<void> }) {
  const { message } = App.useApp()
  const [category, setCategory] = useState('')
  const [vip, setVip] = useState(false)
  const [page, setPage] = useState(1)
  const [results, setResults] = useState<Results>()
  const [preview, setPreview] = useState<Template>()
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => setPage(1), [query, category, vip])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setFailed(false)
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: query, category, page: String(page), vip: vip ? '1' : '0' })
        const response = await fetch('/api/templates?' + params, { signal })
        if (!response.ok) throw Error()
        const data = await response.json()
        if (!signal.aborted) setResults(data)
      } catch {
        if (!signal.aborted) setFailed(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }, query ? 160 : 0)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [page, query, category, vip, retry])

  async function apply() {
    if (!preview || creating) return
    setCreating(true)
    try {
      await create(preview.doc)
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('Could not create diagram. Try again.'))
      setCreating(false)
    }
  }

  return (
    <section className="gallery">
      <div ref={top} className="gallery-filters" aria-label={t('Template categories')}>
        {['', ...(results?.categories || [])].map(name => (
          <button key={name} aria-pressed={category === name} onClick={() => setCategory(name)}>
            {name || t('All')}
          </button>
        ))}
      </div>
      <div className="gallery-count">
        <span aria-live="polite">{results && !failed ? t(results.total === 1 ? '{0} template' : '{0} templates', results.total) : ''}</span>
        {results?.hasVip && (
          <Checkbox checked={vip} onChange={e => setVip(e.target.checked)}>{t('VIP examples only')}</Checkbox>
        )}
      </div>
      <Spin spinning={loading}>
        {failed ? (
          <Empty description={t('Could not load templates')}><Button onClick={() => setRetry(retry + 1)}>{t('Retry')}</Button></Empty>
        ) : results && (
          <>
            {!results.total && <Empty description={t('No matching templates')} />}
            <div className="gallery-grid">
              {results.items.map(item => (
                <button className="gallery-card" key={item.id} title={item.doc.title} onClick={() => setPreview(item)}>
                  <div className="gallery-art" style={{ background: item.doc.canvasColor }}>
                    <Preview doc={item.doc} />
                  </div>
                  <div className="gallery-title">
                    <b>{item.doc.title}</b>
                    {item.vip && <span>{t('VIP example')}</span>}
                  </div>
                </button>
              ))}
            </div>
            <Pagination
              current={results.page} total={results.total} pageSize={results.size}
              showSizeChanger={false} hideOnSinglePage responsive
              onChange={next => {
                setPage(next)
                top.current?.closest('main')?.scrollTo(0, 0)
              }}
            />
          </>
        )}
      </Spin>
      <Modal
        open={!!preview} width={880} centered title={preview?.doc.title}
        onOk={apply} onCancel={() => setPreview(undefined)} confirmLoading={creating}
        okText={t('Use template')} cancelText={t('Cancel')}
      >
        {preview && (
          <div className="gallery-detail" style={{ background: preview.doc.canvasColor }}>
            <Preview doc={preview.doc} />
          </div>
        )}
      </Modal>
    </section>
  )
}

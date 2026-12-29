import { changeLanguage, language, t } from '../public/locale.js'
import React, { useEffect, useState } from 'react'
import { Preview } from '../public/preview'
import { Workflow } from 'lucide-react'
export { Preview }
export async function api(path: string, body?: any) {
  const response = await fetch(
    '/api/' + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
      : {},
  )
  if (response.status === 401 && location.pathname.startsWith('/admin')) {
    location.replace('/admin/login')
  }
  const data = await response.json()
  if (!response.ok) throw Error(data.message || t('Request failed'))
  return data
}
export function LanguageButton() {
  return (
    <button type="button" className="language" aria-label={t('Language')} onClick={changeLanguage}>
      {language === 'en' ? '中文' : 'English'}
    </button>
  )
}
export function Logo({ href = '/diagrams' }) {
  return (
    <a href={href} className="logo">
      <Workflow size={31} />
      Open<span>Processon</span>
    </a>
  )
}
export function Thumbnail({ file }: { file: any }) {
  const [doc, setDoc] = useState<any>(null)
  const ref = React.useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect()
        api('docs/' + file.id)
          .then((r) => {
            if (active) setDoc(r.doc)
          })
          .catch(() => {})
      }
    })
    observer.observe(ref.current!)
    return () => {
      active = false
      observer.disconnect()
    }
  }, [file.id, file.version])
  return (
    <div className="preview" ref={ref}>
      {doc && <Preview doc={doc} />}
    </div>
  )
}
export const date = (time: number) =>
  new Date(time).toLocaleString(language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
export const bytes = (n: number) =>
  n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.ceil((n || 0) / 1024) + ' KB'
export function download(name: string, data: any) {
  const a = document.createElement('a')
  a.download = name + '.json'
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ArrowRight, ArrowUpRight, Github, Workflow } from 'lucide-react'
import { language } from './locale.js'

const repository = 'https://github.com/smartian1/OpenProcesson'
const copy = {
  en: {
    title: 'OpenProcesson – Visual Mermaid Flowchart Editor with MCP',
    description: 'Import a Mermaid flowchart, drag its shapes and export PNG, SVG or JSON. Try the open-source editor without signing in, or connect an AI agent via MCP in your workspace.',
    heading: 'Visually edit',
    subject: 'Mermaid flowcharts',
    intro: 'Try the open-source editor without signing in. Drag shapes and export PNG, SVG or JSON. Sign in to let an AI agent edit your diagram via MCP.',
    login: 'Sign in',
    demo: 'Edit the example',
    github: 'View on GitHub',
    alt: 'Order checkout in OpenProcesson. Payment confirms the order. A timeout cancels it and releases stock.',
    importTitle: 'From code to canvas',
    importText: 'Choose Insert → Mermaid diagram and paste a flowchart. Each step becomes a separate shape. Double-click a label to rename it or drag a step to rearrange the flow.',
    importLink: 'Get the Mermaid example',
    agentTitle: 'Edit the same diagram with MCP',
    agentText: 'Export the example as JSON, sign in and import it into your workspace. Ask a connected agent to add “Send receipt” after “Confirm order” and keep the timeout branch. Refresh the same link to see the change.',
    agentLink: 'Connect an AI agent',
    source: 'Open source under the MIT License',
    host: 'Self-host OpenProcesson',
    demoTitle: 'Interactive Mermaid Flowchart Demo – OpenProcesson',
    demoDescription: 'Edit an order flowchart, import your own Mermaid flowchart and export a PNG, SVG or JSON file. Changes stay in your browser. No sign-in required.',
  },
  'zh-CN': {
    title: 'OpenProcesson · 开源 Mermaid 在线流程图编辑器，支持 MCP',
    description: '将 Mermaid 流程图导入可视化画布，拖动节点、双击改字，导出 PNG、SVG 或 JSON。免登录试画订单流程，登录后可通过 MCP 让 AI 修改同一张图。',
    heading: '拖拽编辑',
    subject: 'Mermaid 流程图',
    intro: '免登录试改这张订单流程图，拖动节点、双击改字，导出 PNG、SVG 或 JSON。登录后还可以通过 MCP 让 AI 接着改图。',
    login: '登录工作台',
    demo: '免登录试画',
    github: '查看 GitHub 源码',
    alt: 'OpenProcesson 订单流程图。付款成功后确认订单，超时则取消订单并释放库存。',
    importTitle: '从 Mermaid 代码到可编辑的画布',
    importText: '选择「插入 → Mermaid 绘图」，粘贴流程图代码。每个步骤都会变成独立图形，双击可以改字，拖动就能调整位置。',
    importLink: '获取订单流程图代码',
    agentTitle: '通过 MCP 让 AI 修改同一张图',
    agentText: '将示例导出为 JSON，登录后导入工作台。连接 AI 助手，告诉它「在确认订单后加一步发送回执，保留超时分支」。刷新原链接就能看到修改。',
    agentLink: '查看 MCP 连接方法',
    source: '基于 MIT 许可协议开源',
    host: '自行部署 OpenProcesson',
    demoTitle: '免登录试画 Mermaid 流程图 · OpenProcesson',
    demoDescription: '在线修改订单流程图，或导入自己的 Mermaid 流程图，导出 PNG、SVG 或 JSON。免登录试用，修改保存在当前浏览器。',
  },
}

type Locale = keyof typeof copy

function Metadata({ title, description, url, origin }: {
  title: string; description: string; url: string; origin: string
}) {
  return <>
    <title>{title}</title>
    <meta name="description" content={description} />
    <link rel="canonical" href={url} />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="OpenProcesson" />
    <meta property="og:title" content={title} />
    <meta property="og:description" content={description} />
    <meta property="og:url" content={url} />
    <meta property="og:image" content={origin + '/social-preview.png'} />
    <meta name="twitter:card" content="summary_large_image" />
  </>
}

export function demoMetadata(origin: string, locale: string) {
  const text = copy[locale === 'zh-CN' ? 'zh-CN' : 'en']
  return renderToStaticMarkup(
    <Metadata title={text.demoTitle} description={text.demoDescription} url={origin + '/demo'} origin={origin} />,
  )
}

export function homePage(origin: string, locale: Locale) {
  const text = copy[locale]
  const chinese = locale === 'zh-CN'
  const url = origin + (chinese ? '/zh' : '/')
  const preference = language() === locale ? '' : '?lang=' + locale
  const site = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'OpenProcesson',
    url: origin + '/',
    sameAs: repository,
  }
  return '<!doctype html>' + renderToStaticMarkup(
    <html lang={locale}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <Metadata title={text.title} description={text.description} url={url} origin={origin} />
        <link rel="alternate" hrefLang="en" href={origin + '/'} />
        <link rel="alternate" hrefLang="zh-Hans" href={origin + '/zh'} />
        <link rel="alternate" hrefLang="x-default" href={origin + '/'} />
        <link rel="stylesheet" href="/home.css" />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(site).replaceAll('<', '\\u003c') }} />
      </head>
      <body>
        <header>
          <div className="brand"><Workflow aria-hidden />OpenProcesson</div>
          <nav>
            {chinese ? <a href="/" hrefLang="en" lang="en">English</a> : <a href="/zh" hrefLang="zh-Hans" lang="zh-CN">中文</a>}
            <a href={'/diagrams' + preference}>{text.login} <ArrowRight size={16} aria-hidden /></a>
          </nav>
        </header>
        <main>
          <section className="hero">
            <h1>{text.heading} <span>{text.subject}</span></h1>
            <p>{text.intro}</p>
            <div className="actions">
              <a className="primary" href={'/demo' + preference}>{text.demo} <ArrowRight size={18} aria-hidden /></a>
              <a href={repository}><Github size={18} aria-hidden />{text.github}</a>
            </div>
            <a className="preview" href={'/demo' + preference} aria-label={text.demo}>
              <img width="2280" height="1350" src="/editor-preview.png" alt={text.alt} fetchPriority="high" />
            </a>
          </section>
          <div className="guides">
            <section>
              <h2>{text.importTitle}</h2>
              <p>{text.importText}</p>
              <a href={repository + '#import-a-mermaid-flowchart'}>{text.importLink} <ArrowUpRight size={16} aria-hidden /></a>
            </section>
            <section>
              <h2>{text.agentTitle}</h2>
              <p>{text.agentText}</p>
              <a href={repository + '#connect-an-agent'}>{text.agentLink} <ArrowUpRight size={16} aria-hidden /></a>
            </section>
          </div>
        </main>
        <footer>
          <a href={repository + '/blob/main/LICENSE'}>{text.source}</a>
          <a href={repository + '#run-locally'}>{text.host} <ArrowUpRight size={16} aria-hidden /></a>
        </footer>
      </body>
    </html>,
  )
}

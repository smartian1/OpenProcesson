import { readFileSync } from 'node:fs'
import { width, height } from '../public/routing.js'
import { language, t } from './locale.js'
import zh from './zh.js'
import { buildTemplate, catalog, englishLabel } from './templates.js'

export const drawingGuide = readFileSync(new URL('./drawing-prompt.txt', import.meta.url), 'utf8').trim()

export function currentGuide() {
  return language() === 'zh-CN' ? zh['Drawing guide'] : drawingGuide
}

export function customPrompt(value = '') {
  // Earlier versions persisted the form's flowchart placeholder on any settings save.
  if (typeof value !== 'string') return ''
  const text = value.trim().replace(/\bOpenProcess\b/, 'OpenProcesson')
  return text === '根据用户需求生成中文流程图。' || text === drawingGuide || text === zh['Drawing guide'] ? '' : value
}

// Use temporary references and omit sample copy. A semantic block represents
// a whole band, so a larger template cannot lose its final links to truncation.
function reference(entry: any) {
  if (entry.architecture) {
    const { rows, edges, frames } = entry.architecture
    const ids = new Map<string, string>()
    const structure = rows.map(row => row.map(({ id, role, items }) => {
      const key = 'a' + (ids.size + 1)
      ids.set(id, key)
      return { id: key, role, itemCount: items?.length }
    }))
    return {
      title: entry.title, layout: entry.layout, rows: structure, frames: frames?.map(({ rows }) => ({ rows })),
      edges: edges.map(({ from, to, role }) => ({ from: ids.get(from), to: ids.get(to), role })),
    }
  }
  const { nodes, edges } = buildTemplate(entry)
  const sample = nodes.slice(0, 32)
  const indices = new Map<string, number>(sample.map((n, i) => [n.id, i]))
  return {
    title: entry.title, layout: entry.layout,
    colors: entry.colors ?? [...new Set(nodes.map(n => n.color))],
    nodes: sample.map(n => [n.type, n.x, n.y, width(n) * 2, height(n) * 2]),
    edges: edges.filter(e => indices.has(e.from) && indices.has(e.to)).slice(0, 48)
      .map(e => [indices.get(e.from), indices.get(e.to)]),
  }
}

// A common diagram name can occur in several layouts (e.g. “flowchart” also names
// simple step lists). Prefer the relationship over incidental subject words.
const flowTemplates = ['选择结构流程图']
const sequenceTemplates = ['UML时序图']
const laneTemplates = ['水平布局泳道图']
const decisionFlow = /approval (?:flow|process)|troubleshooting|if .+ else|审批流程|评审流程|(?:排错|排查|排障|故障诊断)(?:的)?(?:流程|步骤|图)|判断.{0,18}是否|如果.{1,60}(?:否则|不然)/
const roleGrouping = /swim[ -]?lanes?|cross.functional|handoffs? between|泳道|跨岗位|跨部门交接|岗位交接|(?:按|根据|依照)(?:各|不同)?(?:岗位|部门|角色|负责人|责任人|参与方).{0,8}(?:分栏|分列|分行|分组|分工|分成.{0,3}[行列栏])/
const examples: [RegExp, string[]][] = [
  [/时序|顺序图|sequence diagram/, sequenceTemplates],
  [roleGrouping, laneTemplates],
  [/思维导图|脑图|mind map/, ['简约蓝风格-思维导图样式模板']],
  [decisionFlow, flowTemplates],
  [/(?:报文|消息|信令|请求)(?:的)?(?:往来|交互|交换|先后|顺序)|谁.{0,5}发给谁|(?:按时间|先后|依次).{0,16}(?:来回|回调|收发|交互)|(?:请求|调用|转发).{1,50}(?:回调|回复|回传|送回)/, sequenceTemplates],
  [/三次握手|四次挥手|协议交互|\b(?:tcp|tls|https|ssl)\b[^，。；\n]{0,30}(?:连接|断连|断开|握手|挥手|handshake|connection|teardown)/, sequenceTemplates],
  [/(?:客户端.{0,12}服务[端器]|服务[端器].{0,12}客户端).{0,12}(?:交互|通信|请求|响应|返回)/, sequenceTemplates],
  [/请求(?:与|和|及|[/、])(?:响应|返回)|(?:客户端|浏览器|调用方).{0,24}(?:请求|调用).{0,40}(?:响应|返回)/, sequenceTemplates],
  [/流程图|flowchart/, flowTemplates],
  [/org(?:anization(?:al)?)? chart|reporting structure|组织架构|汇报关系/, ['组织结构图']],
  [/network topology|网络拓扑|网络连接|network diagram/, ['Network diagram']],
  [/架构|分层|architecture/, ['系统架构图']],
  [/request.*response|请求.*(?:响应|返回)/, sequenceTemplates],
]

// Only a bare topic on the first turn needs this question. A named diagram,
// decision, protocol or sequence already tells us which relationship to draw.
export function flowQuestion(prompt: string) {
  const text = prompt.trim().replace(/\s+/g, '')
  const match = /^(?:请|麻烦)?(?:帮我|给我)?(?:画|绘制|生成)(?:一下|一?[个张幅])?(\p{Script=Han}{2,4}?)的?流程[。？！!?]?$/u.exec(text)
  const topic = match?.[1] ?? /^(?:please )?(?:draw|create|show)(?: me)? (?:an? |the )?([a-z]+) (?:flow|process)[.!?]?$/i.exec(prompt.trim())?.[1]
  if (!topic || examples.some(([pattern]) => pattern.test(prompt.toLowerCase()))) return ''
  return t('For “{0}”, should the diagram show user actions, handoffs between roles, or messages between systems?', topic)
}

const excludedType = /(?:avoid|without|no|do not use) (?:a )?(?:sequence diagram|flowchart)|(?:不要|不画|不用|不使用|不采用|避免|排除|禁止)[^，。；、\n]{0,12}?(?:sequence diagram|flowchart|图|流程|架构|时序)/g
const excludesSequence = /(?:时序|顺序图|sequence diagram)/
const forcesFlow = /普通(?:的)?流程图|(?:用|改成|画成|换成|只画)\s*流程图|\b(?:use|as)\s+(?:a\s+)?flowchart\b/

function candidates(prompt: string) {
  const text = prompt.toLowerCase()
  const noSequence = [...text.matchAll(excludedType)].some(([type]) => excludesSequence.test(type))
  const query = text.replace(excludedType, '')
  const named = catalog.filter(entry => entry.title !== '流程图' &&
      (query.includes(entry.title.toLowerCase()) || query.includes(englishLabel(entry.title).toLowerCase())) &&
      !(noSequence && entry.layout === 'sequence'))
    .sort((a, b) => b.title.length - a.title.length)
  const force = forcesFlow.test(query)
  if (!force && named.length && /template|参考|模板|模版|《/.test(query)) return { entries: [named[0]] }
  const match = examples.find(([pattern]) => pattern.test(query))?.[1] ??
    (/\b(?:flow|process|workflow)\b|流程|先.+再/.test(query) ? flowTemplates : undefined)
  const titles = force || (noSequence && match === sequenceTemplates) ? flowTemplates : match
  const defaults = titles ? catalog.filter(e => titles.includes(e.title)) : named.slice(0, 1)
  if (defaults[0]?.layout === 'architecture' && /monitoring|troubleshooting|监控|排错|巡检/.test(query) && /agent|智能体/.test(query)) {
    return { entries: catalog.filter(entry => entry.architecture) }
  }
  const specific = named.find(entry => defaults.some(e => e.layout === entry.layout))
  if (specific) return { entries: [specific] }
  if (titles === laneTemplates && /vertical|columns|垂直|竖向|纵向|竖版|分栏|分列|分成.{0,3}[列栏]/.test(query)) {
    return { entries: catalog.filter(e => e.title === '垂直布局泳道图') }
  }
  // Let the model compile exchanges even without a matching example.
  const allowSequence = !noSequence && !force && !decisionFlow.test(query) &&
    (!defaults.length || titles === flowTemplates)
  return { entries: defaults, allowSequence }
}

const architectureFormat = `For new layered architectures prefer architecture instead of nodes/edges or addNodes/addEdges. Keep the required plan and reply. The editor draws the shapes, links and legend.
{"architecture":{"title":"System architecture","rows":[[{"id":"a1","role":"primary","label":"System","caption":"Purpose"}],[{"id":"a2","role":"layer","label":"Services","items":[{"label":"Module","caption":"Function"}]}]],"edges":[{"from":"a1","to":"a2","role":"flow","label":""}]}}
Order rows top to bottom and blocks left to right. Give each block a unique id, role and label. Standalone roles are input, primary, output and blocked. Group roles are layer, guard and data. List all group members in items. Members and standalone blocks can have a short caption on the second line. Omit coordinates and styles. itemCount is only an example.
Use "frames":[{"label":"Scope","rows":[1,2]}] only for explicitly requested shared scopes. Include whole rows, indexed from zero, without overlap.
Connect block IDs only. Use flow for ordinary links, allow for successful checks and deny for rejections. Use brief labels only when needed. Omit guard, allow, deny and blocked unless justified by the request. Use the regular format for other layouts or custom styles.`

const sequenceFormat = `On a blank canvas use sequence instead of nodes/edges or addNodes/addEdges. Keep the required plan and reply. The editor positions participants, lifelines, arrows and notes.
{"sequence":{"title":"Request and response","participants":[{"id":"client","label":"Client"},{"id":"server","label":"Server"}],"steps":[{"kind":"message","from":"client","to":"server","label":"Request"},{"kind":"note","on":"server","label":"Processing"},{"kind":"message","from":"server","to":"client","label":"Result","style":"dash"},{"kind":"span","from":"client","to":"server","label":"Complete"}]}}
Use at least two participants in left-to-right order with unique alphanumeric, underscore or hyphen IDs. Include nonempty chronological steps. A message links distinct participants with one line of text. Use solid for calls, dash for replies and async for asynchronous notifications. A note marks one participant’s state using on. A span covers two distinct participants and the lifelines between them. Notes and spans can use two lines. Preserve actual message order, direction and states. Budget two shapes for the title, two for each participant and each message, and one per note or span. Mention the sequence diagram in reply when requested.`

const swimlaneFormat = `On a blank canvas use swimlane instead of other node or edge fields for role-based workflows. The editor handles layout.
{"swimlane":{"title":"Roles","direction":"vertical","lanes":[{"label":"Requester","nodes":["s1"]},{"label":"Reviewer","nodes":["s2"]}],"nodes":[{"id":"s1","label":"Submit","type":"rect"},{"id":"s2","label":"Approved?","type":"diamond"}],"edges":[{"from":"s1","to":"s2","label":""}]}}
Use vertical for role columns and horizontal for rows. Give each step a unique id and exactly one lane. List steps in order. Use rect for actions, diamond for decisions and pill for endpoints. Edges reference step IDs. Label branches and include returns and resubmissions. Allow two additional shapes for each role and the title.`

export function drawingInstructions(prompt: string, custom: string, includeTemplates: boolean, blank = true) {
  const { entries, allowSequence } = includeTemplates ? candidates(prompt) : { entries: [] }
  const references = entries.slice(0, 2).map(entry =>
    blank && ['sequence', 'lanes'].includes(entry.layout) ? { title: entry.title, layout: entry.layout } : reference(entry)
  )
  if (language() === 'en') {
    for (const ref of references) ref.title = englishLabel(ref.title)
  }
  return [
    currentGuide(),
    references.length ? t('Template references (structure only)') + JSON.stringify(references) : '',
    blank && references.some(ref => ref.layout === 'architecture') ? architectureFormat : '',
    blank && (allowSequence || references.some(ref => ref.layout === 'sequence')) ? sequenceFormat : '',
    blank && references.some(ref => ref.layout === 'lanes') ? swimlaneFormat : '',
    customPrompt(custom),
  ].filter(Boolean).join('\n\n')
}

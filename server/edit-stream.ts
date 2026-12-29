import { t } from './locale.js'
import type { IncomingMessage } from 'node:http'
import { JSONParser } from '@streamparser/json'
import { createParser } from 'eventsource-parser'
import { check } from './store.js'

export type EditStream = {
  signal: AbortSignal
  progress: (status: string, plan?: string) => void
  thinking?: (text: string) => void
}

export function thinkingText(message: any): string {
  const text = message?.reasoning_content || message?.reasoning
  return typeof text === 'string' ? text : ''
}

// Preview only public plan text and completed operations. The final patch is
// parsed and validated separately, including scope, size and version checks.
function previewPatch({ progress }: EditStream) {
  const parser = new JSONParser({
    paths: ['$.plan', '$.nodes.*', '$.addNodes.*', '$.deleteNodes.*',
      '$.edges.*', '$.addEdges.*', '$.deleteEdges.*',
      '$.architecture.rows.*.*', '$.architecture.rows.*.*.items.*', '$.architecture.edges.*', '$.architecture.frames.*',
      '$.swimlane.title', '$.swimlane.lanes.*', '$.swimlane.nodes.*', '$.swimlane.edges.*',
      '$.sequence.title', '$.sequence.participants.*', '$.sequence.steps.*'],
    emitPartialTokens: true,
    emitPartialValues: true,
    keepStack: false,
  })
  let nodes = 0
  let edges = 0
  let plan = ''
  function reportCounts() {
    progress(t('Planned {0} and {1}',
      t(nodes === 1 ? '{0} shape' : '{0} shapes', nodes),
      t(edges === 1 ? '{0} connector' : '{0} connectors', edges)))
  }
  parser.onValue = ({ key, value, stack, partial }) => {
    if (key === 'plan' && typeof value === 'string') {
      // Bound repeated partial snapshots, then deliver the complete field once.
      if (partial && value.length > 400) return
      if (value !== plan) progress(t('Planning your diagram'), value)
      plan = value
    } else if (!partial && stack[1]?.key === 'sequence') {
      const message = value && typeof value === 'object' && 'kind' in value && value.kind === 'message'
      if (typeof key === 'number' && (stack[2]?.key === 'participants' || message)) {
        nodes += 2
        edges++
      } else nodes += key === 'title' ? 2 : 1
      reportCounts()
    } else if (!partial && key === 'title') {
      nodes += 2
      reportCounts()
    } else if (!partial && typeof key === 'number') {
      const field = ['architecture', 'swimlane'].includes(String(stack[1].key)) ? stack[2].key : stack[1].key
      if (field === 'edges' || field === 'addEdges' || field === 'deleteEdges') edges++
      else if (field === 'lanes') nodes += 2
      else nodes++
      reportCounts()
    }
  }
  return parser
}

export async function readEditStream(
  response: IncomingMessage, stream: EditStream, onUsage: (usage: any) => void,
) {
  let preview: JSONParser | null = previewPatch(stream)
  let contentBytes = 0
  let content = ''
  let started = false
  let thinkingChars = 0
  let lastUpdate = 0
  let done = false
  let stopped = false
  let incomplete = false
  const parser = createParser({
    onEvent({ data }) {
      if (done) return
      if (data.trim() === '[DONE]') {
        done = true
        return
      }
      const event = JSON.parse(data)
      if (event.usage) onUsage(event.usage)
      if (event.error) throw Error(t('Model returned an error'))
      const choice = event.choices?.[0]
      if (!choice || incomplete) return
      if (choice.finish_reason) {
        // A length-limited response may still have a final usage-only chunk.
        if (choice.finish_reason !== 'stop') {
          incomplete = true
          return
        }
        stopped = true
      }
      const thinking = thinkingText(choice.delta)
      if (thinking) stream.thinking?.(thinking)
      if (!started && thinking) {
        thinkingChars += thinking.length
        const now = Date.now()
        if (now - lastUpdate >= 500) {
          stream.progress(t('Thinking · {0} characters processed', thinkingChars))
          lastUpdate = now
        }
      }
      const delta = choice.delta?.content
      if (!delta || typeof delta !== 'string') return
      contentBytes += Buffer.byteLength(delta)
      check(contentBytes <= 2000000, t('Model response too large'), 502)
      content += delta
      if (!preview || preview.isEnded) return
      let fragment = delta
      if (!started) {
        if (!delta.includes('{')) return
        fragment = content.replace(/^\s*\x60{3}(json)?\s*/, '')
        started = true
        stream.progress(t('Generating a drawing plan'))
      }
      try {
        preview.write(fragment)
      } catch {
        // A trailing Markdown fence may share the last chunk with the JSON.
        // Leave the authoritative parse to runModel.
        preview = null
      }
    },
  })
  let received = 0
  response.setEncoding('utf8')
  for await (const chunk of response) {
    received += Buffer.byteLength(chunk)
    check(received <= 16000000, t('Model response too large'), 502)
    parser.feed(chunk)
    if (done) break
  }
  check(!incomplete, t('Incomplete model output. Simplify your request and retry.'), 502)
  check(stopped || done, t('Model disconnected. Send again.'), 502)
  return content
}

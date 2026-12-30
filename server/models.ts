import { language, t } from './locale.js'
import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { join } from 'node:path'
import ipaddr from 'ipaddr.js'
import { check, get, set, rows, one, run, transaction, log, recordActivity } from './store.js'
import { fields, newEdgeKeys, nodeKeys, prepareEdit } from './edit.js'
import { drawingInstructions, flowQuestion } from './drawing.js'
import { buildArchitecture } from './architecture.js'
import { buildSequence } from './sequence.js'
import { buildSwimlane } from './swimlanes.js'
import { readEditStream, thinkingText, type EditStream } from './edit-stream.js'
import { valid, shapes, layout } from '../public/graph.js'

const { MODEL_URL, MODEL_NAME, MODEL_KEY } = process.env
const environment =
  MODEL_URL && MODEL_NAME
    ? {
        id: 'env',
        name: 'Environment configuration',
        url: MODEL_URL,
        model: MODEL_NAME,
        timeout: 45,
        enabled: true,
        tested: true,
        hasKey: !!MODEL_KEY,
      }
    : null
export function active() {
  return get('active') ?? environment?.id ?? choices()[0]?.id ?? 'local'
}
export function profiles() {
  const list = rows('SELECT * FROM profiles ORDER BY rowid DESC').map((row) => ({
    ...JSON.parse(row.config),
    id: row.id,
    enabled: !!row.enabled,
    tested: !!row.tested,
    hasKey: !!row.secret,
  }))
  if (environment) list.push({ ...environment, name: t(environment.name) })
  return list
}
export function choices() {
  return profiles()
    .filter((p) => p.enabled)
    .map(({ id, name, model }) => ({ id, name, model }))
}
function modelKey() {
  const directory = process.env.CREDENTIALS_DIRECTORY
  check(directory, t('Configure the model-key service credential or set model environment variables.'), 503)
  let key: Buffer
  try {
    key = readFileSync(join(directory, 'model-key'))
  } catch {
    check(false, t('Could not read the model-key service credential.'), 503)
  }
  check(key.length === 32, t('Invalid model-key credential length.'), 503)
  return key
}

export function protect(input: string, url: string, decode = false) {
  if (!input) return ''
  if (process.platform === 'win32') return windowsProtect(input, decode)

  // Bind the secret to its destination, including across edits saved as new profiles.
  const key = modelKey()
  const destination = Buffer.from(url)
  if (!decode) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(destination)
    const ciphertext = Buffer.concat([cipher.update(input, 'utf8'), cipher.final()])
    return 'v1:' + Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString('base64')
  }

  const invalid = t('Could not read the key. Check service credentials or enter the key again.')
  check(input.startsWith('v1:'), invalid)
  const bytes = Buffer.from(input.slice(3), 'base64')
  check(bytes.length > 28, invalid)
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAAD(destination)
    decipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    check(false, invalid)
  }
}

function windowsProtect(input: string, decode: boolean) {
  const script = `$ErrorActionPreference='Stop'
 Add-Type -AssemblyName System.Security
 $s=[Console]::In.ReadToEnd()
 $scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser
 ${decode ? '[Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($s),$null,$scope))' : '[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($s),$null,$scope))'}`
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 8000,
  })
  check(result.status === 0 && result.stdout.trim(), t('Could not access Windows credentials. Enter the key again.'))
  return result.stdout.trim()
}
function endpoint(url: string) {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    throw Object.assign(Error(t('Enter the full API URL.')), { expected: true, statusCode: 400 })
  }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
  check(
    !target.username &&
      !target.password &&
      !target.search &&
      !target.hash &&
      (target.protocol === 'https:' || (local && target.protocol === 'http:')),
    t('Use an HTTPS or loopback URL. Enter the key in its own field.'),
  )
  return { target, local }
}
export function draft(body: any) {
  const { name, url, model, timeout = 45, temperature, maxTokens } = body
  check(
    [name, url, model].every((s) => typeof s === 'string' && s.trim() && s.length <= 500),
    t('Enter a connection name, full API URL, and model ID.'),
  )
  endpoint(url)
  check(Number.isInteger(timeout) && timeout >= 2 && timeout <= 120, t('Timeout must be between 2 and 120 seconds.'))
  check(
    temperature == null || (typeof temperature === 'number' && temperature >= 0 && temperature <= 2),
    t('Invalid temperature'),
  )
  check(
    maxTokens == null || (Number.isInteger(maxTokens) && maxTokens >= 128 && maxTokens <= 100000),
    t('Invalid output limit'),
  )
  const id = randomUUID()
  const old = body.id && one('SELECT * FROM profiles WHERE id=?', body.id)
  let secret = ''
  if (body.key) {
    check(typeof body.key === 'string' && /^[\x21-\x7e]+$/.test(body.key.trim()), t('Invalid API key format'))
    secret = protect(body.key.trim(), url)
  } else if (old?.secret && !body.clear) {
    check(JSON.parse(old.config).url === url, t('Reenter or clear the key after changing the API URL.'))
    secret = old.secret
  }
  run(
    'INSERT INTO profiles(id,config,secret) VALUES(?,?,?)',
    id,
    JSON.stringify({ name, url, model, timeout, temperature, maxTokens }),
    secret,
  )
  log(t('Save model draft'), name)
  return { id }
}
async function request(
  profile: any, key: string, messages: any[], onUsage: (usage: any) => void,
  timeout: AbortSignal, stream?: EditStream,
) {
  const { target, local } = endpoint(profile.url)
  // Resolve the API base only for the request. Stored keys are bound to the original URL.
  if (target.pathname === '/v1' || target.pathname === '/v1/') {
    target.pathname = '/v1/chat/completions'
  }
  const host = target.hostname.replace(/^\[|\]$/g, '')
  const { address, family } = await lookup(host)
  const range = ipaddr.process(address).range()
  check(local ? range === 'loopback' : range === 'unicast', t('Use a public HTTPS or local model endpoint.'))
  const payload = JSON.stringify({
    model: profile.model,
    temperature: profile.temperature ?? undefined,
    max_tokens: profile.maxTokens ?? undefined,
    stream: stream ? true : undefined,
    stream_options: stream ? { include_usage: true } : undefined,
    messages,
  })
  const transport = target.protocol === 'https:' ? https : http
  const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = transport.request(
      target,
      {
        method: 'POST',
        agent: false,
        family,
        lookup: (_host, _options, callback) => callback(null, address, family),
        signal: stream ? AbortSignal.any([stream.signal, timeout]) : timeout,
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { Authorization: 'Bearer ' + key } : {}),
        },
      },
      resolve,
    )
    req.on('error', reject)
    req.end(payload)
  })
  if (response.statusCode !== 200) {
    response.destroy()
    throw Error('HTTP ' + response.statusCode)
  }
  try {
    if (stream && response.headers['content-type']?.startsWith('text/event-stream')) {
      return await readEditStream(response, stream, onUsage)
    }
    // Gateways that ignore the stream option still return a single completion.
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of response) {
      length += chunk.length
      check(length <= 2000000, t('Model response too large'), 502)
      chunks.push(chunk)
    }
    const result = JSON.parse(Buffer.concat(chunks).toString())
    if (result.usage) onUsage(result.usage)
    const message = result.choices[0].message
    const thinking = thinkingText(message)
    if (thinking) stream?.thinking?.(thinking)
    return message.content
  } catch (error) {
    check(!timeout.aborted, t('Request timed out'), 502)
    throw error
  }
}
export const defaultDaily = 20
// Count each user submission once, including failed generations.
function countDaily(user: string, onCharge?: () => void) {
  const limit = get('preferences', {}).daily ?? defaultDaily
  return transaction(() => {
    const day = recordActivity(user, 'request')
    run('DELETE FROM generation_usage WHERE day<?', day)
    const used = one('SELECT count FROM generation_usage WHERE user=? AND day=?', user, day)?.count || 0
    check(limit, t('AI generation disabled by the administrator.'), 429)
    check(used < limit, t('Daily AI quota reached ({0} per day). Try again tomorrow.',
      t(limit === 1 ? '{0} request' : '{0} requests', limit)), 429)
    run(`INSERT INTO generation_usage VALUES(?,?,1)
      ON CONFLICT(user,day) DO UPDATE SET count=count+1`, user, day)
    onCharge?.()
    return day
  })
}

function validTokens(value: number) {
  return Number.isSafeInteger(value) && value >= 0
}

async function runModel<T>(
  id: string, prompt: string, user: string, test: boolean,
  instructions: string, messages: any[], apply: (output: any, retry: boolean) => T,
  options: { includeTemplates?: boolean, stream?: EditStream, blank?: boolean, adviceOnly?: boolean, onCharge?: () => void } = {},
) {
  const { includeTemplates = true, stream, blank = true, adviceOnly } = options
  const profile = profiles().find((p) => p.id === id)
  check(profile && (test || profile.enabled), t('Drawing assistant unavailable. Contact your administrator.'))
  check(typeof prompt === 'string' && prompt.trim() && prompt.length <= 4000, t('Enter 1 to 4000 characters.'))
  const day = test ? null : countDaily(user, options.onCharge)
  let tokens: number | null = null
  const start = Date.now(),
    action = test ? t('Connection test') : t('Draw')
  try {
    const secret =
      id === 'env'
        ? MODEL_KEY
        : protect(one('SELECT secret FROM profiles WHERE id=?', id).secret, profile.url, true)
    const guide = test ? '' : drawingInstructions(prompt, get('preferences', {}).prompt, includeTemplates, blank)
    const outputLanguage = language() === 'zh-CN' ? 'Simplified Chinese' : 'English'
    const languageRule = 'Use ' + outputLanguage + ' for new labels, plans and replies unless the user requests another language. Preserve existing text unless asked to change it.'
    stream?.progress(adviceOnly ? t('Analyzing the canvas and diagram type') : t('Analyzing your request'))
    const conversation = [
      { role: 'system', content: [guide, instructions, languageRule].filter(Boolean).join('\n\n') },
      ...messages,
    ]
    const budget = profile.timeout * 1000
    const timeout = AbortSignal.timeout(budget)
    let output: T
    for (let attempt = 0; attempt < 2; attempt++) {
      // Each provider call can repeat a cumulative snapshot. Add only its last
      // valid report to the usage of earlier calls, including on interruption.
      const previous = tokens ?? 0
      const content = await request(profile, secret || '', conversation, usage => {
        const { total_tokens, prompt_tokens, completion_tokens } = usage
        let total = total_tokens
        if (!validTokens(total)) {
          if (!validTokens(prompt_tokens) || !validTokens(completion_tokens)) return
          total = prompt_tokens + completion_tokens
        }
        if (validTokens(previous + total)) tokens = previous + total
      }, timeout, stream)
      try {
        check(typeof content === 'string', t('The model returned no diagram content.'))
        const graph = JSON.parse(content.replace(/^\s*\x60{3}(json)?|\x60{3}\s*$/g, ''))
        if (!adviceOnly) stream?.progress(t('Checking shapes and connectors'), typeof graph?.plan === 'string' ? graph.plan : undefined)
        output = apply(graph, attempt > 0)
        break
      } catch (error: any) {
        // Retry only completed outputs on a fresh canvas. Transport errors,
        // partial streams and edits to existing objects never enter this path.
        if (attempt || test || !blank || adviceOnly || stream?.signal.aborted || timeout.aborted ||
          budget - (Date.now() - start) < 2000) throw error
        const problem = error.expected ? error.message : error instanceof SyntaxError
          ? t('Incomplete JSON output') : t('Invalid diagram structure or field type')
        stream?.progress(t('Validation failed. Correcting automatically.'))
        if (typeof content === 'string' && content.length <= 32000) {
          conversation.push({ role: 'assistant', content })
        }
        conversation.push({ role: 'user', content: t('The last drawing failed validation because ') + problem +
          t('. Return a complete valid JSON object for the original request. Verify fields, IDs, references, and counts. Return JSON only.') })
      }
    }
    if (test) run('UPDATE profiles SET tested=1 WHERE id=?', id)
    const latency = Date.now() - start
    log(action, profile.model, t('Success'), latency, tokens)
    return { ...output, latency, tokens }
  } catch (err: any) {
    const status = stream?.signal.aborted ? t('Client disconnected') : err.expected
      ? err.message
      : err.name === 'AbortError'
        ? t('Request timed out')
        : /^HTTP \d+$/.test(err.message)
          ? err.message
          : err.code
            ? t('Network connection failed')
            : t('Invalid model response format')
    log(action, profile.model, status, Date.now() - start, tokens)
    check(false, status, 502)
  } finally {
    // Model usage still applies if the generated edit failed validation.
    if (day && tokens !== null) {
      run(`UPDATE user_activity SET tokens=tokens+?, reported=reported+1
        WHERE user=? AND day=?`, tokens, user, day)
    }
  }
}
export function drawingDocument(graph: any, limit: number) {
  const positioned = graph.nodes.every((n: any) => Number.isFinite(n.x) && Number.isFinite(n.y))
  const doc = {
    title: graph.title,
    nodes: graph.nodes.map((node: any) => ({
      id: node.id, x: 0, y: 0, color: node.type === 'diamond' ? '#fff0cc' : '#e1edff',
      ...fields(node, nodeKeys),
    })),
    edges: graph.edges.map((edge: any) => ({
      from: edge.from, to: edge.to, ...fields(edge, newEdgeKeys), label: edge.label ?? '',
    })),
  }
  check(
    valid(doc) && doc.nodes.length > 0 && doc.nodes.length <= limit,
    t('Invalid diagram structure or size'),
  )
  if (!positioned) {
    layout(doc)
    check(valid(doc), t('Invalid diagram structure or size'))
  }
  return doc
}

export async function generate(id: string, prompt: string, test = false, user = '', onCharge?: () => void) {
  const spec =
    'Return JSON only. Prefer a provided compact architecture, sequence or swimlane format for new diagrams of those types. Otherwise use {"title":"Title","nodes":[{"id":"s1","label":"Component","type":"box","x":0,"y":0,"boxWidth":170,"boxHeight":58}],"edges":[]}. Edges use from, to and label. Use alphanumeric node IDs and connect distinct existing nodes. Use #rrggbb colors. Allowed types include ' +
    Object.keys(shapes)
      .filter((k) => k !== 'image')
      .join(',')
  return runModel(id, prompt, user, test, spec, [{ role: 'user', content: prompt }], graph => {
    const limit = get('preferences', {}).limit || 100
    if (!test && graph?.sequence !== undefined) graph = buildSequence(graph.sequence, limit)
    else if (!test && graph?.swimlane !== undefined) graph = buildSwimlane(graph.swimlane, limit)
    else if (!test && graph?.architecture) graph = buildArchitecture(graph.architecture)
    const doc = drawingDocument(graph, limit)
    if (test) check(doc.nodes.length === 2 && doc.edges.length === 1, t('Expected two shapes and one connector in the test result.'))
    return { doc }
  }, { onCharge })
}

export async function editCanvas(doc: any, body: any, user: string, stream?: EditStream, onCharge?: () => void) {
  const preferences = get('preferences', {})
  const limit = preferences.limit || 100
  const edit = prepareEdit(doc, body, limit)
  const id = active()
  if (!doc.nodes.length && !body.history?.length && typeof body.prompt === 'string' && body.prompt.length <= 4000) {
    const reply = flowQuestion(body.prompt)
    if (reply && preferences.daily !== 0 && choices().some(profile => profile.id === id)) {
      stream?.progress(t('Clarifying the request'))
      return { doc, reply }
    }
  }
  const instructions = stream && !edit.adviceOnly ? edit.instructions +
    '\nPut "plan" first in the JSON. In one or two sentences, explain the proposed changes or layout to the user. Include only the visible plan. Omit private reasoning, code and numbering. Summarize the result in reply.'
    : edit.instructions
  // Failed patches can leave temporary node aliases in the first edit scope.
  const apply = (patch: any, retry: boolean) => (retry ? prepareEdit(doc, body, limit) : edit).apply(patch)
  return runModel(id, body.prompt, user, false, instructions, edit.messages, apply, {
    includeTemplates: edit.includeTemplates, stream, blank: !doc.nodes.length, adviceOnly: edit.adviceOnly, onCharge,
  })
}

export function configure(id: string, action: string) {
  return transaction(() => {
    const item = profiles().find((p) => p.id === id)
    if (action === 'activate') {
      check(id === 'local' || item?.tested, t('Pass the connection test first.'))
      if (item) run('UPDATE profiles SET enabled=1 WHERE id=?', id)
      set('active', id)
    } else {
      check(item && id !== 'env' && active() !== id, t('Switch the default model first.'))
      if (action === 'delete') run('DELETE FROM profiles WHERE id=?', id)
      else {
        check(action === 'disable' || (action === 'enable' && item.tested), t('Test the configuration first.'))
        run('UPDATE profiles SET enabled=? WHERE id=?', Number(action === 'enable'), id)
      }
    }
    log(action, item?.name || t('Pause assistant'))
    return { ok: true }
  })
}

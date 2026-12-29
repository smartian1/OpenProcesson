import { t } from './locale.js'
import type { FastifyInstance } from 'fastify'
import { hash, randomUUID } from 'node:crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { requireActive, type Principal } from './oauth.js'
import { isWeb } from './login.js'
import { edgeKeys, fields, newEdgeKeys, nodeKeys, prepareEdit } from './edit.js'
import { active, drawingDocument, editCanvas, generate } from './models.js'
import { diagramPng } from './preview.js'
import { check, create, directory, find, one, rows, run, transaction, update } from './store.js'

const nodeId = z.string().regex(/^[\w-]{1,64}$/)
const graph = z.strictObject({
  nodes: z.array(z.looseObject({
    id: nodeId, label: z.string().max(300),
    type: z.string().default('rect').describe('Examples include rect, pill, diamond, db, input, paper, ellipse, box, text'),
    color: z.string().optional().describe('Fill color #rrggbb'),
    x: z.number().optional(), y: z.number().optional(),
  })).min(1).max(500),
  edges: z.array(z.looseObject({
    from: nodeId, to: nodeId, label: z.string().max(100).default(''),
  })).max(1500).default([]),
})
const requestId = z.string().regex(/^[\w-]{1,128}$/).describe('Generate a unique ID for each create or edit. Reuse the ID and arguments for retries.')
const diagramId = z.string().regex(/^[\w-]{1,100}$/)
const edgeId = z.string().regex(/^e\d+$/)
const createInput = z.strictObject({
  requestId,
  title: z.string().trim().min(1).max(100),
  folderId: z.string().min(1).max(100).nullable().optional().describe('Omit to save in My files/MCP. Use null for the root folder.'),
  graph: graph.optional().describe('Submit shapes and connectors directly. Omit coordinates for auto layout. Choose either graph or prompt.'),
  prompt: z.string().trim().min(1).max(4000).optional().describe('Describe the diagram in natural language. Uses your AI quota.'),
})
type Creation = z.infer<typeof createInput>
const changeInput = z.strictObject({
  title: z.string().trim().min(1).max(100).optional().describe('New diagram title'),
  nodes: z.array(z.looseObject({ id: nodeId })).max(500).default([])
    .describe('Update existing shapes by ID. Supply only changed fields from ' + nodeKeys.join(', ')),
  edges: z.array(z.looseObject({ id: edgeId })).max(1500).default([])
    .describe('Update existing connectors. Supported fields include ' + edgeKeys.join(', ') + '. To reconnect endpoints, delete the old connector and add a new one.'),
  addNodes: z.array(z.looseObject({ id: nodeId })).max(500).default([])
    .describe('Add shapes with unique IDs and center coordinates. Missing coordinates place the entire batch to the right of existing shapes.'),
  addEdges: z.array(z.looseObject({ from: nodeId, to: nodeId })).max(1500).default([])
    .describe('Add connectors using existing or new shape IDs in from and to.'),
  deleteNodes: z.array(nodeId).max(500).default([]).describe('Delete shapes and their connectors.'),
  deleteEdges: z.array(edgeId).max(1500).default([]),
})
type Changes = z.infer<typeof changeInput>
const editInput = z.strictObject({
  requestId,
  id: diagramId.describe('Original diagram ID, retained after editing.'),
  version: z.number().int().positive().describe('Most recent version returned by create, get or edit.'),
  changes: changeInput.optional().describe('Specify edits directly without using AI quota. Choose either changes or prompt.'),
  prompt: z.string().trim().min(1).max(4000).optional().describe('Describe the edit in a sentence. Uses your AI quota.'),
})
type Edit = z.infer<typeof editInput>

// Run inside the document transaction. Prefer the bound ID even if another
// identically named folder is created or a previously deleted one is restored.
function defaultFolder(owner: string) {
  const folder = one(`SELECT id FROM entries WHERE owner=? AND kind='folder'
    AND deleted IS NULL AND parent IS NULL AND name='MCP'
    ORDER BY id=(SELECT folder FROM mcp_folders WHERE owner=?) DESC, rowid LIMIT 1`, owner, owner)
  const id = folder?.id ?? create('folder', null, 'MCP', undefined, undefined, 1, owner).id
  run('INSERT OR REPLACE INTO mcp_folders(owner,folder) VALUES(?,?)', owner, id)
  return id
}

const pending = new Map<string, Promise<string>>()

async function createDiagram(principal: Principal, input: Creation): Promise<string> {
  const { owner } = principal
  const { requestId, title, graph, prompt, folderId } = input
  check(!!graph !== !!prompt, t('Provide exactly one of graph or prompt.'))
  const doc = graph && drawingDocument({ title, ...graph }, 500)
  const fingerprint = hash('sha256', JSON.stringify({ title, folderId, doc, prompt }))
  const existing = one('SELECT fingerprint,file FROM mcp_requests WHERE owner=? AND request=?', owner, requestId)
  if (existing) {
    check(existing.fingerprint === fingerprint, t('This requestId has different parameters. Use a new ID.'))
    const running = pending.get(existing.file)
    if (running) return running
    check(one('SELECT 1 FROM entries WHERE id=? AND owner=?', existing.file, owner),
      t('The previous request was incomplete or the diagram was deleted. Use a new requestId to create it again.'))
    return existing.file
  }

  if (folderId !== undefined) directory(folderId, owner)
  const file = randomUUID()
  // Reserve the ID with the quota debit (AI) or file write (direct graph).
  // A retry after disconnection, restart or purge must never spend quota twice.
  function reserve() {
    const result = run(`INSERT INTO mcp_requests(owner,request,fingerprint,file)
      VALUES(?,?,?,?) ON CONFLICT DO NOTHING`, owner, requestId, fingerprint, file)
    check(result.changes, t('Request in progress. Retry with the same parameters.'))
  }
  function save(document: any) {
    return transaction(() => {
      requireActive(principal)
      if (graph) reserve()
      const parent = folderId === undefined ? defaultFolder(owner) : folderId
      return create('doc', parent, title, document, file, 1, owner).id
    })
  }
  if (doc) return save(doc)
  const drawing = generate(active(), prompt, false, owner, reserve).then(result => save(result.doc))
  pending.set(file, drawing)
  try {
    return await drawing
  } finally {
    pending.delete(file)
  }
}

function diagram(owner: string, id: string) {
  const entry = find(id, false, owner)
  check(entry.kind === 'doc', t('Choose a diagram.'), 404)
  return entry
}

// Edges have no stored IDs. Their position is a safe address because every edit
// must name the version it was read from.
function contents(doc: any) {
  return {
    nodes: doc.nodes.map((n: any) => ({ id: n.id, ...fields(n, nodeKeys), locked: n.locked || undefined })),
    edges: doc.edges.map((e: any, i: number) => ({
      id: 'e' + i, from: e.from, to: e.to, ...fields(e, newEdgeKeys), locked: e.locked || undefined,
    })),
  }
}

// Translate stored IDs to the aliases used by AI edits, so both kinds of edit
// share the same checks for locks, references, limits and field values.
function applyChanges(doc: any, changes: Changes) {
  const { title, nodes, edges, addNodes, addEdges, deleteNodes, deleteEdges } = changes
  check(title || [nodes, edges, addNodes, addEdges, deleteNodes, deleteEdges].some(items => items.length),
    t('changes contains no edits'))
  const aliases = new Map<string, string>(doc.nodes.map((n: any, i: number) => [n.id, 'n' + i]))
  addNodes.forEach(({ id }, i) => {
    check(!aliases.has(id), t('New shape ID already in use: ') + id)
    aliases.set(id, 'a' + i)
  })
  const alias = (id: string) => {
    const value = aliases.get(id)
    check(value, t('Shape not found: ') + id)
    return value
  }
  // Report ignored fields instead of letting the caller believe they applied.
  function known(item: Record<string, unknown>, keys: string[]) {
    const extra = Object.keys(item).find(key => !keys.includes(key))
    check(!extra, t('Unsupported field: ') + extra)
    return item
  }
  const existing = new Set(doc.nodes.map((n: any) => n.id))
  for (const id of [...nodes.map(n => n.id), ...deleteNodes]) check(existing.has(id), t('Shape not found: ') + id)
  const patch = {
    nodes: nodes.map(n => ({ ...known(n, ['id', ...nodeKeys]), id: alias(n.id) })),
    edges: edges.map(e => known(e, ['id', ...edgeKeys])),
    addNodes: addNodes.map(n => ({ ...known(n, ['id', ...nodeKeys]), id: alias(n.id) })),
    addEdges: addEdges.map(e => ({
      ...known(e, ['from', 'to', ...newEdgeKeys]), from: alias(e.from), to: alias(e.to),
    })),
    deleteNodes: [...new Set(deleteNodes)].map(alias), deleteEdges: [...new Set(deleteEdges)],
    reply: title && t('Renamed'),
  }
  const edited = prepareEdit(doc, {}, 500).apply(patch).doc
  // Added nodes are last and in order. Keep the IDs chosen by the caller.
  const ids = new Map<string, string>()
  edited.nodes.slice(edited.nodes.length - addNodes.length).forEach((n: any, i: number) => {
    ids.set(n.id, addNodes[i].id)
    n.id = addNodes[i].id
  })
  for (const e of edited.edges) {
    e.from = ids.get(e.from) ?? e.from
    e.to = ids.get(e.to) ?? e.to
  }
  return { ...edited, title: title ?? edited.title }
}

type Outcome = { reply?: string, notice?: string }
const editing = new Map<string, Promise<Outcome>>()

async function editDiagram(principal: Principal, input: Edit): Promise<Outcome> {
  const { owner } = principal
  const { requestId, id, version, changes, prompt } = input
  check(!!changes !== !!prompt, t('Provide exactly one of changes or prompt.'))
  const fingerprint = hash('sha256', JSON.stringify({ edit: id, version, changes, prompt }))
  const key = owner + ' ' + requestId
  const existing = one('SELECT fingerprint,file FROM mcp_requests WHERE owner=? AND request=?', owner, requestId)
  if (existing) {
    check(existing.fingerprint === fingerprint, t('This requestId has different parameters. Use a new ID.'))
    const running = editing.get(key)
    if (running) return running
    check(existing.file, t('The previous request made no changes. Use a new requestId to edit again.'))
    return { notice: t('Request already completed. Returning the latest diagram.') }
  }

  function current() {
    const entry = diagram(owner, id)
    check(entry.version === version, t('Diagram updated elsewhere to version ') + entry.version +
      t('. Edits were not saved. Read the latest diagram with get_diagram, then use a new requestId.'), 409)
    return entry
  }
  // An empty file marks an AI edit that was charged but has not been saved.
  function reserve(file: string) {
    const result = run(`INSERT INTO mcp_requests(owner,request,fingerprint,file)
      VALUES(?,?,?,?) ON CONFLICT DO NOTHING`, owner, requestId, fingerprint, file)
    check(result.changes, t('Request in progress. Retry with the same parameters.'))
  }
  const entry = current()
  const original = { ...JSON.parse(entry.doc), title: entry.name }
  const before = JSON.stringify(original)
  function save(doc: any, reply?: string): Outcome {
    if (JSON.stringify(doc) === before) return { reply, notice: t('Diagram unchanged') }
    return transaction(() => {
      requireActive(principal)
      current()
      if (changes) reserve(id)
      else run('UPDATE mcp_requests SET file=? WHERE owner=? AND request=?', id, owner, requestId)
      update(id, version, doc, true, owner)
      return { reply }
    })
  }
  if (changes) return save(applyChanges(original, changes))
  const drawing = editCanvas(original, { prompt }, owner, undefined, () => reserve(''))
    .then(({ doc, reply }) => save(doc, reply))
  editing.set(key, drawing)
  try {
    return await drawing
  } finally {
    editing.delete(key)
  }
}

function findDiagrams(owner: string, query: string, origin: string) {
  const limit = 20
  const found = rows(`SELECT e.id,e.name,e.parent,e.version,e.modified,p.name AS folder
    FROM entries e LEFT JOIN entries p ON p.id=e.parent
    WHERE e.owner=? AND e.kind='doc' AND e.deleted IS NULL AND instr(lower(e.name),lower(?))>0
    ORDER BY lower(e.name)=lower(?) DESC, e.modified DESC, e.id LIMIT ?`, owner, query, query, limit + 1)
  return {
    diagrams: found.slice(0, limit).map(d => ({
      id: d.id, title: d.name, folderId: d.parent, folder: d.folder, version: d.version,
      modified: new Date(d.modified).toISOString(), editUrl: origin + '/editor/' + d.id,
    })),
    more: found.length > limit,
  }
}

function result(data: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
}

async function preview(owner: string, id: string, origin: string, extra: Outcome = {}, detailed = true) {
  const { name, parent, version, doc: stored } = diagram(owner, id)
  const doc = JSON.parse(stored)
  const data = {
    id, title: name, folderId: parent, version,
    editUrl: origin + '/editor/' + id,
    downloadUrl: origin + '/mcp/diagrams/' + id + '.png',
    ...extra, ...(detailed && contents(doc)),
  }
  try {
    const png = await diagramPng(doc)
    const output = result(data)
    output.content.push({ type: 'image', mimeType: 'image/png', data: png.toString('base64') })
    return output
  } catch {
    return result({ ...data, warning: t('Diagram saved. Preview failed. Use get_diagram with the ID to retrieve the image.') })
  }
}

async function tool(call: () => Promise<CallToolResult>) {
  try {
    return await call()
  } catch (error: any) {
    const text = error.expected ? error.message : t('Could not process the diagram. Try again later.')
    return { isError: true, content: [{ type: 'text' as const, text }] }
  }
}

function diagramServer(principal: Principal, origin: string) {
  const server = new McpServer({ name: 'openprocesson', version: '1.1.0' }, {
    instructions: 'Remember the ID returned by create_diagram. Use edit_diagram for follow-up changes to the same diagram. ' +
      'Use create_diagram only when the user explicitly requests another drawing. Retrieve missing IDs from /editor/<id> ' +
      'or search by name with find_diagrams. Ask the user to resolve ambiguous matches.',
  })
  server.registerTool('list_folders', {
    description: 'List personal folders. The parent field identifies the parent folder. The root ID is null.',
    inputSchema: {}, annotations: { readOnlyHint: true },
  }, () => tool(async () => result({
    folders: rows(`SELECT id,name,parent FROM entries WHERE owner=?
      AND kind='folder' AND deleted IS NULL ORDER BY name,id`, principal.owner),
  })))
  server.registerTool('create_diagram', {
    description: 'Create an editable diagram and return its PNG, file ID, version, edit link and download link. Provide graph or prompt. Reuse requestId on retries. ' +
      'For new drawings only. Use edit_diagram for revisions.',
    inputSchema: createInput, annotations: { destructiveHint: false, idempotentHint: true },
  }, input => tool(async () => preview(principal.owner, await createDiagram(principal, input), origin, {}, false)))
  server.registerTool('edit_diagram', {
    description: 'Edit in place, preserving the ID and links. Return the new version, PNG, shapes and connectors. Use for revisions to existing diagrams. ' +
      'Provide either changes for direct edits or prompt for a natural-language edit. Read shape and connector IDs with get_diagram before using changes. ' +
      'Use the latest connector IDs after each edit. If the version is stale, reread before editing to avoid overwriting other changes. ' +
      'Restore previous versions from web history. Reuse requestId for retries.',
    inputSchema: editInput, annotations: { destructiveHint: true, idempotentHint: true },
  }, input => tool(async () => {
    const outcome = await editDiagram(principal, input)
    return preview(principal.owner, input.id, origin, outcome)
  }))
  server.registerTool('find_diagrams', {
    description: 'Find your diagrams by name and return IDs, versions, folders and edit links. Omit query for up to 20 recently modified diagrams.',
    inputSchema: { query: z.string().trim().max(100).default('').describe('Full or partial diagram title') },
    annotations: { readOnlyHint: true },
  }, ({ query }) => tool(async () => result(findDiagrams(principal.owner, query, origin))))
  server.registerTool('get_diagram', {
    description: 'Read your latest diagram PNG, version, links, nodes and edges by ID. Uses no AI quota.',
    inputSchema: { id: diagramId }, annotations: { readOnlyHint: true },
  }, ({ id }) => tool(() => preview(principal.owner, id, origin)))
  return server
}

export function installMcp(app: FastifyInstance, webOrigin: string) {
  app.get<{ Params: { id: string } }>('/mcp/diagrams/:id.png', async (req, res) => {
    const principal = req.getDecorator<Principal>('mcpPrincipal')
    const entry = diagram(principal.owner, req.params.id)
    const png = await diagramPng(JSON.parse(entry.doc))
    requireActive(principal)
    return res.type('image/png').send(png)
  })
  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    async handler(req, res) {
      const principal = req.getDecorator<Principal>('mcpPrincipal')
      if (req.method !== 'POST') return res.header('Allow', 'POST').code(405).send()
      check(!Array.isArray(req.body), t('Send one MCP message per request.'))
      const origin = isWeb(req) ? webOrigin : 'http://' + req.headers.host
      const server = diagramServer(principal, origin)
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined, enableJsonResponse: true,
      })
      const headers = new Headers()
      for (const name of ['accept', 'content-type', 'mcp-protocol-version']) {
        const value = req.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const request = new Request(origin + '/mcp', { method: 'POST', headers })
      try {
        await server.connect(transport)
        const response = await transport.handleRequest(request, { parsedBody: req.body })
        requireActive(principal)
        return res.send(response)
      } finally {
        await server.close()
      }
    },
  })
}

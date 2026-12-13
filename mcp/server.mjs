#!/usr/bin/env node
/**
 * Read-only local STDIO MCP Server for dsh-personal-context.
 *
 * Security model (deny-by-default):
 * - Runs on a strictly read-only Core service (no init(), no _ensureTree(), no writes).
 * - Only topics explicitly listed in `allowedTopics` are readable.
 * - Unless `allowSensitive: true`, any topic or entry with effective sensitivity === 'sensitive'
 *   is blocked even if listed in `allowedTopics`.
 * - `MASTER.md` and `archive` are excluded by default (`exposeMaster: false`, `exposeArchive: false`).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createReadOnlyService } from '../lib/core.js'

const PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = { name: 'dsh-personal-context-mcp', version: '0.5.0' }
const DEFAULT_HOME = path.join(os.homedir(), '.dsh', 'personal-context')

function parseBool(value, fallback = false) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    if (v === 'true' || v === '1' || v === 'yes') return true
    if (v === 'false' || v === '0' || v === 'no') return false
  }
  return fallback
}

function parseList(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => String(item ?? '').trim()).filter(Boolean))]
  }
  if (typeof value === 'string') {
    return [...new Set(value.split(/[\s,，;；]+/).map((item) => item.trim()).filter(Boolean))]
  }
  return null
}

/**
 * Load fail-closed MCP access policy from `<homeDir>/mcp-policy.json` and `env`.
 * Environment variables override policy file values.
 */
export function loadPolicy(env = process.env, homeDir = DEFAULT_HOME) {
  let filePolicy = {}
  try {
    const policyPath = path.join(path.resolve(homeDir), 'mcp-policy.json')
    if (fs.existsSync(policyPath)) {
      const parsed = JSON.parse(fs.readFileSync(policyPath, 'utf8'))
      if (parsed && typeof parsed === 'object') filePolicy = parsed
    }
  } catch {
    filePolicy = {}
  }

  const envAllowed = parseList(env.PC_ALLOWED_TOPICS)
  const fileAllowed = parseList(filePolicy.allowedTopics)
  const allowedTopics = envAllowed ?? fileAllowed ?? []

  const envArchiveTopics = parseList(env.PC_ARCHIVE_TOPICS)
  const fileArchiveTopics = parseList(filePolicy.archiveTopics)
  const archiveTopics = envArchiveTopics ?? fileArchiveTopics ?? []

  return {
    allowedTopics,
    exposeMaster: parseBool(env.PC_EXPOSE_MASTER, parseBool(filePolicy.exposeMaster, false)),
    exposeArchive: parseBool(env.PC_EXPOSE_ARCHIVE, parseBool(filePolicy.exposeArchive, false)),
    archiveTopics,
    allowDeepArchive: parseBool(env.PC_ALLOW_DEEP_ARCHIVE, parseBool(filePolicy.allowDeepArchive, false)),
    allowSensitive: parseBool(env.PC_ALLOW_SENSITIVE, parseBool(filePolicy.allowSensitive, false)),
  }
}

const TOOLS = [
  {
    name: 'list_topics',
    description: 'List allowed non-sensitive personal-context topics and current read-only policy/health notes.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
  },
  {
    name: 'search',
    description: 'Search allowed non-sensitive personal-context topics (filters out superseded and sensitive entries).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'Search keywords or phrase' },
        topic: { type: 'string', description: 'Optional topic id inside allowedTopics' },
        limit: { type: 'number', description: 'Max entries to return (1-50, default 12)' },
        includeArchive: { type: 'boolean', description: 'Include archive catalog if exposeArchive policy permits' },
        includeSuperseded: { type: 'boolean', description: 'Include superseded entries (default false)' },
        deep: { type: 'boolean', description: 'Deep archive full-text search (disabled unless policy permits)' },
      },
    },
  },
  {
    name: 'context',
    description: 'Build bounded context text from allowed non-sensitive topics (MASTER.md excluded unless exposeMaster=true).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: 'Optional focus query for extra hits' },
        topics: { type: 'array', items: { type: 'string' }, description: 'Optional subset of allowed topic ids' },
        recent: { type: 'number', description: 'Include up to N recent non-sensitive entries (0-30)' },
        budget: { type: 'number', description: 'Character budget (200-8000)' },
      },
    },
  },
  {
    name: 'topic',
    description: 'Read AGENTS.md summary and current LOG entries for one allowed non-sensitive topic.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Allowed topic id' },
      },
    },
  },
  {
    name: 'timeline',
    description: 'Inspect cognition evolution timeline and supersedes/prevSummary change chains for one allowed non-sensitive topic.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['topic'],
      properties: {
        topic: { type: 'string', description: 'Allowed topic id' },
        includeArchive: { type: 'boolean', description: 'Include archived LOG-*.md history (default true)' },
        limit: { type: 'number', description: 'Max timeline entries to return (1-200, default 50)' },
      },
    },
  },
]

function textResult(data) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  }
}

export function createMcpHandler({ service, policy }) {
  const allowSet = new Set(policy.allowedTopics)
  const excludeSensitive = !policy.allowSensitive

  async function resolveVisibleTopics() {
    const index = await service.listTopics()
    return (index.topics ?? []).filter((item) => {
      if (!allowSet.has(item.id)) return false
      if (excludeSensitive && item.sensitivity === 'sensitive') return false
      return true
    })
  }

  async function assertTopicAllowed(topicId) {
    const id = String(topicId ?? '').trim()
    if (!id) throw new Error('缺少主题 id')
    if (!allowSet.has(id)) {
      throw new Error(`MCP 策略拒绝访问未授权主题：${id}`)
    }
    const visible = await resolveVisibleTopics()
    const match = visible.find((item) => item.id === id)
    if (!match) {
      throw new Error(`MCP 策略拒绝访问敏感或不存在的主题：${id}`)
    }
    return match
  }

  async function callTool(name, args = {}) {
    switch (name) {
      case 'list_topics': {
        const topics = await resolveVisibleTopics()
        const health = await service._healthWarnings()
        return {
          topics: topics.map((t) => ({
            id: t.id,
            title: t.title,
            entries: t.entries ?? 0,
            archived: t.archived ?? 0,
            updated: t.updated ?? '',
            keywords: t.keywords ?? [],
            sensitivity: t.sensitivity ?? 'normal',
          })),
          policy: {
            denyByDefault: true,
            allowedTopics: [...allowSet],
            exposeMaster: policy.exposeMaster,
            exposeArchive: policy.exposeArchive,
            allowSensitive: policy.allowSensitive,
          },
          healthWarnings: health.warnings,
        }
      }

      case 'search': {
        const query = String(args?.query ?? '').trim()
        if (!query) throw new Error('search 需要非空 query')
        const visible = await resolveVisibleTopics()
        const visibleIds = visible.map((t) => t.id)
        if (visibleIds.length === 0) return { query, results: [], archive: [] }
        let requestedTopic = ''
        if (args?.topic) {
          await assertTopicAllowed(args.topic)
          requestedTopic = String(args.topic).trim()
        }
        const canArchive = policy.exposeArchive && policy.archiveTopics.length > 0
        const includeArchive = Boolean(args?.includeArchive) && canArchive
        const deep = Boolean(args?.deep) && includeArchive && policy.allowDeepArchive
        return service.search({
          query,
          topic: requestedTopic,
          limit: args?.limit,
          includeSuperseded: Boolean(args?.includeSuperseded),
          includeArchive,
          archiveTopics: includeArchive ? policy.archiveTopics : null,
          deep,
          allowedTopics: visibleIds,
          excludeSensitive,
        })
      }

      case 'context': {
        const visible = await resolveVisibleTopics()
        const visibleIds = visible.map((t) => t.id)
        let requestedTopics = []
        if (Array.isArray(args?.topics) && args.topics.length > 0) {
          for (const id of args.topics) {
            await assertTopicAllowed(id)
          }
          requestedTopics = args.topics.map((id) => String(id).trim())
        }
        if (visibleIds.length === 0 && !policy.exposeMaster) {
          return { text: '', chars: 0, topics: 0, budget: args?.budget ?? 2000 }
        }
        return service.context({
          query: typeof args?.query === 'string' ? args.query : '',
          budget: args?.budget,
          topics: requestedTopics,
          recent: args?.recent ?? 0,
          allowedTopics: visibleIds,
          includeMaster: policy.exposeMaster,
          includeArchive: policy.exposeArchive && policy.archiveTopics.length > 0,
          excludeSensitive,
        })
      }

      case 'topic': {
        await assertTopicAllowed(args?.id)
        const data = await service.getTopic(String(args.id).trim())
        const safeLog = excludeSensitive
          ? data.log.filter((entry) => entry.sensitivity !== 'sensitive')
          : data.log
        return {
          ...data,
          log: safeLog,
          totals: {
            ...data.totals,
            visible: safeLog.length,
          },
        }
      }

      case 'timeline': {
        await assertTopicAllowed(args?.topic)
        const data = await service.timeline({
          topic: String(args.topic).trim(),
          includeArchive: args?.includeArchive !== false,
          limit: args?.limit,
        })
        if (!excludeSensitive) return data
        const allowedIds = new Set()
        const safeItems = data.items.filter((entry) => {
          const ok = entry.sensitivity !== 'sensitive'
          if (ok && entry.id) allowedIds.add(entry.id)
          return ok
        })
        const safeChains = data.chains.filter(
          (chain) => (!chain.to?.id || allowedIds.has(chain.to.id)) && (!chain.from?.id || allowedIds.has(chain.from.id) || chain.from?.archived),
        )
        return {
          ...data,
          total: safeItems.length,
          items: safeItems,
          chains: safeChains,
        }
      }

      default:
        throw new Error(`Unknown tool: ${name}`)
    }
  }

  return async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return null
    const { id, method, params } = msg
    if (!method) return null

    // Notifications require no response
    if (id === undefined || id === null) {
      return null
    }

    try {
      switch (method) {
        case 'initialize':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
              capabilities: { tools: {} },
              serverInfo: SERVER_INFO,
            },
          }
        case 'ping':
          return { jsonrpc: '2.0', id, result: {} }
        case 'tools/list':
          return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
        case 'tools/call': {
          const toolName = params?.name
          const args = params?.arguments ?? {}
          try {
            const out = await callTool(toolName, args)
            return { jsonrpc: '2.0', id, result: textResult(out) }
          } catch (toolError) {
            return {
              jsonrpc: '2.0',
              id,
              result: {
                isError: true,
                content: [{ type: 'text', text: toolError instanceof Error ? toolError.message : String(toolError) }],
              },
            }
          }
        }
        default:
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          }
      }
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: err instanceof Error ? err.message : String(err) },
      }
    }
  }
}

export function startStdioServer(handler) {
  let buf = Buffer.alloc(0)
  let transportMode = null // 'lsp' or 'ndjson'

  const sendResponse = (payload) => {
    if (!payload) return
    const json = JSON.stringify(payload)
    if (transportMode === 'lsp') {
      const byteLen = Buffer.byteLength(json, 'utf8')
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`)
    } else {
      process.stdout.write(`${json}\n`)
    }
  }

  const dispatchLine = async (raw) => {
    const trimmed = raw.trim()
    if (!trimmed) return
    let msg
    try {
      msg = JSON.parse(trimmed)
    } catch (err) {
      sendResponse({ jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err.message}` } })
      return
    }
    const resp = await handler(msg)
    if (resp) sendResponse(resp)
  }

  process.stdin.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    while (buf.length > 0) {
      const textStart = buf.toString('utf8', 0, Math.min(buf.length, 32))
      if (transportMode === 'lsp' || /^Content-Length:\s*\d+/i.test(textStart)) {
        transportMode = 'lsp'
        const sepIdx = buf.indexOf('\r\n\r\n')
        const lfSepIdx = sepIdx === -1 ? buf.indexOf('\n\n') : -1
        const headerEnd = sepIdx !== -1 ? sepIdx : lfSepIdx
        const sepLen = sepIdx !== -1 ? 4 : 2
        if (headerEnd === -1) break
        const header = buf.slice(0, headerEnd).toString('utf8')
        const m = header.match(/Content-Length:\s*(\d+)/i)
        if (!m) {
          buf = buf.slice(headerEnd + sepLen)
          continue
        }
        const len = Number(m[1])
        if (buf.length < headerEnd + sepLen + len) break
        const body = buf.slice(headerEnd + sepLen, headerEnd + sepLen + len).toString('utf8')
        buf = buf.slice(headerEnd + sepLen + len)
        void dispatchLine(body)
        continue
      }

      transportMode = 'ndjson'
      const nlIdx = buf.indexOf('\n')
      if (nlIdx === -1) break
      const line = buf.slice(0, nlIdx).toString('utf8')
      buf = buf.slice(nlIdx + 1)
      void dispatchLine(line)
    }
  })

  process.stdin.resume()
}

const isMain = Boolean(process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
if (isMain) {
  const homeDir = path.resolve(process.env.PC_HOME_DIR || DEFAULT_HOME)
  const dataDir = process.env.PC_DATA_DIR ? path.resolve(process.env.PC_DATA_DIR) : ''
  const policy = loadPolicy(process.env, homeDir)
  const service = createReadOnlyService({ homeDir, ...(dataDir ? { dataDir } : {}) })
  const handler = createMcpHandler({ service, policy })
  startStdioServer(handler)
  console.error(`dsh-personal-context-mcp connected on stdio (home=${homeDir}, allowedTopics=${policy.allowedTopics.join(',') || '(none)'})`)
}

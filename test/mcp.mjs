/**
 * End-to-end STDIO JSON-RPC and fail-closed privacy boundary tests for mcp/server.mjs.
 * Run with: node test/mcp.mjs
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PersonalContextService } from '../lib/core.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SERVER_PATH = path.resolve(__dirname, '..', 'mcp', 'server.mjs')

function startMcpClient(envOverrides = {}) {
  const child = spawn(process.execPath, [SERVER_PATH], {
    env: { ...process.env, ...envOverrides },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  let seq = 1
  const pending = new Map()
  let buf = ''

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    buf += chunk
    let nl = buf.indexOf('\n')
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line) {
        const msg = JSON.parse(line)
        if (msg.id && pending.has(msg.id)) {
          const { resolve } = pending.get(msg.id)
          pending.delete(msg.id)
          resolve(msg)
        }
      }
      nl = buf.indexOf('\n')
    }
  })

  function request(method, params = {}) {
    const id = seq++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error(`Timeout waiting for ${method}`))
      }, 10000)
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer)
          resolve(msg)
        },
      })
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n', 'utf8')
    })
  }

  async function callTool(name, args = {}) {
    const resp = await request('tools/call', { name, arguments: args })
    const text = resp.result?.content?.[0]?.text ?? ''
    return { isError: Boolean(resp.result?.isError), text, json: resp.result?.isError ? null : JSON.parse(text) }
  }

  function close() {
    child.stdin.end()
    child.kill()
  }

  return { request, callTool, close }
}

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pc-mcp-'))
const home = path.join(tmp, 'home')
let passed = 0
function ok(name) {
  passed += 1
  console.log(`ok ${passed} - ${name}`)
}

try {
  // Seed isolated temp knowledge base
  const svc = new PersonalContextService({ homeDir: home })
  await svc.init()
  await svc.ensureTopic({ id: 'tech', title: '技术折腾' })
  await svc.ensureTopic({ id: 'health', title: '健康隐私' })
  await svc.save({ topic: 'tech', text: '2026-12-10 决定把插件拆分为独立 Core。', kind: 'decision', by: 'model' })
  await svc.save({ topic: 'tech', text: '2026-12-11 决定同时保留 Markdown 与零依赖设计。', kind: 'decision', by: 'model', supersedes: (await svc.getTopic('tech')).log[0].id })
  await svc.save({ topic: 'tech', text: '2026-12-12 个人体检敏感条目放在普通主题里测试。', kind: 'fact', sensitivity: 'sensitive', by: 'user' })

  // Inherited-sensitive entry (no explicit entry sensitivity, inherits from health topic)
  await svc.save({ topic: 'health', text: '2026-12-12 眼压复查结果需要长期观察。', kind: 'fact', by: 'user' })
  const healthLogPath = path.join(svc.root, 'topics', 'health', 'LOG.md')
  let healthLog = await fs.readFile(healthLogPath, 'utf8')
  healthLog = healthLog.replace(/"sensitivity":"sensitive",?/g, '')
  await fs.writeFile(healthLogPath, healthLog, 'utf8')

  // Write simulated personal sentence in MASTER.md
  const masterPath = path.join(svc.root, 'MASTER.md')
  let masterText = await fs.readFile(masterPath, 'utf8')
  masterText = masterText.replace('## 交流偏好', '## 交流偏好\n\n- MASTER机密偏好句子')
  await fs.writeFile(masterPath, masterText, 'utf8')

  const statBefore = await fs.stat(path.join(home, 'state.json'))

  // 1. Default deny-by-default test (empty PC_ALLOWED_TOPICS)
  const denyClient = startMcpClient({ PC_HOME_DIR: home })
  const initResp = await denyClient.request('initialize', { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } })
  assert.equal(initResp.result.serverInfo.name, 'dsh-personal-context-mcp')
  const toolsList = await denyClient.request('tools/list')
  assert.deepEqual(
    toolsList.result.tools.map((t) => t.name),
    ['list_topics', 'search', 'context', 'topic', 'timeline'],
  )
  const emptyTopics = await denyClient.callTool('list_topics')
  assert.equal(emptyTopics.json.topics.length, 0)
  const deniedTopic = await denyClient.callTool('topic', { id: 'tech' })
  assert.equal(deniedTopic.isError, true)
  const emptyCtx = await denyClient.callTool('context', {})
  assert.equal(emptyCtx.json.text, '')
  denyClient.close()
  ok('deny-by-default refuses all topics and MASTER when allowedTopics is empty')

  // 2. Allowlisted client (even if misconfigured to include 'health', allowSensitive=false still blocks it!)
  const client = startMcpClient({
    PC_HOME_DIR: home,
    PC_ALLOWED_TOPICS: 'tech,health',
    PC_EXPOSE_MASTER: 'false',
    PC_EXPOSE_ARCHIVE: 'false',
  })
  const listed = await client.callTool('list_topics')
  assert.deepEqual(listed.json.topics.map((t) => t.id), ['tech'])

  const blockedHealth = await client.callTool('topic', { id: 'health' })
  assert.equal(blockedHealth.isError, true)

  const techView = await client.callTool('topic', { id: 'tech' })
  assert.equal(techView.isError, false)
  assert.equal(techView.json.log.some((e) => /敏感条目/.test(e.text)), false)

  const searched = await client.callTool('search', { query: '保留 Markdown 复查 插件 Core 体检' })
  assert.equal(searched.isError, false)
  assert.equal(searched.json.results.some((r) => /眼压复查|敏感条目/.test(r.snippet)), false)
  assert.equal(searched.json.results.some((r) => /保留 Markdown/.test(r.snippet)), true)
  assert.equal(searched.json.results.some((r) => /独立 Core/.test(r.snippet)), false, 'superseded should be filtered')

  const ctxRes = await client.callTool('context', { recent: 10, query: '眼压 插件' })
  assert.equal(ctxRes.isError, false)
  assert.doesNotMatch(ctxRes.json.text, /MASTER机密偏好句子/)
  assert.doesNotMatch(ctxRes.json.text, /用户主文档/)
  assert.doesNotMatch(ctxRes.json.text, /眼压复查/)
  assert.doesNotMatch(ctxRes.json.text, /敏感条目/)
  assert.match(ctxRes.json.text, /保留 Markdown/)

  const tlRes = await client.callTool('timeline', { topic: 'tech' })
  assert.equal(tlRes.isError, false)
  assert.equal(tlRes.json.chains.length, 1)
  assert.equal(tlRes.json.items.some((i) => /敏感条目/.test(i.text)), false)
  client.close()

  const statAfter = await fs.stat(path.join(home, 'state.json'))
  assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, 'read-only MCP must never touch state.json')
  ok('allowlist + sensitivity enforcement + exposeMaster=false block all leaks without writing disk')

  console.log(`\n${passed} MCP checks passed`)
} finally {
  await fs.rm(tmp, { recursive: true, force: true })
}

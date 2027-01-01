import { beforeEach, describe, expect, mock, test } from 'bun:test'
import { createHash } from 'node:crypto'

type Call = { url: string; method?: string; headers: Record<string, string>; json?: any; timeout?: number }
type Reply = { status?: number; body?: unknown; text?: string; headers?: [string, string][] }
type Result = Reply | (() => Promise<Reply>)

let calls: Call[] = []
let replies: Result[] = []
let saved: Record<string, string> = {}
let currentSettings: Record<string, unknown> = {}
let files: Record<string, string> = {}

const bundleStore = { get: (name: string, dflt = '') => saved[name] ?? dflt }
const sha256Hex = (data: string) => createHash('sha256').update(data).digest('hex')
const cachePath = '/tmp/omniroute-data/catalog.json'
function seedCache(models: object[], fetched_at = 1) {
  const config_key = sha256Hex(JSON.stringify(['http://localhost:20128', 'prefix=alias&kind=chat', [], []]))
  files[cachePath] = JSON.stringify({ fetched_at, config_key, models })
}

class HttpError extends Error {
  kind = 'http'
  status: number
  body?: string
  headers?: [string, string][]
  constructor(status: number, message: string, opts: { body?: string; headers?: [string, string][] } = {}) {
    super(message)
    this.status = status
    this.body = opts.body
    this.headers = opts.headers
  }
}

mock.module('openagentd', () => ({
  bundle: { name: 'omniroute', root: '/tmp/omniroute', dataDir: '/tmp/omniroute-data' },
  credentialStore: () => ({ get: bundleStore.get }),
  crypto: { sha256Hex },
  defineTool: (tool: unknown) => tool,
  fetch: async (url: string, init: { method?: string; headers?: Record<string, string>; json?: unknown; timeout?: number } = {}) => {
    calls.push({ url, method: init.method, headers: init.headers ?? {}, json: init.json, timeout: init.timeout })
    const next = replies.shift() ?? { body: {} }
    const r = typeof next === 'function' ? await next() : next
    const headers = r.headers ?? []
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      headers: { entries: () => headers },
      text: async () => r.text ?? JSON.stringify(r.body ?? {}),
    }
  },
  fs: {
    readText: (path: string) => {
      if (!(path in files)) throw new Error('missing')
      return files[path]
    },
    writeText: (path: string, text: string) => {
      files[path] = text
    },
  },
  HttpError,
  log: { debug() {}, info() {}, warn() {}, error() {} },
  settings: () => currentSettings,
  ValueError: class ValueError extends Error {},
}))

const load = () => import('../dev.openagentd/plugin.ts')
const fresh = (tag: string) => {
  const spec = `../dev.openagentd/plugin.ts?${tag}`
  return import(spec) as Promise<{ default: any }>
}
type Plugin = { default: any }
const mod: Plugin = await load()
const toolOf = (p: Plugin, name: string) => p.default.tools.find((t: any) => t.name === name)
const ctx = (url = 'http://localhost:20128', key = 'k', model = 'cc/claude-sonnet') => ({
  provider_id: 'omniroute',
  model,
  model_kwargs: {},
  credentials: { get: (name: string, dflt = '') => ({ OMNIROUTE_BASE_URL: url, OMNIROUTE_API_KEY: key } as Record<string, string>)[name] ?? dflt },
})
const tried = { get: (name: string, dflt = '') => ({ OMNIROUTE_BASE_URL: 'http://127.0.0.1:20999', OMNIROUTE_API_KEY: 'tried-key' } as Record<string, string>)[name] ?? dflt }

beforeEach(() => {
  calls = []
  replies = []
  saved = { OMNIROUTE_BASE_URL: 'http://localhost:20128', OMNIROUTE_API_KEY: 'saved-key' }
  currentSettings = {}
  files = {}
})

describe('discoverModels and getUsage', () => {
  test('discovery uses the credentials being tried, not only saved ones', async () => {
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet' }] } }]
    const models = await mod.default.provider.discoverModels(tried)
    expect(models).toEqual(['cc/claude-sonnet'])
    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:20999/v1/models?prefix=alias&kind=chat',
      method: 'GET',
      headers: { Authorization: 'Bearer tried-key', Accept: 'application/json' },
      json: undefined,
      timeout: 60000,
    })
  })

  test('a failed discovery is thrown, not replaced by stale cached models', async () => {
    files['/tmp/omniroute-data/catalog.json'] = JSON.stringify({ fetched_at: 1, prefix: 'alias', models: [{ id: 'cached/model' }] })
    replies = [{ status: 401, body: { error: { message: 'Invalid API key', code: 'AUTH_002' } } }]
    const p = await fresh('discover-fail')
    await expect(p.default.provider.discoverModels(tried)).rejects.toBeInstanceOf(HttpError)
    expect(calls).toHaveLength(1)
  })

  test('usage uses the passed credentials and a refusal is a ValueError', async () => {
    replies = [{ body: { allowed: true, personal: {}, providers: [] } }]
    await mod.default.provider.getUsage(tried)
    expect(calls[0].url).toBe('http://127.0.0.1:20999/api/usage/om-usage?format=json')
    expect(calls[0].headers.Authorization).toBe('Bearer tried-key')
    replies = [{ body: { allowed: false, error: { message: 'Usage command is disabled for this API key.' } } }]
    await expect(mod.default.provider.getUsage(tried)).rejects.toThrow(/Usage command is disabled/)
  })
})

describe('build', () => {
  test('Claude-family ids use the Anthropic base with the key and normalized URL', async () => {
    seedCache([{ id: 'cc/claude-sonnet' }])
    const p = await fresh('build-claude')
    const inst = p.default.provider.build(ctx('http://localhost:20128/v1/', 'k'))
    expect(inst.base).toBe('anthropic')
    expect(inst.options).toEqual({ apiKey: 'k', baseUrl: 'http://localhost:20128', useApiKeyHeader: true, headers: {}, timeoutMs: 600000 })
    expect(inst.costModelId).toBe('anthropic:claude-sonnet')
  })

  test('other ids use the HTTP base and send the key only to the configured gateway', () => {
    const custom = mod.default.provider.build(ctx('http://192.0.2.10:20128', 'secret', 'glm/glm-5.2'))
    expect(custom.base).toBe('http')
    const req = custom.request({ messages: [{ role: 'user', content: 'hi' }], tools: null, kwargs: {}, stream: true })
    expect(req.url).toBe('http://192.0.2.10:20128/v1/chat/completions')
    expect(req.headers.Authorization).toBe('Bearer secret')
    expect(req.body.stream_options).toEqual({ include_usage: true })
    expect(custom.costModelId).toBe('omniroute:glm/glm-5.2')
  })

  test('extra headers and the timeout setting ride along', () => {
    currentSettings = { request_headers: 'x-omniroute-connection: conn-1, bad', request_timeout_seconds: '30' }
    const inst = mod.default.provider.build(ctx('http://localhost:20128', 'k', 'glm/glm-5.2'))
    const req = inst.request({ messages: [], tools: null, kwargs: {}, stream: false })
    expect(req.headers['x-omniroute-connection']).toBe('conn-1')
    expect(req.timeoutMs).toBe(30000)
  })

  test('a cleared timeout falls back to the default instead of 0 ms', () => {
    currentSettings = { request_timeout_seconds: '' }
    const inst = mod.default.provider.build(ctx('http://localhost:20128', 'k', 'glm/glm-5.2'))
    expect(inst.request({ messages: [], tools: null, kwargs: {}, stream: false }).timeoutMs).toBe(600000)
  })

  test('onError throws HttpError with the status, body and headers', () => {
    const inst = mod.default.provider.build(ctx('http://localhost:20128', 'k', 'glm/glm-5.2'))
    const err = { status: 429, url: '/v1/chat/completions', headers: [['Retry-After', '30']] as [string, string][], body: '{"error":{"message":"slow down"}}', stream: false }
    let thrown: any
    try { inst.onError(err) } catch (e) { thrown = e }
    expect(thrown).toBeInstanceOf(HttpError)
    expect(thrown.status).toBe(429)
    expect(thrown.body).toBe(err.body)
    expect(thrown.headers).toEqual(err.headers)
    expect(thrown.message).toContain('rate-limited')
  })

  test('the stream parser keeps state across chunks so index-less tool calls do not merge', () => {
    const inst = mod.default.provider.build(ctx('http://localhost:20128', 'k', 'glm/glm-5.2'))
    const parser = inst.streamParser()
    const first = parser.event({ choices: [{ delta: { tool_calls: [{ id: 'a', function: { name: 'read', arguments: '{"p":' } }] } }] })
    const cont = parser.event({ choices: [{ delta: { tool_calls: [{ function: { arguments: '1}' } }] } }] })
    const second = parser.event({ choices: [{ delta: { tool_calls: [{ id: 'b', function: { name: 'list', arguments: '{}' } }] } }] })
    expect(first.delta.tool_calls[0].index).toBe(0)
    expect(cont.delta.tool_calls[0].index).toBe(0)
    expect(second.delta.tool_calls[0].index).toBe(1)
    expect(second.delta.tool_calls[0].id).toBe('b')
  })

  test('an in-stream error frame throws an HttpError-shaped error, not an empty answer', () => {
    const inst = mod.default.provider.build(ctx('http://localhost:20128', 'k', 'glm/glm-5.2'))
    const parser = inst.streamParser()
    let thrown: any
    try { parser.event({ error: { type: 'rate_limit_error', message: 'too many requests' } }) } catch (e) { thrown = e }
    expect(thrown.kind).toBe('http')
    expect(thrown.status).toBe(429)
    expect(thrown.body).toContain('rate_limit_error')
    expect(thrown.message).toContain('too many requests')
  })
})

describe('gateway paths', () => {
  test('search posts the query to /v1/search', async () => {
    replies = [{ body: { results: [{ title: 'A', url: 'https://a.test', snippet: 'hello' }], provider: 'tavily' } }]
    const out = await toolOf(mod, 'omniroute_search').run({ query: 'hello', max_results: 3 })
    expect(out).toContain('1. A')
    expect(out).toContain('(via tavily)')
    expect(calls[0]).toMatchObject({ url: 'http://localhost:20128/v1/search', method: 'POST', json: { query: 'hello', max_results: 3 } })
  })

  test('search rejects provider and model together without a request', async () => {
    const out = await toolOf(mod, 'omniroute_search').run({ query: 'hi', provider: 'p', model: 'm' })
    expect(out).toContain('not both')
    expect(calls).toHaveLength(0)
  })

  test('fetch posts the URL to /v1/web/fetch', async () => {
    replies = [{ body: { title: 'Page', content: 'body text' } }]
    const out = await toolOf(mod, 'omniroute_fetch').run({ url: 'https://e.test/page' })
    expect(out).toBe('# Page\n\nbody text')
    expect(calls[0]).toMatchObject({ url: 'http://localhost:20128/v1/web/fetch', method: 'POST', json: { url: 'https://e.test/page', format: 'markdown' } })
  })

  test('a tool gateway error names no empty model', async () => {
    replies = [{ status: 404, body: { error: { message: 'not found' } } }]
    const out = await toolOf(mod, 'omniroute_fetch').run({ url: 'https://e.test/page' })
    expect(out).toContain('OmniRoute returned 404')
    expect(out).not.toContain("''")
  })

  test('usage reports the key spend and connection quotas', async () => {
    replies = [{ body: { allowed: true, personal: { dailySpentUsd: 1, dailyLimitUsd: 4 }, provider: { connectionId: 'c1', provider: 'claude', quotas: { fiveHour: { usedPercent: 50 } } }, providers: [] } }]
    const out = await toolOf(mod, 'omniroute_usage').run({})
    expect(out).toContain('API key spend')
    expect(out).toContain('claude')
  })
})

describe('a remote gateway', () => {
  test('lists models and usage from the saved address', async () => {
    const remote = { get: (name: string, dflt = '') => ({ OMNIROUTE_BASE_URL: 'https://gateway.example.com/v1', OMNIROUTE_API_KEY: 'k' } as Record<string, string>)[name] ?? dflt }
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet', owned_by: 'claude' }] } }, { body: { allowed: true, personal: {}, providers: [] } }]
    expect(await mod.default.provider.discoverModels(remote)).toEqual(['cc/claude-sonnet'])
    await mod.default.provider.getUsage(remote)
    expect(calls.map((c) => new URL(c.url).host)).toEqual(['gateway.example.com', 'gateway.example.com'])
  })

  test('a tool asks the remote gateway', async () => {
    saved.OMNIROUTE_BASE_URL = 'http://192.0.2.10:20128'
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet', owned_by: 'claude' }] } }]
    const p = await fresh('remote')
    expect(await p.default.tools.find((tool: any) => tool.name === 'omniroute_models').run({ refresh: true })).toContain('cc/claude-sonnet')
    expect(calls[0].url).toStartWith('http://192.0.2.10:20128/v1/models')
  })
})

describe('catalog tools and refresh', () => {
  test('ignores old gateway metadata even when refresh fails', async () => {
    const p = await fresh('gateway-changed')
    const models = toolOf(p, 'omniroute_models')
    const id = 'shared'
    replies = [{ body: { data: [{ id, owned_by: 'claude' }] } }]
    expect(await models.run({})).toContain(id)
    expect(p.default.provider.build(ctx(undefined, undefined, id))).toMatchObject({ base: 'anthropic', costModelId: `anthropic:${id}` })

    const remote = 'https://gateway.example.com'
    saved.OMNIROUTE_BASE_URL = remote
    const build = () => p.default.provider.build(ctx(remote, undefined, id))
    expect(build().base).toBe('http')
    expect(build().costModelId).toBe(`omniroute:${id}`)
    replies = [{ status: 503 }, { status: 503 }, { body: { data: [{ id: 'custom/new' }] } }]
    expect(await models.run({})).toStartWith('Error:')
    expect(await toolOf(p, 'omniroute_sync_registry').run({})).toStartWith('Error:')
    expect(build().base).toBe('http')
    const restarted = await fresh('gateway-changed-restart')
    expect(restarted.default.provider.modelRegistryAliases?.[`omniroute:${id}`]).toBeUndefined()
    expect(await toolOf(restarted, 'omniroute_models').run({})).toContain('custom/new')
    expect(calls.slice(1).map((call) => new URL(call.url).origin)).toEqual([remote, remote, remote])
  })

  test.each([
    ['model_allow', 'new/*'], ['model_deny', 'old/*'], ['catalog_kind', 'all'],
    ['catalog_capabilities', 'vision'], ['catalog_min_context', '8192'], ['catalog_prefix', 'canonical'],
  ])('refetches after %s changes even with periodic refresh off', async (setting, value) => {
    currentSettings = { catalog_refresh_hours: '0' }
    const p = await fresh(`scope-${setting}`)
    const models = toolOf(p, 'omniroute_models')
    replies = [{ body: { data: [{ id: 'old/model' }] } }, { body: { data: [{ id: 'new/model' }] } }]
    expect(await models.run({})).toContain('old/model')
    currentSettings = { ...currentSettings, [setting]: value }
    expect(await models.run({})).toContain('new/model')
    expect(calls).toHaveLength(2)
  })

  test('ignores a legacy cache with no gateway or scope fingerprint', async () => {
    files[cachePath] = JSON.stringify({ fetched_at: Math.floor(Date.now() / 1000), prefix: 'alias', models: [{ id: 'unknown/model' }] })
    const p = await fresh('legacy-cache')
    replies = [{ body: { data: [{ id: 'current/model' }] } }]
    expect(await toolOf(p, 'omniroute_models').run({})).toContain('current/model')
    expect(calls).toHaveLength(1)
  })

  test('the new gateway refreshes while an old background refresh is pending', async () => {
    let release!: (r: Reply) => void
    replies = [() => new Promise<Reply>((r) => (release = r)), { body: { data: [{ id: 'new/model' }] } }]
    const p = await fresh('refresh-race')
    p.default.hooks['turn.context']()
    saved.OMNIROUTE_BASE_URL = 'https://gateway.example.com'
    p.default.hooks['turn.context']()
    expect(calls).toHaveLength(2)
    await new Promise((r) => setTimeout(r, 0))
    release({ body: { data: [{ id: 'old/model' }] } })
    await new Promise((r) => setTimeout(r, 0))
    const restarted = await fresh('refresh-race-restart')
    expect(await toolOf(restarted, 'omniroute_models').run({})).toContain('new/model')
    expect(calls).toHaveLength(2)
  })

  test('models lists the fetched catalog and caches it', async () => {
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet', owned_by: 'claude', pricing: { input: 3, output: 15 }, context_length: 200000 }] } }]
    const out = await toolOf(mod, 'omniroute_models').run({ refresh: true })
    expect(out).toContain('cc/claude-sonnet')
    expect(calls[0].url).toBe('http://localhost:20128/v1/models?prefix=alias&kind=chat')
    expect(JSON.parse(files['/tmp/omniroute-data/catalog.json']).models[0].id).toBe('cc/claude-sonnet')
    const again = await toolOf(mod, 'omniroute_models').run({})
    expect(again).toContain('cc/claude-sonnet')
    expect(calls).toHaveLength(1)
  })

  test('query filters narrow the models through the gateway', async () => {
    seedCache([{ id: 'cc/claude-sonnet' }, { id: 'glm/glm-5.2' }])
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet' }] } }]
    const p = await fresh('filters')
    const out = await toolOf(p, 'omniroute_models').run({ capability: ['vision'], min_context: 200000 })
    expect(out).toContain('cc/claude-sonnet')
    expect(out).not.toContain('glm/glm-5.2')
    expect(calls[0].url).toContain('/v1/models?prefix=alias&capability=vision&kind=chat&min_context=200000')
  })

  test('sync_registry returns overlay YAML and probes context windows only when asked', async () => {
    seedCache([{ id: 'auto', owned_by: 'combo', pricing: { input: 1, output: 2 } }])
    const p = await fresh('sync')
    const out = await toolOf(p, 'omniroute_sync_registry').run({})
    expect(out).toContain('"omniroute:auto":')
    expect(out).toContain('input: 1')
    expect(calls).toHaveLength(0)
    replies = [{ body: { data: [{ id: 'auto' }] } }]
    const probed = await toolOf(p, 'omniroute_sync_registry').run({ probe_context: true })
    expect(probed).toContain('context_length: 8192')
    expect(calls[0]).toMatchObject({ url: 'http://localhost:20128/v1/models/query', method: 'POST' })
  })

  test('the turn.context hook does nothing while the cache is fresh and refreshes when stale', async () => {
    seedCache([{ id: 'cc/claude-sonnet' }], Math.floor(Date.now() / 1000))
    const freshMod = await fresh('hook-fresh')
    expect(freshMod.default.hooks['turn.context']()).toBeNull()
    await new Promise((r) => setTimeout(r, 10))
    expect(calls).toHaveLength(0)

    seedCache([{ id: 'cc/claude-sonnet' }])
    const staleMod = await fresh('hook-stale')
    replies = [{ body: { data: [{ id: 'cc/claude-sonnet' }, { id: 'glm/glm-5.2' }] } }]
    expect(staleMod.default.hooks['turn.context']()).toBeNull()
    await new Promise((r) => setTimeout(r, 10))
    expect(calls).toHaveLength(1)
    expect(JSON.parse(files['/tmp/omniroute-data/catalog.json']).models).toHaveLength(2)
  })

  test('the background refresh guard stops a second overlapping request', async () => {
    seedCache([{ id: 'cc/claude-sonnet' }])
    let release!: (r: Reply) => void
    replies = [() => new Promise<Reply>((r) => (release = r))]
    const p = await fresh('hook-guard')
    p.default.hooks['turn.context']()
    p.default.hooks['turn.context']()
    expect(calls).toHaveLength(1)
    release({ body: { data: [{ id: 'cc/claude-sonnet' }] } })
    await new Promise((r) => setTimeout(r, 50))
    expect(calls).toHaveLength(1)
  })
})

test('the manifest lets the plugin reach the gateway wherever the user put it', async () => {
  const manifest = await Bun.file(`${import.meta.dir}/../plugin.json`).json()
  expect(manifest.extensions['dev.openagentd'].permissions).toEqual({ net: true })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEVOS_API_HEALTH_KEY, inspectDevosApiHealth, formatDevosApiHealthText,
  registerApiHealthInspector, apiHealthRoute,
} from '../lib/api-health.js'

const clean = '@devos-dsh/dsh-session-clean-ru'
const ru = '@devos-dsh/dsh-russian-lang'
const mobile = '@devos-dsh/dsh-mobile'

// Полные ответы публичного pluginManager без доступа к профилю разработчика.
function fixture(...names) {
  const live = names.map((moduleName, i) => ({ moduleName, entryId: `include:${i}`, enabled: true, fiberPhase: 'active' }))
  const bundles = live.map(({ moduleName, entryId }) => ({
    name: moduleName, version: '1.6.9', installed: true, enabled: true, official: false,
    source: 'PRIVATE', rows: [{ moduleName, entryId }],
  }))
  const services = {
    pluginManager: { async listBundles() { return bundles }, async listPlugins() { return live } },
    commands: { register() {} }, settings: { configure() {} }, systemPrompt: { section() {} },
    tools: { register() {} }, webServer: { register() {} }, jobs: { start() {} }, connection: {},
    storageDomain: { get() {} }, sessions: { get() {} }, sessionPersistence: { stat() {}, open() {} },
    workspaceRegistry: { get() {} },
  }
  const reads = []
  const ctx = new Proxy({ get: key => services[key] }, {
    get(target, prop) {
      if (prop === 'get') return target.get
      reads.push(prop)
      throw new Error('недопустимое чтение сервиса')
    },
  })
  return { ctx, bundles, live, services, reads }
}

test('Session Clean: строгий Cordis, методы хранилища и необязательные зависимости', async () => {
  const { ctx, services, reads } = fixture(clean)
  const report = await inspectDevosApiHealth(ctx, { dshVersion: '0.99.0-future.1' })
  assert.equal(report.ok, true)
  assert.match(formatDevosApiHealthText(report), /DSH 0\.99\.0-future\.1/)
  delete services.tools.register
  delete services.jobs.start
  const degraded = await inspectDevosApiHealth(ctx)
  assert.equal(degraded.plugins[0].status, 'degraded')
  assert.deepEqual(degraded.plugins[0].degraded, ['jobs.start', 'tools.register'])
  delete services.sessionPersistence.open
  const broken = await inspectDevosApiHealth(ctx)
  assert.equal(broken.ok, false)
  assert.deepEqual(broken.plugins[0].missing, ['sessionPersistence.open'])
  assert.deepEqual(reads, [])
})

test('Вложенные методы и исключения геттеров не прерывают проверку соседей', async () => {
  const { ctx, services } = fixture('@devos-dsh/dsh-kimi-code', clean)
  services.llm = { registerAdapter() {}, registerConfigurableProviders() {} }
  services.credentials = { modifyRecord() {}, deleteRecord() {} }
  services.settings.mutate = () => {}
  services.connection = { get fetch() { throw Error('недоступно') } }
  const report = await inspectDevosApiHealth(ctx)
  assert.deepEqual(report.plugins[0].missing, ['credentials.readRecord', 'connection.fetch.register'])
  assert.equal(report.plugins[1].status, 'ok')
})

test('Неизвестный пакет, остановка, ошибка загрузки и отсутствие записи не дают ложного успеха', async () => {
  const { ctx, bundles, live } = fixture('unknown', clean, ru, mobile, 'constructor', 'disabled', 'unavailable')
  live[1].fiberPhase = 'failed'
  live[1].diagnostic = 'PRIVATE'
  live[2].fiberPhase = 'loading'
  delete bundles[3].rows[0].entryId
  bundles[5].enabled = false
  bundles[5].error = { code: 'incompatible-version' }
  bundles[6].installed = false
  const report = await inspectDevosApiHealth(ctx)
  assert.equal(report.ok, false)
  assert.deepEqual(report.summary, { total: 7, ok: 0, broken: 2, inactive: 2, unchecked: 2, disabled: 1, degraded: 0 })
  assert.ok(report.plugins.every(p => !p.handlesTotal))
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
  assert.doesNotMatch(formatDevosApiHealthText(report), /✔/)
})

test('Пустой или недоступный реестр не подменяется глобальными данными', async () => {
  const { ctx, services } = fixture()
  assert.equal((await inspectDevosApiHealth(ctx)).ok, false)
  services.pluginManager.listPlugins = async () => { throw Error('PRIVATE') }
  const report = await inspectDevosApiHealth(ctx)
  assert.equal(report.registryAvailable, false)
  assert.equal(report.ok, false)
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/)
  assert.equal((await inspectDevosApiHealth({})).ok, false)
})

test('Старые версии, клиент, дубли и удалённые пакеты не меняют вердикт Host', async () => {
  const { ctx, bundles, live } = fixture(mobile)
  bundles.push(bundles[0])
  const handle = { id: 'webServer.register', kind: 'critical', ok: false }
  const host = { checkedAt: Date.now(), handles: [handle, handle], version: 'old' }
  const healthStore = { [mobile]: { host, client: { missing: ['slots'] } }, 'dsh-mobile': { host }, deleted: { host } }
  const inspect = () => inspectDevosApiHealth(ctx, { healthStore })
  const report = await inspect()
  assert.equal(report.summary.total, 1)
  assert.equal(report.plugins[0].selfReported, false)
  assert.equal(report.plugins[0].version, '1.6.9')
  assert.equal(report.ok, true)
  host.version = '1.6.9'
  host.checkedAt = Date.now() - 70_000
  assert.equal((await inspect()).plugins[0].selfReported, false)
  host.checkedAt = Date.now()
  const current = (await inspect()).plugins[0]
  assert.equal(current.selfReported, true)
  assert.equal(current.handlesTotal, 3)
  assert.equal(current.status, 'ok')
  live[0].enabled = false
  assert.equal((await inspect()).plugins[0].selfReported, false)
})

test('Многомодульный бандл: отключённый провайдер не мешает, остановка основного модуля видна', async () => {
  const { ctx, bundles, live } = fixture(clean)
  bundles[0].rows.push({ moduleName: 'provider', entryId: 'other' })
  live.push({ moduleName: 'provider', entryId: 'other', enabled: false, fiberPhase: null })
  assert.equal((await inspectDevosApiHealth(ctx)).ok, true)
  live[0].moduleName = 'replacement'
  assert.equal((await inspectDevosApiHealth(ctx)).plugins[0].status, 'inactive')
  live[0].moduleName = clean
  live[1].enabled = true
  live[1].fiberPhase = 'active'
  live[0].enabled = false
  assert.equal((await inspectDevosApiHealth(ctx)).ok, false)
})

test('Команды используют живой реестр; при повторном монтаже удаляется только свой отчёт', async () => {
  const { ctx, services, live } = fixture(ru)
  const registered = new Map()
  services.commands.register = def => {
    registered.set(def.name, def)
    return () => { if (registered.get(def.name) === def) registered.delete(def.name) }
  }
  const first = registerApiHealthInspector(ctx)
  const second = registerApiHealthInspector(ctx)
  first()
  try {
    assert.ok(globalThis[DEVOS_API_HEALTH_KEY][ru].host.handles.length)
    assert.equal((await registered.get('api-check').handler({})).kind, 'success')
    live[0].fiberPhase = 'failed'
    assert.equal((await registered.get('проверка-api').handler({})).kind, 'error')
  } finally { second() }
  assert.equal(globalThis[DEVOS_API_HEALTH_KEY][ru], undefined)
  assert.equal(registered.size, 0)
})

test('Отключённые и сторонние пакеты не ломают команду; системные пакеты исключены', async () => {
  const { ctx, bundles, services } = fixture(ru, 'third-party', 'dsh-base')
  bundles[0].enabled = false
  bundles[2].availability = 'installation'
  let command
  services.commands.register = def => { command = def }
  const dispose = registerApiHealthInspector(ctx)
  try {
    const report = await inspectDevosApiHealth(ctx)
    assert.equal(report.summary.ok, 0)
    assert.equal(report.summary.total, 2)
    assert.equal((await command.handler({})).kind, 'success')
  } finally { dispose() }
})

test('Контракты Host используют методы владельцев, а не случайные сервисы', async () => {
  const { ctx, services } = fixture(...['antigravity-acp-ru', 'team-budget', 'saynext', 'mermaid', 'docwiki-memory', 'team-composer'].map(id => `@devos-dsh/dsh-${id}`))
  delete services.tools
  const { plugins } = await inspectDevosApiHealth(ctx)
  for (const [i, id] of ['subprocess.spawn', 'subagents.rootOf', 'llm.stream', 'ctx.effect', 'connection.fetch.register', 'storageDomain.open'].entries()) {
    assert.ok(plugins[i].missing.includes(id), id)
  }
  assert.deepEqual(plugins[4].degraded, ['tools.register'])
  assert.ok(!plugins[5].missing.includes('agentPresets.register'))
})

test('HTTP: только владелец, без кэша, до авторизации реестр не читается', async () => {
  const { ctx, services, bundles } = fixture(clean)
  let calls = 0
  services.pluginManager.listBundles = async () => { calls++; return bundles }
  const route = apiHealthRoute(ctx)
  assert.equal(route.auth, 'required')
  const owner = { principal: { kind: 'owner' }, signal: new AbortController().signal }
  async function request(peer, method = 'GET', host = '127.0.0.1') {
    const response = {
      writeHead(code, headers) { this.code = code; this.headers = headers },
      end(body) { this.body = body },
    }
    await route.handler({ method, headers: { host } }, response, peer)
    assert.match(response.headers['cache-control'], /no-store/)
    return response
  }
  for (const peer of [undefined, { principal: { kind: 'guest' } }, { ...owner, signal: AbortSignal.abort() }]) {
    const denied = await request(peer)
    assert.equal(denied.code, 403)
    assert.doesNotMatch(denied.body, /session-clean/)
  }
  assert.equal((await request(owner, 'GET', 'other.example')).code, 403)
  assert.equal((await request(owner, 'POST')).code, 405)
  assert.equal(calls, 0)
  const result = await request(owner)
  assert.equal(result.code, 200)
  assert.equal(JSON.parse(result.body).plugins[0].name, clean)
  assert.equal((await request(owner, 'HEAD')).body, undefined)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEVOS_API_HEALTH_KEY,
  inspectDevosApiHealth,
  formatDevosApiHealthText,
  recordPluginApiHealth,
  registerApiHealthInspector,
} from '../lib/api-health.js'

test('inspectDevosApiHealth: подтверждает доступность реальных API-ручек независимо от номера версии DSH', () => {
  const healthStore = {}
  const mockCtx = {
    tools: { register() {} },
    commands: { register() {} },
    agents: { currentInitiator() {} },
    llm: {},
    sessions: {},
    webServer: { register() {} },
    jobs: {},
  }
  const report = inspectDevosApiHealth(mockCtx, {
    dshVersion: '0.99.0-future.1',
    bundles: [
      { name: '@devos-dsh/billion-context', version: '0.1.221' },
      { name: '@devos-dsh/dsh-session-clean-ru', version: '1.6.8' },
    ],
    healthStore,
  })
  assert.equal(report.ok, true)
  assert.equal(report.summary.broken, 0)
  assert.equal(report.summary.ok, 2)
  const text = formatDevosApiHealthText(report)
  assert.match(text, /DSH 0\.99\.0-future\.1/)
  assert.match(text, /✔ @devos-dsh\/billion-context@0\.1\.221/)
})

test('inspectDevosApiHealth: фиксирует частичную деградацию и поломку критической ручки по имени метода', () => {
  const healthStore = {
    '@devos-dsh/billion-context': {
      client: {
        ok: true,
        handles: [{ id: 'uiConversation.events.forEvent', kind: 'optional', ok: false }],
        missing: [],
        degraded: ['uiConversation.events.forEvent'],
      },
    },
  }
  const mockCtx = {
    tools: {}, // register отсутствует -> критическая поломка у session-clean-ru и billion-context
    commands: { register() {} },
    agents: { currentInitiator() {} },
    webServer: { register() {} },
  }
  const report = inspectDevosApiHealth(mockCtx, {
    dshVersion: '0.5.0-alpha.1',
    bundles: [
      { name: '@devos-dsh/billion-context', version: '0.1.221' },
      { name: '@devos-dsh/dsh-russian-lang', version: '0.4.55' },
    ],
    healthStore,
  })
  assert.equal(report.ok, false)
  const bili = report.plugins.find((p) => p.name === '@devos-dsh/billion-context')
  assert.equal(bili.status, 'broken')
  assert.deepEqual(bili.missing, ['tools.register'])
  assert.ok(bili.degraded.includes('client:uiConversation.events.forEvent'))

  const ru = report.plugins.find((p) => p.name === '@devos-dsh/dsh-russian-lang')
  assert.equal(ru.status, 'degraded')
})

test('registerApiHealthInspector: регистрирует слэш-команду /api-check и записывает самоотчёт', async () => {
  const prevProfileDir = process.env.DSH_PROFILE_DIR
  process.env.DSH_PROFILE_DIR = 'D:\\__nonexistent_test_profile__'
  delete globalThis[DEVOS_API_HEALTH_KEY]
  const registered = new Map()
  const mockCtx = {
    commands: {
      register(def) {
        registered.set(def.name, def)
        return () => registered.delete(def.name)
      },
    },
    settings: {},
    systemPrompt: { section() {} },
    webServer: { register() {} },
  }
  const dispose = registerApiHealthInspector(mockCtx)
  try {
    assert.ok(registered.has('api-check'))
    assert.ok(registered.has('проверка-api'))
    assert.ok(globalThis[DEVOS_API_HEALTH_KEY]['@devos-dsh/dsh-russian-lang'])
    recordPluginApiHealth('@devos-dsh/dsh-mermaid', 'client', {
      ok: true,
      handles: [{ id: 'slots.register', kind: 'critical', ok: true }],
      missing: [],
      degraded: [],
    })
    const res = await registered.get('api-check').handler({})
    assert.equal(res.kind, 'success')
    assert.match(res.text, /@devos-dsh\/dsh-mermaid/)
  } finally {
    dispose()
    if (prevProfileDir === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = prevProfileDir
  }
})

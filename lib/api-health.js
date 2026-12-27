import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isTrustedLocalRequest } from './translator.js'

export const DEVOS_API_HEALTH_KEY = '__DEVOS_API_HEALTH__'
const ownName = '@devos-dsh/dsh-russian-lang'
const ownVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

// В контракт включаем только Host-зависимости. Метод проверяем, но не вызываем.
function contract(critical, optional = []) {
  return [...critical.map(id => ({ id, kind: 'critical' })), ...optional.map(id => ({ id, kind: 'optional' }))]
}

const modelProvider = ['llm.registerConfigurableProviders', 'llm.registerAdapter', 'credentials.readRecord',
  'credentials.modifyRecord', 'credentials.deleteRecord', 'connection.fetch.register', 'settings.configure', 'settings.mutate']
const mobile = contract(['webServer.register', 'connection'], ['commands.register'])
const guardian = contract(['llm.stream', 'llm.listModels', 'llm.listProviders', 'connection.fetch.register'])
export const PLUGIN_HOST_CONTRACTS = {
  '@devos-dsh/billion-context': contract(['tools.register', 'commands.register', 'agents.currentInitiator'], ['llm', 'sessions']),
  '@devos-dsh/dsh-chatgpt-codex': contract(modelProvider, ['tools.register']),
  '@devos-dsh/dsh-antigravity-acp-ru': contract([
    'llm.registerAdapter', 'subprocess.spawn', 'ctx.effect', 'ctx.on', 'ctx.get', 'ctx.inject', 'ctx.plugin',
  ]),
  '@devos-dsh/dsh-kimi-code': contract(modelProvider),
  [ownName]: contract([], ['settings.configure', 'commands.register', 'systemPrompt.section', 'webServer.register']),
  '@devos-dsh/dsh-session-clean-ru': contract([
    'webServer.register', 'connection', 'storageDomain.get', 'sessions.get', 'sessionPersistence.stat',
    'sessionPersistence.open', 'workspaceRegistry.get',
  ], ['jobs.start', 'tools.register']),
  '@devos-dsh/dsh-remote-cua-win': contract(['tools.register', 'ctx.plugin', 'ctx.inject'], ['connection.fetch.register']),
  '@devos-dsh/dsh-computer-use-win': contract(['tools.register', 'ctx.plugin', 'ctx.inject'], ['webServer.register']),
  '@devos-dsh/browser-use': contract(['commands.register', 'tools.register', 'agents.get']),
  '@devos-dsh/dsh-docwiki-memory': contract(['connection.fetch.register'], ['tools.register']),
  '@devos-dsh/dsh-approval-reminder': contract([], ['ctx.inject', 'ctx.effect']),
  '@devos-dsh/dsh-saynext': contract(['ctx.on', 'llm.stream', 'sessions.list'], ['ctx.inject', 'commands.register']),
  '@devos-dsh/dsh-mermaid': contract(['webServer.register', 'ctx.effect'], ['settings.configure']),
  '@devos-dsh/dsh-team-budget': contract(['sessionProjections.register', 'commands.register', 'agents.get', 'subagents.rootOf']),
  '@devos-dsh/dsh-team-composer': contract([
    'llm.listProviders', 'llm.listModels', 'llm.resolveModelInfo', 'llm.resolveCallConfig', 'tools.register',
    'tools.guard', 'tools.include', 'storageDomain.open', 'connection.fetch.register', 'agents.get',
  ], ['agentPresets.inspectCompositions']),
  '@devos-dsh/dsh-guardian': guardian,
  'dsh-guardian': guardian,
  '@devos-dsh/dsh-mobile': mobile,
  'dsh-mobile': mobile,
  '@devos-dsh/dsh-mnemon': contract(['tools.register', 'commands.register', 'agents.get', 'agents.create'], ['llm']),
  '@devos-dsh/dsh-project-sync': contract([
    'connection.fetch.register', 'sessionQuery.listSessions', 'sessionQuery.readSession', 'sessionQuery.readTitleSnapshots',
    'sessionPersistence.list', 'sessionPersistence.stat', 'sessionPersistence.open', 'sessionPersistence.create',
    'workspaceRegistry.list', 'sessions.get',
  ]),
}

// В строгом Cordis прямое чтение неинъецированного сервиса недопустимо даже после неудачи get().
function resolveService(ctx, name) {
  try { return typeof ctx?.get === 'function' ? ctx.get(name) : ctx?.[name] } catch { return undefined }
}

// Не выдаём версию соседней зависимости профиля за версию запущенного DSH.
export function detectDshRuntimeVersion(env = process.env) {
  try {
    const pkg = JSON.parse(readFileSync(join(env.DSH_INSTALL_DIR, 'package.json'), 'utf8'))
    if (typeof pkg.version === 'string') return pkg.version
  } catch { /* установка не раскрывает версию */ }
  return 'unknown'
}

// Ошибка геттера, в том числе у вложенной ручки, относится только к этой проверке.
function checkHostRule(ctx, { id, kind }) {
  const [service, ...path] = id.split('.')
  let value = service === 'ctx' ? ctx : resolveService(ctx, service)
  try {
    for (const key of path) value = value?.[key]
    return { id, kind, ok: path.length ? typeof value === 'function' : Boolean(value) }
  } catch { return { id, kind, ok: false } }
}

// Привязываем строки бандла к живым записям загрузчика, а не только к имени модуля.
function loadState(bundle, entries) {
  if (!bundle.enabled) return 'disabled'
  if (bundle.error || bundle.installed === false) return 'unavailable'
  const rows = (bundle.rows || []).map(row => {
    const live = row.entryId && entries.get(row.entryId)
    return live?.moduleName === row.moduleName ? live : undefined
  })
  if (rows.some(row => row?.enabled && row.fiberPhase === 'failed')) return 'failed'
  if (!rows.length || rows.some(row => !row)) return 'inactive'
  // У пакетов с несколькими альтернативными провайдерами отключённые строки штатны.
  const enabled = rows.filter(row => row.enabled)
  if (!enabled.length) return 'disabled'
  if (rows.some(row => row.moduleName === bundle.name && !row.enabled)) return 'inactive'
  return enabled.every(row => row.fiberPhase === 'active') ? 'active' : 'inactive'
}

// Самоотчёт — только признак участия, а не источник пакетов или вердикта.
// Снимки старше минуты, другой версии и клиентские данные не учитываем.
function hasCurrentReport(store, name, version) {
  try {
    const host = store?.[name]?.host
    const age = Date.now() - host?.checkedAt
    return Boolean(version && host?.version === version && age >= 0 && age <= 60_000 && host.handles?.length)
  } catch { return false }
}

// Оба метода pluginManager возвращают полные массивы без постраничного обхода.
export async function inspectDevosApiHealth(ctx, options = {}) {
  const dshVersion = options.dshVersion || detectDshRuntimeVersion(options.env)
  const plugins = []
  const summary = { total: 0, ok: 0, degraded: 0, broken: 0, unchecked: 0, inactive: 0, disabled: 0 }
  const manager = resolveService(ctx, 'pluginManager')
  let bundles, entries
  try {
    const [available, live] = await Promise.all([manager.listBundles(), manager.listPlugins()])
    bundles = new Map(available.filter(b => !b.official && b.availability !== 'installation' && (b.installed || b.enabled)).map(b => [b.name, b]))
    entries = new Map(live.map(row => [row.entryId, row]))
  } catch {
    return { dshVersion, plane: 'host', checkedAt: Date.now(), ok: false, registryAvailable: false, summary, plugins }
  }
  for (const [name, bundle] of bundles) {
    const state = loadState(bundle, entries)
    const rules = Object.hasOwn(PLUGIN_HOST_CONTRACTS, name) ? PLUGIN_HOST_CONTRACTS[name] : []
    const handles = state === 'active' ? rules.map(rule => checkHostRule(ctx, rule)) : []
    const missing = handles.filter(h => !h.ok && h.kind === 'critical').map(h => h.id)
    const degraded = handles.filter(h => !h.ok && h.kind === 'optional').map(h => h.id)
    let status = 'unchecked'
    if (state === 'disabled') status = 'disabled'
    else if (state === 'failed' || state === 'unavailable' || missing.length) status = 'broken'
    else if (state !== 'active') status = 'inactive'
    else if (degraded.length) status = 'degraded'
    else if (handles.length) status = 'ok'
    summary[status]++
    summary.total++
    const selfReported = state === 'active' && hasCurrentReport(options.healthStore || globalThis[DEVOS_API_HEALTH_KEY], name, bundle.version)
    plugins.push({ name, version: bundle.version || null, state, status, selfReported, handlesTotal: handles.length, missing, degraded, handles })
  }
  const ok = summary.ok > 0 && summary.ok === summary.total
  return { dshVersion, plane: 'host', checkedAt: Date.now(), ok, registryAvailable: true, summary, plugins }
}

// Формулировки ограничены наличием Host API: клиент и выполнение операций не проверялись.
export function formatDevosApiHealthText(report) {
  const s = report.summary
  if (!report.registryAvailable) return 'Реестр плагинов DSH недоступен. Host API не проверены.'
  const lines = [`Host API (DSH ${report.dshVersion}), клиент не проверялся. Пакетов: ${s.total}, доступны: ${s.ok}, деградация: ${s.degraded}, ошибки: ${s.broken}, без проверок: ${s.unchecked}, неактивны: ${s.inactive}, отключены: ${s.disabled}.`]
  for (const p of report.plugins) {
    const label = p.name + (p.version ? `@${p.version}` : '')
    if (p.status === 'ok') lines.push(`✔ ${label} — Host API доступны (${p.handlesTotal})`)
    else if (p.state !== 'active') lines.push(`• ${label} — состояние загрузки: ${p.state}`)
    else if (p.status === 'unchecked') lines.push(`• ${label} — нет проверок Host API`)
    else lines.push(`${p.missing.length ? '✖' : '⚠'} ${label} — недоступны: ${[...p.missing, ...p.degraded].join(', ')}`)
  }
  return lines.join('\n')
}

// Не доверяем одному Host/Origin: проверяем назначенного DSH владельца до чтения реестра.
export function apiHealthRoute(ctx) {
  return {
    kind: 'exact', path: '/api/dsh-russian-lang/status/api-health', auth: 'required',
    async handler(request, response, peer) {
      const send = (code, body, extra) => {
        response.writeHead(code, { 'cache-control': 'private, no-store', 'content-type': 'application/json; charset=utf-8', ...extra })
        response.end(request.method === 'HEAD' ? undefined : JSON.stringify(body))
      }
      if (peer?.principal?.kind !== 'owner' || peer.signal?.aborted || !isTrustedLocalRequest(request, ctx)) return send(403, { error: 'Forbidden' })
      if (!['GET', 'HEAD'].includes(request.method)) return send(405, { error: 'Method not allowed' }, { allow: 'GET, HEAD' })
      try {
        const report = await inspectDevosApiHealth(ctx)
        if (peer.signal?.aborted) return send(403, { error: 'Forbidden' })
        send(report.registryAvailable ? 200 : 503, report)
      } catch { send(500, { error: 'Internal server error' }) }
    },
  }
}

// Публикуем живую самопроверку и освобождаем только свою регистрацию при HMR.
export function registerApiHealthInspector(ctx) {
  const disposers = []
  const store = globalThis[DEVOS_API_HEALTH_KEY] ||= Object.create(null)
  const entry = store[ownName] ||= Object.create(null)
  const readHost = () => {
    const handles = PLUGIN_HOST_CONTRACTS[ownName].map(rule => checkHostRule(ctx, rule))
    return { version: ownVersion, checkedAt: Date.now(), handles, ok: handles.every(h => h.ok) }
  }
  try {
    Object.defineProperty(entry, 'host', { configurable: true, enumerable: true, get: readHost })
    disposers.push(() => {
      if (Object.getOwnPropertyDescriptor(entry, 'host')?.get === readHost) delete entry.host
      if (store[ownName] === entry && !Object.keys(entry).length) delete store[ownName]
    })
  } catch { /* чужая неизменяемая запись не должна мешать регистрации команд */ }
  const commands = resolveService(ctx, 'commands')
  for (const name of ['api-check', 'проверка-api']) {
    try {
      const dispose = commands?.register({
        name, description: 'Проверить Host API установленных плагинов DSH',
        handler: async () => {
          const report = await inspectDevosApiHealth(ctx)
          const { total, broken, inactive, degraded } = report.summary
          const failed = !report.registryAvailable || !total || broken || inactive || degraded
          return { kind: failed ? 'error' : 'success', text: formatDevosApiHealthText(report) }
        },
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch { /* команда уже занята или недоступна */ }
  }
  const timer = setTimeout(async () => {
    try {
      const report = await inspectDevosApiHealth(ctx)
      if (!disposers.length) return
      const logger = resolveService(ctx, 'logger')
      const { broken, inactive, unchecked, degraded } = report.summary
      if (!report.registryAvailable) logger?.warn?.('[devos-api-health] Реестр DSH недоступен')
      else if (!report.ok) logger?.warn?.(`[devos-api-health] Host: ошибки ${broken}, неактивны ${inactive}, без проверок ${unchecked}, деградация ${degraded}, отключены ${report.summary.disabled}`)
    } catch { /* фоновая диагностика не должна прерывать работу хоста */ }
  }, 3000)
  timer.unref?.()
  disposers.push(() => clearTimeout(timer))
  return () => {
    while (disposers.length) {
      try { disposers.pop()() } catch { /* продолжаем освобождать остальные регистрации */ }
    }
  }
}

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Глобальный ключ в процессе DSH, куда плагины DevOS публикуют результаты самопроверки своих API-ручек.
export const DEVOS_API_HEALTH_KEY = '__DEVOS_API_HEALTH__'

// Реестр требуемых Host API-ручек DSH (сервис, метод, критичность) для плагинов экосистемы DevOS.
export const PLUGIN_HOST_CONTRACTS = {
  '@devos-dsh/billion-context': [
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'commands', method: 'register', kind: 'critical' },
    { service: 'agents', method: 'currentInitiator', kind: 'critical' },
    { service: 'llm', kind: 'optional' },
    { service: 'sessions', kind: 'optional' },
  ],
  '@devos-dsh/dsh-chatgpt-codex': [
    { service: 'llm', kind: 'critical' },
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'credentials', method: 'modifyRecord', kind: 'critical' },
    { service: 'settings', kind: 'critical' },
  ],
  '@devos-dsh/dsh-antigravity-acp-ru': [
    { service: 'llm', kind: 'critical' },
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-kimi-code': [
    { service: 'llm', kind: 'critical' },
    { service: 'credentials', method: 'modifyRecord', kind: 'critical' },
    { service: 'connection', kind: 'critical' },
    { service: 'settings', kind: 'critical' },
  ],
  '@devos-dsh/dsh-russian-lang': [
    { service: 'settings', kind: 'optional' },
    { service: 'commands', method: 'register', kind: 'optional' },
    { service: 'systemPrompt', method: 'section', kind: 'optional' },
    { service: 'webServer', method: 'register', kind: 'optional' },
  ],
  '@devos-dsh/dsh-session-clean-ru': [
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'webServer', method: 'register', kind: 'critical' },
    { service: 'jobs', kind: 'optional' },
  ],
  '@devos-dsh/dsh-remote-cua-win': [
    { service: 'settings', kind: 'optional' },
    { service: 'mcpManager', kind: 'optional' },
  ],
  '@devos-dsh/dsh-computer-use-win': [
    { service: 'settings', kind: 'optional' },
    { service: 'mcpManager', kind: 'optional' },
  ],
  '@devos-dsh/browser-use': [
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'agents', kind: 'optional' },
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-docwiki-memory': [
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-approval-reminder': [
    { service: 'webServer', method: 'register', kind: 'optional' },
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-saynext': [
    { service: 'llm', kind: 'critical' },
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-mermaid': [
    { service: 'settings', kind: 'optional' },
  ],
  '@devos-dsh/dsh-team-budget': [
    { service: 'llm', kind: 'critical' },
    { service: 'agents', kind: 'optional' },
  ],
  '@devos-dsh/dsh-team-composer': [
    { service: 'llm', kind: 'critical' },
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'agentPresets', method: 'register', kind: 'critical' },
    { service: 'storageDomain', kind: 'critical' },
  ],
  '@devos-dsh/dsh-guardian': [
    { service: 'llm', kind: 'critical' },
    { service: 'connection', kind: 'optional' },
  ],
  '@devos-dsh/dsh-mobile': [
    { service: 'webServer', method: 'register', kind: 'critical' },
    { service: 'commands', method: 'register', kind: 'optional' },
    { service: 'llm', kind: 'optional' },
  ],
  'dsh-mobile': [
    { service: 'webServer', method: 'register', kind: 'critical' },
    { service: 'commands', method: 'register', kind: 'optional' },
    { service: 'llm', kind: 'optional' },
  ],
  '@devos-dsh/dsh-mnemon': [
    { service: 'tools', method: 'register', kind: 'critical' },
    { service: 'commands', method: 'register', kind: 'optional' },
    { service: 'llm', kind: 'optional' },
  ],
  '@devos-dsh/dsh-project-sync': [
    { service: 'tools', method: 'register', kind: 'optional' },
    { service: 'webServer', method: 'register', kind: 'optional' },
  ],
}

// Безопасно извлекает сервис из контекста Cordis по имени без выброса исключений.
function resolveService(ctx, name) {
  if (!ctx || typeof ctx !== 'object') return undefined
  try {
    if (ctx[name] !== undefined) return ctx[name]
  } catch { /* геттер Cordis может бросить при неактивном контексте */ }
  try {
    if (typeof ctx.get === 'function') return ctx.get(name)
  } catch { /* сервис не зарегистрирован */ }
  return undefined
}

// Определяет версию запущенного рантайма DSH из переменных окружения или соседних node_modules.
export function detectDshRuntimeVersion(env = process.env) {
  const candidates = []
  if (env.DSH_INSTALL_DIR) candidates.push(join(env.DSH_INSTALL_DIR, 'package.json'))
  try {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (let i = 0; i < 6; i++) {
      candidates.push(join(dir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* ignore */ }
  for (const file of candidates) {
    try {
      if (existsSync(file)) {
        const pkg = JSON.parse(readFileSync(file, 'utf8'))
        if (typeof pkg?.version === 'string' && pkg.version) return pkg.version
      }
    } catch { /* ignore */ }
  }
  return 'unknown'
}

// Читает список подключённых пользовательских бандлов из package.json активного профиля DSH.
export function readProfileBundles(profileDir) {
  const dir = profileDir || process.env.DSH_PROFILE_DIR || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'profiles', process.env.DSH_PROFILE || 'desktop')
  const pkgPath = resolve(dir, 'package.json')
  try {
    if (!existsSync(pkgPath)) return []
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
    const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : []
    const deps = pkg?.dependencies || {}
    return bundles
      .filter((name) => typeof name === 'string' && !name.startsWith('@deepseek-ai/'))
      .map((name) => {
        let installedVersion = null
        const modPkg = join(dir, 'node_modules', ...name.split('/'), 'package.json')
        try {
          if (existsSync(modPkg)) installedVersion = JSON.parse(readFileSync(modPkg, 'utf8'))?.version || null
        } catch { /* ignore */ }
        return { name, spec: deps[name] || null, version: installedVersion }
      })
  } catch {
    return []
  }
}

// Записывает отчёт самопроверки ручек конкретного плагина в общий реестр globalThis.__DEVOS_API_HEALTH__.
export function recordPluginApiHealth(packageName, plane, report) {
  const root = globalThis[DEVOS_API_HEALTH_KEY] || (globalThis[DEVOS_API_HEALTH_KEY] = Object.create(null))
  const prev = root[packageName] || Object.create(null)
  root[packageName] = { ...prev, [plane]: { ...report, checkedAt: Date.now() } }
  return root[packageName]
}

// Проверяет доступность одной Host API-ручки (сервиса и его метода) в живом контексте Cordis.
function checkHostRule(ctx, rule) {
  const id = rule.method ? `${rule.service}.${rule.method}` : rule.service
  const svc = resolveService(ctx, rule.service)
  const ok = svc !== undefined && svc !== null && (!rule.method || typeof svc[rule.method] === 'function')
  return { id, kind: rule.kind || 'critical', ok }
}

// Строит полный снимок совместимости всех установленных плагинов профиля по реальным API-ручкам DSH.
export function inspectDevosApiHealth(ctx, options = {}) {
  const dshVersion = options.dshVersion || detectDshRuntimeVersion(options.env)
  const bundles = options.bundles || readProfileBundles(options.profileDir)
  const selfReports = (options.healthStore || globalThis[DEVOS_API_HEALTH_KEY]) || {}

  const names = new Set(bundles.map((b) => b.name))
  for (const key of Object.keys(selfReports)) names.add(key)

  const plugins = []
  let brokenCount = 0
  let degradedCount = 0

  for (const name of names) {
    const bundleMeta = bundles.find((b) => b.name === name)
    const rules = PLUGIN_HOST_CONTRACTS[name] || []
    const hostHandles = rules.map((r) => checkHostRule(ctx, r))
    const self = selfReports[name]

    // Объединяем центральную проверку с собственным отчётом плагина, если он его опубликовал.
    if (Array.isArray(self?.host?.handles)) {
      const seen = new Set(hostHandles.map((h) => h.id))
      for (const h of self.host.handles) {
        if (!seen.has(h.id)) hostHandles.push(h)
      }
    }

    const missing = hostHandles.filter((h) => !h.ok && h.kind === 'critical').map((h) => h.id)
    const degraded = hostHandles.filter((h) => !h.ok && h.kind !== 'critical').map((h) => h.id)
    if (Array.isArray(self?.client?.missing)) {
      for (const m of self.client.missing) missing.push(`client:${m}`)
    }
    if (Array.isArray(self?.client?.degraded)) {
      for (const d of self.client.degraded) degraded.push(`client:${d}`)
    }

    const status = missing.length > 0 ? 'broken' : degraded.length > 0 ? 'degraded' : 'ok'
    if (status === 'broken') brokenCount += 1
    else if (status === 'degraded') degradedCount += 1

    plugins.push({
      name,
      version: self?.host?.version || bundleMeta?.version || null,
      selfReported: Boolean(self?.host || self?.client),
      status,
      handlesTotal: hostHandles.length + (Array.isArray(self?.client?.handles) ? self.client.handles.length : 0),
      missing,
      degraded,
      handles: hostHandles,
    })
  }

  return {
    dshVersion,
    checkedAt: Date.now(),
    ok: brokenCount === 0,
    summary: {
      total: plugins.length,
      ok: plugins.length - brokenCount - degradedCount,
      degraded: degradedCount,
      broken: brokenCount,
    },
    plugins,
  }
}

// Форматирует человекочитаемый русский отчёт о проверке API-ручек для слэш-команды /api-check и логов.
export function formatDevosApiHealthText(report) {
  const head = `Проверка API-ручек плагинов (DSH ${report.dshVersion}): проверено ${report.summary.total}, исправно ${report.summary.ok}, частичная деградация ${report.summary.degraded}, нарушено ${report.summary.broken}.`
  const lines = [head]
  for (const p of report.plugins) {
    const ver = p.version ? `@${p.version}` : ''
    if (p.status === 'ok') {
      lines.push(`✔ ${p.name}${ver} — API-ручки доступны (${p.handlesTotal})`)
    } else if (p.status === 'degraded') {
      lines.push(`⚠ ${p.name}${ver} — работает с деградацией (недоступны опциональные ручки: ${p.degraded.join(', ')})`)
    } else {
      lines.push(`✖ ${p.name}${ver} — нарушены критические API-ручки: ${p.missing.join(', ')}`)
    }
  }
  return lines.join('\n')
}

// Регистрирует стартовую самодиагностику API-ручек и команды /api-check (/проверка-api) в контексте DSH.
export function registerApiHealthInspector(ctx) {
  const disposers = []

  // Публикуем собственный отчёт плагина dsh-russian-lang.
  const selfHandles = PLUGIN_HOST_CONTRACTS['@devos-dsh/dsh-russian-lang'].map((r) => checkHostRule(ctx, r))
  recordPluginApiHealth('@devos-dsh/dsh-russian-lang', 'host', {
    ok: selfHandles.every((h) => h.ok || h.kind !== 'critical'),
    handles: selfHandles,
  })

  const commands = resolveService(ctx, 'commands')
  if (commands && typeof commands.register === 'function') {
    for (const cmdName of ['api-check', 'проверка-api']) {
      try {
        const disp = commands.register({
          name: cmdName,
          description: 'Проверить совместимость установленных плагинов по реальным API-ручкам DSH',
          handler: async () => {
            const report = inspectDevosApiHealth(ctx)
            return { kind: report.ok ? 'success' : 'error', text: formatDevosApiHealthText(report) }
          },
        })
        if (typeof disp === 'function') disposers.push(disp)
      } catch { /* команда уже занята — не блокируем запуск */ }
    }
  }

  // Отложенная фоновая сверка после завершения монтирования всех соседних бандлов профиля.
  const timer = setTimeout(() => {
    try {
      const report = inspectDevosApiHealth(ctx)
      const logger = typeof ctx?.logger === 'function' ? ctx.logger('devos-api-health') : ctx?.logger
      if (!report.ok) {
        const brokenList = report.plugins.filter((p) => p.status === 'broken').map((p) => `${p.name} [${p.missing.join(', ')}]`).join('; ')
        if (typeof logger?.warn === 'function') {
          logger.warn(`[devos-api-health] В DSH ${report.dshVersion} изменились критические API-ручки у плагинов: ${brokenList}`)
        }
      } else if (typeof logger?.info === 'function') {
        logger.info(`[devos-api-health] DSH ${report.dshVersion}: все критические API-ручки для ${report.summary.total} плагинов профиля доступны.`)
      }
    } catch { /* диагностика никогда не роняет хост */ }
  }, 3000)
  if (typeof timer?.unref === 'function') timer.unref()
  disposers.push(() => clearTimeout(timer))

  return () => {
    while (disposers.length > 0) {
      const fn = disposers.pop()
      try { fn() } catch { /* ignore */ }
    }
  }
}

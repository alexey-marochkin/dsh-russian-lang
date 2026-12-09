import {readFileSync} from 'node:fs'

const dict = JSON.parse(readFileSync(new URL('./locales/plugins/compat-sync.json', import.meta.url), 'utf8'))['dsh-plugin-compat-sync']
const messages = [
  [/^无法读取运行时版本（runtime.json 不存在且无 DSH_COMPAT_SYNC_RUNTIME_VERSION 覆盖），本轮跳过$/, 'unknownRuntime'],
  [/^版本一致（runtime (?<version>.+?)），无需同步$/, 'inSync'],
  [/^\[dry-run\] 检测到 (?<name>\S+) 版本 (?<installed>\S+)（声明 (?<spec>.*?)）≠ runtime (?<version>\S+)，将执行: (?<command>pnpm .+)$/, 'dryRun'],
  [/^未能在超时内取得 package.json.lock（可能有并发安装），本轮跳过$/, 'lockBusy'],
  [/^开始同步 (?<name>\S+): (?<installed>\S+) → (?<version>\S+?)（registry: (?<registry>.+)）$/, 'sync'],
  [/^开始同步 (?<name>\S+): (?<installed>\S+) → (?<version>\S+?)（默认 registry）$/, 'syncDefault'],
  [/^pnpm add 失败（exit timeout），尝试下一个 registry$/, 'pnpmTimeout'],
  [/^pnpm add 失败（exit (?<code>-?\d+)），尝试下一个 registry$/, 'pnpmError'],
  [/^安装后校验失败：(?<name>\S+) 实际版本仍为 (?<actual>\S+)（期望 (?<version>\S+)），尝试下一个 registry$/, 'verifyError'],
  [/^同步失败: (?<name>\S+)，最后输出: (?<output>[\s\S]*)$/, 'failed'],
  [/^(?<name>\S+) 已对齐到 (?<version>\S+)$/, 'aligned'],
  [/^全部对齐完成。重启 DeepSeek Harness 后新插件版本生效$/, 'restart'],
  [/^全部对齐完成。重启 DeepSeek Harness 后新插件版本生效（即将自动重启）$/, 'autoRestart'],
]

// Переводит сообщения плагина, сохраняя переменные и исходный вывод pnpm.
export function translateCompatMessage(text) {
  const retry = /^([\s\S]*)；(\d+)ms 后重试$/.exec(text)
  if (retry) return dict.retry.replace(/\{message\}|\{delay\}/g, field => field === '{delay}' ? retry[2] : translateCompatMessage(retry[1]))
  if (text.startsWith('巡检异常: ')) return dict.error.replace('{message}', () => text.slice('巡检异常: '.length))
  for (const [pattern, key] of messages) {
    const match = pattern.exec(text)
    if (match) return dict[key].replace(/\{(\w+)\}/g, (_, field) => match.groups[field])
  }
  return text
}

// Сохраняет время, уровень и границы многострочных записей исходного журнала.
export function translateCompatLog(log) {
  const entries = log.split(/(?=^\d{4}-\d\d-\d\dT[\d:.]+Z \[(?:info|warn|error)\] )/m)
  return entries.map(entry => entry.replace(/^(\S+ \[(?:info|warn|error)\] )([\s\S]*?)(\r?\n)?$/u,
    (_, prefix, message, ending) => prefix + translateCompatMessage(message) + (ending || ''))).join('')
}

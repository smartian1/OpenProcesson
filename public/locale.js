import zh from './zh.js'

export const language = typeof document === 'undefined' ? 'en' : document.documentElement.lang

export function translate(messages, key, values) {
  const text = messages && Object.hasOwn(messages, key) ? messages[key] : key
  return values.length ? text.replace(/\{(\d+)\}/g, (_, index) => values[index]) : text
}

export function t(key, ...values) {
  return translate(language === 'zh-CN' ? zh : null, key, values)
}

export function changeLanguage() {
  const next = language === 'zh-CN' ? 'en' : 'zh-CN'
  document.cookie = 'op_language=' + next + '; Path=/; Max-Age=31536000; SameSite=Lax'
  location.reload()
}

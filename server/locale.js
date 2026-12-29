import { AsyncLocalStorage } from 'node:async_hooks'
import { translate } from '../public/locale.js'
import shared from '../public/zh.js'
import server from './zh.js'

const languages = new AsyncLocalStorage()
const chinese = { ...shared, ...server }

export function language() {
  return languages.getStore() ?? 'en'
}

export function withLanguage(locale, callback) {
  return languages.run(locale, callback)
}

export function installLanguage(app) {
  // Keep concurrent requests and their asynchronous drawing streams isolated.
  app.addHook('onRequest', (request, reply, done) => {
    const cookies = request.headers.cookie
    const cookie = cookies?.match(/(?:^|;\s*)op_language=([^;]*)/)?.[1]
      ?? cookies?.match(/(?:^|;\s*)po_language=([^;]*)/)?.[1]
    const locale = cookie === 'zh-CN' ? 'zh-CN' : 'en'
    reply.header('Content-Language', locale)
    withLanguage(locale, done)
  })
}

export function t(key, ...values) {
  return translate(language() === 'zh-CN' ? chinese : null, key, values)
}

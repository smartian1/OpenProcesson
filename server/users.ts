import { t } from './locale.js'
import { check, get, one, quotaDay, rows } from './store.js'

const accounts = `WITH accounts AS (
  SELECT id, username, email, registered,
    CASE WHEN disabled THEN 'disabled' ELSE 'enabled' END AS status
  FROM users
)`

export function accountSummary() {
  return one(`${accounts}
    SELECT count(*) AS total,
      count(*) FILTER (WHERE status='enabled') AS enabled,
      count(*) FILTER (WHERE status='disabled') AS disabled
    FROM accounts`)
}

export function listUsers({ query = '', status = 'all', page = 1 }) {
  check(typeof query === 'string' && query.length <= 254, t('Enter a username or Google email.'))
  check(['all', 'enabled', 'disabled'].includes(status), t('Invalid account status'))
  check(Number.isSafeInteger(page) && page > 0, t('Invalid page number'))
  const pageSize = 20
  const search = query.trim()
  const filter = `FROM accounts WHERE (?='all' OR status=?)
    AND (instr(lower(username), lower(?)) > 0 OR lower(email)=lower(?))`
  const now = Date.now()
  const args = [status, status, search, search]
  const { total } = one(`${accounts} SELECT count(*) AS total ${filter}`, ...args)
  const current = Math.min(page, Math.max(1, Math.ceil(total / pageSize)))
  const day = 86400000
  // Limit the accounts before joining daily counters. Never load file contents,
  // filenames or individual model events into the admin response.
  const records = rows(`${accounts}, page AS (
      SELECT id, username, registered, status,
        substr(email, 1, 1) || '***' || substr(email, instr(email, '@')) AS email,
        (SELECT count(*) FROM entries WHERE owner=accounts.id AND kind='doc' AND deleted IS NULL) AS canvases
      ${filter} ORDER BY registered DESC, username LIMIT ? OFFSET ?
    ), periods(period, start) AS (VALUES ('today',?), ('week',?), ('month',?), ('all',''))
    SELECT page.*, period, max(last_active) AS lastActive,
      count(last_active) FILTER (WHERE day<>'') AS days,
      coalesce(sum(created),0) AS created, coalesce(sum(calls),0) AS calls,
      coalesce(sum(reported),0) AS reported, coalesce(sum(tokens),0) AS tokens
    FROM page CROSS JOIN periods
    LEFT JOIN user_activity ON user=page.id AND day>=start
    GROUP BY page.id,period ORDER BY registered DESC,username`,
    ...args, pageSize, (current - 1) * pageSize, quotaDay(now), quotaDay(now - 6 * day), quotaDay(now - 29 * day))
  const users = new Map()
  for (const { period, lastActive, days, created, calls, reported, tokens, ...account } of records) {
    if (!users.has(account.id)) users.set(account.id, { ...account, usage: {} })
    const user = users.get(account.id)
    if (period === 'all') user.lastActive = lastActive
    user.usage[period] = { days, created, calls, reported, tokens: calls && !reported ? null : tokens }
  }
  return { items: [...users.values()], page: current, pageSize, total, usageStarted: get('usageStarted') }
}

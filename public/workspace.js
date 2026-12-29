import { t } from '/locale.js'
const sessionChanges = 'BroadcastChannel' in window ? new BroadcastChannel('openprocesson-session') : null
if (sessionChanges) {
  sessionChanges.onmessage = () => location.reload()
  window.addEventListener('admin-logout', () => sessionChanges.postMessage('logout'))
}

// The deployed workbench builds its header after the app shell loads.
if (document.getElementById('root') && !location.pathname.startsWith('/admin')) {
  const root = document.getElementById('root')
  const logout = document.createElement('button')
  logout.type = 'button'
  logout.className = 'sign-out'
  logout.textContent = t('Sign out')
  logout.addEventListener('click', async () => {
    logout.disabled = true
    try {
      const response = await fetch('/api/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (response.ok) {
        sessionChanges?.postMessage('logout')
        location.replace('/login')
        return
      }
    } catch {
      // Keep the current page available for a retry.
    }
    logout.disabled = false
    logout.textContent = t('Sign-out failed. Retry')
  })
  function mount() {
    const header = root.querySelector('.shell main header')
    if (!header) return
    observer.disconnect()
    header.append(logout)
  }
  const observer = new MutationObserver(mount)
  observer.observe(root, { childList: true, subtree: true })
  mount()
}

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})

import { language, t } from '/locale.js'
const button = document.getElementById('google')
const error = document.getElementById('error')

function destination() {
  const next = new URLSearchParams(location.search).get('next')
  if (!next?.startsWith('/') || !URL.canParse(next, location.origin)) return '/'
  const target = new URL(next, location.origin)
  if (target.origin === location.origin &&
      /^\/(diagrams(\/[^/]+)?|templates|editor\/[\w-]+|oauth\/authorize)$/.test(target.pathname)) {
    return target.href
  }
  return '/'
}

async function signIn({ credential }) {
  error.textContent = ''
  try {
    const response = await fetch('/api/google', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ credential }),
    })
    if (!response.ok) {
      const data = await response.json().catch(() => null)
      error.textContent = data?.message || t('Sign-in failed. Try again later.')
      return
    }
    if ('BroadcastChannel' in window) new BroadcastChannel('openprocesson-session').postMessage('login')
    location.replace(destination())
  } catch {
    error.textContent = t('Connection failed. Check your network and try again.')
  }
}

if (button) {
  const script = document.createElement('script')
  script.src = 'https://accounts.google.com/gsi/client'
  script.onerror = () => {
    button.textContent = ''
    error.textContent = t('Could not load Google sign-in. Check your network and refresh.')
  }
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: button.dataset.client, nonce: button.dataset.nonce, callback: signIn,
    })
    button.textContent = ''
    google.accounts.id.renderButton(button, {
      locale: language, type: 'standard', size: 'large', text: 'continue_with', width: Math.min(390, button.clientWidth),
    })
  }
  document.head.append(script)
}

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})

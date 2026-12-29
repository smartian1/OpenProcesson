import { t } from '/locale.js'
const form = document.querySelector('form')
const error = document.getElementById('error')
const submit = form.querySelector('.submit')
const confirmPassword = form.elements.namedItem('confirm')

for (const toggle of document.querySelectorAll('.reveal')) {
  const field = document.getElementById(toggle.getAttribute('aria-controls'))
  toggle.addEventListener('click', () => {
    const reveal = field.type === 'password'
    field.type = reveal ? 'text' : 'password'
    toggle.setAttribute('aria-label', (reveal ? t('Hide ') : t('Show ')) + field.labels[0].textContent)
    field.focus({ preventScroll: true })
  })
}

const captcha = form.elements.captcha
const refresh = document.getElementById('refresh')
let captchaId = ''

async function request(path, body) {
  const response = await fetch(path, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  } : {})
  const result = await response.json().catch(() => null)
  if (response.status === 429) throw new Error(result?.message || t('Too many attempts. Try again later.'))
  if (!response.ok || !result) throw new Error(result?.message || t('Service unavailable. Try again later.'))
  return result
}

function showError(reason) {
  error.className = ''
  error.textContent = reason instanceof TypeError ? t('Connection failed. Check your network and try again.') : reason.message
}

async function loadImage() {
  if (refresh.disabled) return
  refresh.disabled = true
  captchaId = ''
  captcha.value = ''
  const image = refresh.querySelector('img')
  try {
    const result = await request('/api/captcha?scene=admin')
    captchaId = result.id
    image.src = result.image
  } catch (reason) {
    image.removeAttribute('src')
    showError(reason)
  } finally {
    refresh.disabled = false
  }
}

refresh.addEventListener('click', () => {
  loadImage()
  captcha.focus()
})
loadImage()

form.addEventListener('input', () => { error.textContent = '' })
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled || !captchaId) return
  const { password, setupCode } = form.elements
  if (confirmPassword && password.value !== confirmPassword.value) {
    showError(new Error(t('The passwords do not match.')))
    confirmPassword.focus()
    return
  }
  submit.disabled = true
  error.textContent = ''
  try {
    await request(form.action, {
      password: password.value, captchaId, captcha: captcha.value,
      initialize: Boolean(confirmPassword), setupCode: setupCode?.value.trim(),
    })
    if ('BroadcastChannel' in window) new BroadcastChannel('openprocesson-session').postMessage('login')
    location.replace('/admin')
  } catch (reason) {
    showError(reason)
    await loadImage()
    captcha.focus()
    submit.disabled = false
  }
})

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})

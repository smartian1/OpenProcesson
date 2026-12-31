import { language, t } from './locale.js'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  ArrowRight, Check, Eye, EyeOff, KeyRound, Layers, LockKeyhole, MousePointer2,
  PenLine, PieChart, ShieldCheck, Workflow, ScanLine,
} from 'lucide-react'

function Brand() {
  return (
    <div className="brand">
      <span><Workflow size={25} strokeWidth={2.35} aria-hidden /></span>
      OpenProcesson
    </div>
  )
}

function Diagram() {
  return (
    <div className="art" aria-hidden>
      <div className="plane">
        <div className="wire input" />
        <div className="wire split" />
        <div className="wire branch" />
        <div className="wire output" />
        <div className="tile start"><PenLine /></div>
        <div className="tile hub"><Workflow /></div>
        <div className="tile analysis"><PieChart /></div>
        <div className="tile stack"><Layers /></div>
        <div className="tile done"><Check strokeWidth={3} /></div>
      </div>
      <MousePointer2 className="cursor" strokeWidth={1.5} />
    </div>
  )
}

function PasswordField({ label, repeat, setup }: {
  label: string; repeat?: boolean; setup: boolean
}) {
  const name = repeat ? 'confirm' : 'password'
  const placeholder = repeat ? t('Enter the password again') : setup ? t('Enter 10 to 128 characters')
    : t('Enter your ') + label
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <div className="control">
        <LockKeyhole aria-hidden />
        <input id={name} name={name} type="password" required placeholder={placeholder}
          minLength={setup ? 10 : 1} maxLength={128}
          autoComplete={setup ? 'new-password' : 'current-password'} />
        <button className="reveal" type="button" aria-label={t('Show ') + label} aria-controls={name}>
          <Eye aria-hidden /><EyeOff aria-hidden />
        </button>
      </div>
    </div>
  )
}

function ImageChallenge() {
  return (
    <div className="field" id="challenge">
      <label htmlFor="captcha">{t('Image code')}</label>
      <div className="pair">
        <div className="control">
          <ScanLine aria-hidden />
          <input id="captcha" name="captcha" maxLength={4} required autoComplete="off"
            spellCheck={false} placeholder={t('Enter the code')} />
        </div>
        <button type="button" id="refresh" aria-label={t('Get another image code')} title={t('Click for another code')}>
          <img alt={t('Click to refresh')} width="124" height="44" />
        </button>
      </div>
    </div>
  )
}

type LoginProps = { admin?: boolean; setup?: boolean; requireCode?: boolean; clientId?: string; nonce?: string }

function AdminForm({ setup, requireCode }: LoginProps) {
  return (
    <form action="/api/session" method="post">
      {setup && <p>{requireCode
        ? t('For initial setup, get a code from the RackNerd console. It expires in 15 minutes.')
        : t('Set a separate password for your first admin sign-in.')}</p>}
      {requireCode && (
        <div className="field">
          <label htmlFor="setupCode">{t('One-time code')}</label>
          <div className="control">
            <KeyRound aria-hidden />
            <input id="setupCode" name="setupCode" required autoComplete="one-time-code"
              placeholder={t('Paste the code from the server')} autoCapitalize="none" spellCheck={false} />
          </div>
        </div>
      )}
      <PasswordField label={t('Admin password')} setup={setup} />
      {setup && <PasswordField label={t('Confirm password')} repeat setup />}
      <ImageChallenge />
      <div id="error" role="alert" />
      <button type="submit" className="submit">
        {setup ? t('Set password and continue') : t('Sign in as admin')}
        <ArrowRight aria-hidden size={19} />
      </button>
    </form>
  )
}

function Page({ title, admin, script, scriptNonce, children }: {
  title: string; admin?: boolean; script?: string; scriptNonce?: string; children: React.ReactNode
}) {
  return (
    <html lang={language()}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title + ' · OpenProcesson'}</title>
        <link rel="icon" href="data:," />
        <link rel="stylesheet" href="/auth/sign-in.css" />
        <script type="module" nonce={scriptNonce} src="/auth/language.js" />
        {script && <script type="module" src={script} />}
      </head>
      <body className={admin ? 'admin' : 'personal'}>
        <button type="button" id="language" aria-label={t('Language')}>
          {language() === 'en' ? '中文' : 'English'}
        </button>
        {!admin && <aside><Brand /><Diagram /></aside>}
        <main>
          {admin && <Brand />}
          <section>
            {admin && <div className="shield"><ShieldCheck size={29} aria-hidden /></div>}
            <h1>{title}</h1>
            {children}
          </section>
        </main>
      </body>
    </html>
  )
}

export function loginPage({ admin, setup, requireCode, clientId, nonce }: LoginProps) {
  const title = setup ? t('Set admin password') : admin ? t('Admin sign-in') : t('Sign in to your workspace')
  return '<!doctype html>' + renderToStaticMarkup(
    <Page title={title} admin={admin} script={admin ? '/auth/sign-in.js' : '/auth/google.js'}>
      {admin ? <AdminForm setup={setup} requireCode={requireCode} /> : <>
        {clientId ? <>
          <p>{t('Your first Google sign-in creates a personal workspace.')}</p>
          <div id="google" data-client={clientId} data-nonce={nonce}>{t('Loading Google sign-in…')}</div>
          <div id="error" role="alert" />
        </> : <p role="alert">{t('Google sign-in needs to be configured. Contact your administrator.')}</p>}
        <div className="quick-links">
          <a className="demo-link" href="/demo">
            {t('Try interactive demo without signing in')}
            <ArrowRight aria-hidden size={16} />
          </a>
          <a className="repo-link" href="https://github.com/smartian1/OpenProcesson" target="_blank" rel="noopener noreferrer">
            {t('View on GitHub')}
          </a>
        </div>
      </>}
    </Page>
  )
}

function DeviceField({ label, name, value, limit }: {
  label: string; name: string; value: string | null; limit: number
}) {
  if (value) return <span className="device-value">{label}<bdi>{value}</bdi><small>{t('Provided by client')}</small></span>
  return (
    <label className="device-field">
      {label}
      <input form="decision" name={name} maxLength={limit} placeholder={t('Optional')} autoComplete="off"
        autoCapitalize="none" spellCheck={false} dir="auto" />
    </label>
  )
}

export function consentPage({ name, email, destination, ticket, scriptNonce, hostname, username }: {
  name: string; email: string; destination: string; ticket: string; scriptNonce: string; hostname: string | null; username: string | null
}) {
  return '<!doctype html>' + renderToStaticMarkup(
    <Page title={t('Authorize agent')} scriptNonce={scriptNonce}>
      <p>{t('Signed in as')} <strong>{email}</strong></p>
      <div className="client">
        <strong dir="auto">{name}</strong>
        <span>{t('Callback URL')} <bdi>{destination}</bdi></span>
        <DeviceField label={t('Host')} name="hostname" value={hostname} limit={253} />
        <DeviceField label={t('OS user')} name="username" value={username} limit={128} />
      </div>
      <p>{t('The client supplies its name. Check the callback URL. The hostname and OS username help identify this connection.')}</p>
      <strong>{t('Requested permissions')}</strong>
      <ul>
        <li>{t('View your folders and diagram previews')}</li>
        <li>{t('Create diagrams in your workspace')}</li>
        <li>{t('Generate diagrams using your AI quota')}</li>
      </ul>
      <p>{t('Access expires in 30 days. Revoke it at any time under “Connect agent”.')}</p>
      <form id="decision" className="decision" action="/oauth/authorize" method="post">
        <input type="hidden" name="ticket" value={ticket} />
        <button type="submit" name="decision" value="deny">{t('Deny')}</button>
        <button type="submit" className="submit" name="decision" value="allow">{t('Allow access')}</button>
      </form>
    </Page>
  )
}

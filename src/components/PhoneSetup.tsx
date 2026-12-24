import { useEffect, useState } from 'react'
import { api } from '../api'
import { allowAnswers, forgetPhone, testPhone } from '../phone'
import { notify, useStore } from '../store'
import { Icon } from './Icon'

/** Connects a phone through a Telegram bot of the user's own. Unlike the rest of Settings, this takes effect at once. */
export function PhoneSetup() {
  const link = useStore((s) => s.phoneLink)
  const phone = useStore((s) => s.phone)
  const [token, setToken] = useState('')
  const [pairing, setPairing] = useState<{ bot: string; code: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const linked = !!link?.bot

  useEffect(() => {
    // Whoever leaves in the middle starts again with a new code.
    let current = true
    api.onPhoneFailed((why) => {
      if (!current) return
      setError(why)
      if (/^(That code|Nobody)/.test(why)) setPairing(null)
    })
    return () => {
      current = false
      api.cancelPairing()
    }
  }, [])
  useEffect(() => {
    if (linked) {
      setPairing(null)
      setToken('')
      setError('')
    }
  }, [linked])

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(String(e))
    }
    setBusy(false)
  }
  const begin = () => run(async () => setPairing(await api.pairPhone(token)))

  return (
    <div className="phone-setup">
      <h3>Your phone</h3>
      {error && <p className="error" role="alert">{error}</p>}
      {linked ? (
        <>
          <p>Connected to {link!.name} through the Telegram bot @{link!.bot}.</p>
          <label className="check inline">
            <input type="checkbox" checked={phone.away} onChange={(e) => useStore.setState({ phone: { ...phone, away: e.target.checked } })} />
            <span>Only when I'm away from this PC<small>Waits until nobody has used the keyboard or mouse for 2 minutes.</small></span>
          </label>
          <label className="check inline">
            <input type="checkbox" checked={phone.answers} onChange={(e) => allowAnswers(e.target.checked)} />
            <span>Let me answer from the phone<small>Allow or deny what Claude asks, decide what a lead asks, and write to agents. Messages then show what agents ask, such as the command they want to run. They go through Telegram, which can read them, and anyone who can open your Telegram can answer too.</small></span>
          </label>
          <div className="row">
            <button type="button" disabled={busy} onClick={() => run(async () => { await testPhone(); notify('Sent. Look at your phone.') })}>Send a test message</button>
            <button type="button" disabled={busy} onClick={() => run(forgetPhone)}>Disconnect</button>
          </div>
        </>
      ) : pairing ? (
        <>
          <ol>
            <li>On your phone, open <strong>@{pairing.bot}</strong> in Telegram and press Start.</li>
            <li>Send it this code: <output className="code" aria-label="Code">{pairing.code.slice(0, 4)} {pairing.code.slice(4)}</output></li>
          </ol>
          <p><span className="spinner" /> Waiting for the code. It is good for 10 minutes.</p>
          <div className="row">
            <button type="button" onClick={() => api.openExternal(`https://t.me/${pairing.bot}`)}><Icon name="outside" />Open it here instead</button>
            <button type="button" onClick={() => { api.cancelPairing(); setPairing(null); setError('') }}>Cancel</button>
          </div>
        </>
      ) : (
        <>
          <p>Hear from your agents in Telegram, through a bot that only you use:</p>
          <ol>
            <li>In Telegram, open <button type="button" className="link" onClick={() => api.openExternal('https://t.me/BotFather')}>@BotFather</button> and send it <code>/newbot</code>. Choose any name.</li>
            <li>It answers with a token. Paste that here. It is stored encrypted on this PC.</li>
          </ol>
          <span className="with-button">
            <input type="password" autoComplete="off" aria-label="Bot token" value={token} placeholder="Token from BotFather" onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (token.trim() && !busy) void begin() } }} />
            <button type="button" disabled={busy || !token.trim()} onClick={() => void begin()}>Connect</button>
          </span>
          <p><small>Each PC needs a bot of its own.</small></p>
        </>
      )}
    </div>
  )
}

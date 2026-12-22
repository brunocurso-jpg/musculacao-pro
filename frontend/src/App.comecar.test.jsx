// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import App from './App.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('App at #/comecar', () => {
  it('renders AnamnesisCapture without blanking', async () => {
    window.location.hash = '#/comecar'
    globalThis.fetch = vi.fn(async url => {
      const u = String(url)
      if (u.includes('/api/config')) {
        return new Response(JSON.stringify({ invite_only: false, allow_guest: false, signed_in: false, password_login: true, anamnesis_capture: true, default_lang: 'pt-BR' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (u.includes('/api/billing/catalog')) {
        return new Response(JSON.stringify({ products: [], mercadopagoConfigured: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } })
    })

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(<App />)
      await new Promise(r => setTimeout(r, 400))
    })
    expect(host.textContent).toContain('Anamnese & Treino Personalizado')
    act(() => root.unmount())
    host.remove()
  })
})

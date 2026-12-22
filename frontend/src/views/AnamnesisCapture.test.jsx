// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import AnamnesisCapture from './AnamnesisCapture.jsx'
import { hasAppProAccess, hasSheetAccess, tierLabelPt } from '../lib/billing-api.js'
import { useStore } from '../store/useStore.js'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mounted = []
function mount(el) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(el))
  return host
}

afterEach(() => {
  while (mounted.length) {
    const m = mounted.pop()
    act(() => m.root.unmount())
    m.host.remove()
  }
})

describe('billing-api entitlement helpers', () => {
  it('enforces sheet_preview vs app_pro vs admin access', () => {
    expect(hasAppProAccess({}, null)).toBe(true)
    expect(hasAppProAccess({ entitlement: { tier: 'lead', appUnlocked: false, sheetUnlocked: false } }, null)).toBe(false)
    expect(hasAppProAccess({ entitlement: { tier: 'sheet_preview', appUnlocked: false, sheetUnlocked: true } }, null)).toBe(false)
    expect(hasSheetAccess({ entitlement: { tier: 'sheet_preview', appUnlocked: false, sheetUnlocked: true } }, null)).toBe(true)
    expect(hasAppProAccess({ entitlement: { tier: 'app_pro', appUnlocked: true, sheetUnlocked: true } }, null)).toBe(true)
    expect(hasAppProAccess({ entitlement: { tier: 'lead', appUnlocked: false } }, { admin: true })).toBe(true)
    expect(tierLabelPt('sheet_preview')).toContain('Planilha Liberada')
  })
})

describe('AnamnesisCapture view', () => {
  beforeEach(() => {
    useStore.setState({ user: null, config: { password_login: true, allow_guest: false } })
  })

  it('renders lead capture fields and anamnesis questionnaire', () => {
    const host = mount(
      <MemoryRouter>
        <AnamnesisCapture />
      </MemoryRouter>
    )
    expect(host.textContent).toContain('Anamnese & Treino Personalizado')
    expect(host.querySelector('input[placeholder="Seu nome completo"]')).toBeTruthy()
    expect(host.querySelector('input[placeholder="Seu melhor e-mail"]')).toBeTruthy()
    expect(host.textContent).toContain('Gerar Meu Treino Personalizado')
  })
})

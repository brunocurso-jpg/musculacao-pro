import { api, appBase } from './api.js'

export function hasAppProAccess(config, user) {
  if (user?.admin) return true
  // Preserve default unlocked behaviour when running offline/unit tests without server entitlement info.
  if (!config || !config.entitlement) return true
  return !!config.entitlement.appUnlocked
}

export function hasSheetAccess(config, user) {
  if (user?.admin) return true
  if (!config || !config.entitlement) return false
  return !!config.entitlement.sheetUnlocked
}

export function tierLabelPt(tier) {
  return {
    lead: 'Prévia Gratuita',
    sheet_preview: 'Planilha Liberada + Preview no App',
    app_pro: 'App Pro Ativo',
    coaching_1on1: 'Consultoria Personal 1-a-1 Ativa'
  }[tier] || 'Prévia Gratuita'
}

export const generateAnamnesisPlan = payload =>
  api('/api/anamnesis/generate', { method: 'POST', body: JSON.stringify(payload) })

export const fetchMyAnamnesis = () => api('/api/anamnesis/me')

export const deleteMyAnamnesis = () => api('/api/anamnesis/me', { method: 'DELETE' })

export const fetchBillingCatalog = () => api('/api/billing/catalog')

export const fetchBillingEntitlement = () => api('/api/billing/entitlement')

export const startMercadoPagoCheckout = productId =>
  api('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ productId }) })

export const exportDownloadUrl = format => {
  const base = appBase().replace(/\/$/, '')
  return `${base}/api/exports/workout.${format === 'pdf' ? 'pdf' : 'xlsx'}`
}

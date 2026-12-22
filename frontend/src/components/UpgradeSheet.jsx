import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { nav } from '../lib/nav.js'
import { fetchBillingCatalog, startMercadoPagoCheckout, exportDownloadUrl, hasSheetAccess, tierLabelPt } from '../lib/billing-api.js'
import { Button } from './ui.jsx'

function UpgradeModalContent({ close, reason }) {
  const config = useStore(s => s.config)
  const user = useStore(s => s.user)
  const toast = useUI(s => s.toast)
  const [products, setProducts] = useState([])
  const [mpReady, setMpReady] = useState(true)
  const [busyId, setBusyId] = useState('')
  const sheetUnlocked = hasSheetAccess(config, user)
  const tier = config?.entitlement?.tier || 'lead'

  useEffect(() => {
    fetchBillingCatalog()
      .then(r => { setProducts(r.products || []); setMpReady(r.mercadopagoConfigured !== false) })
      .catch(() => {})
  }, [])

  const buy = async productId => {
    setBusyId(productId)
    try {
      const r = await startMercadoPagoCheckout(productId)
      const url = r.checkoutUrl || r.sandboxUrl
      if (url) {
        window.location.href = url
      } else {
        toast('Checkout criado, mas nenhuma URL retornou do Mercado Pago.')
      }
    } catch (e) {
      toast(e?.message || 'Não foi possível iniciar o pagamento no Mercado Pago.')
    } finally {
      setBusyId('')
    }
  }

  return <>
    <h3>Desbloquear Acesso Completo</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {reason || 'No modo Preview da Planilha você visualiza sua ficha. Faça o upgrade para liberar vídeos dos exercícios, cronômetro de descanso, registro de cargas e evolução.'}
    </div>
    <div className="card small" style={{ marginBottom: 12 }}>
      <strong>Seu plano atual:</strong> {tierLabelPt(tier)}
    </div>

    {sheetUnlocked && (
      <div className="row" style={{ gap: 8, marginBottom: 12 }}>
        <a className="btn sm tinted" href={exportDownloadUrl('xlsx')} target="_blank" rel="noopener">Baixar Excel (.xlsx)</a>
        <a className="btn sm tinted" href={exportDownloadUrl('pdf')} target="_blank" rel="noopener">Baixar PDF</a>
      </div>
    )}

    {!mpReady && (
      <div className="card small muted" style={{ marginBottom: 12 }}>
        Pagamentos online via Mercado Pago aguardando configuração da chave (`MP_ACCESS_TOKEN`) no servidor. Fale com seu personal para ativação via Pix.
      </div>
    )}

    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {products.map(p => (
        <div key={p.id} className="card" style={{ textAlign: 'start' }}>
          <div className="row between" style={{ marginBottom: 4 }}>
            <strong>{p.title}</strong>
            <span className="tag acc">R$ {Number(p.priceBrl).toFixed(2).replace('.', ',')}</span>
          </div>
          <div className="dim small" style={{ marginBottom: 10 }}>{p.description}</div>
          <Button
            variant={p.id === 'app_pro_monthly' ? 'primary' : 'tinted'}
            size="sm"
            disabled={busyId === p.id}
            onClick={() => buy(p.id)}
          >
            {busyId === p.id ? 'Abrindo Mercado Pago…' : 'Pagar com Mercado Pago (Pix / Cartão)'}
          </Button>
        </div>
      ))}
    </div>

    <div style={{ height: 10 }} />
    <Button variant="ghost" onClick={() => { close(); nav('/comecar') }}>Ir para Anamnese & Planilhas</Button>
  </>
}

export function openUpgradeSheet(reason) {
  useUI.getState().openSheet(close => <UpgradeModalContent close={close} reason={reason} />)
}

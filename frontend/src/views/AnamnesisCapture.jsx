import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import {
  generateAnamnesisPlan,
  fetchMyAnamnesis,
  deleteMyAnamnesis,
  fetchBillingCatalog,
  fetchBillingEntitlement,
  startMercadoPagoCheckout,
  exportDownloadUrl,
  tierLabelPt
} from '../lib/billing-api.js'
import { Button } from '../components/ui.jsx'
import BrandLogo from '../components/BrandLogo.jsx'

const GOAL_OPTS = [
  { id: 'hypertrophy', label: 'Hipertrofia', desc: 'Ganho de massa muscular e estética' },
  { id: 'fatloss', label: 'Emagrecimento', desc: 'Queima calórica mantendo massa magra' },
  { id: 'strength', label: 'Força Pura', desc: 'Cargas progressivas nos básicos' },
  { id: 'conditioning', label: 'Condicionamento', desc: 'Energia, resistência e saúde' }
]

const EXP_OPTS = [
  { id: 'beginner', label: 'Iniciante', desc: 'Menos de 6 meses ou recomeçando' },
  { id: 'intermediate', label: 'Intermediário', desc: 'Treina com regularidade há 6m–2 anos' },
  { id: 'advanced', label: 'Avançado', desc: 'Mais de 2 anos de treino consistente' }
]

const ENV_OPTS = [
  { id: 'full_gym', label: 'Academia Completa' },
  { id: 'condo_studio', label: 'Condomínio / Estúdio' },
  { id: 'home_dumbbells', label: 'Em Casa (Halteres)' },
  { id: 'home_bodyweight', label: 'Em Casa (Peso Corporal)' }
]

const FOCUS_OPTS = [
  { id: 'balanced', label: 'Equilibrado (Corpo Todo)' },
  { id: 'lower_glutes', label: 'Ênfase Inferiores & Glúteos' },
  { id: 'upper', label: 'Ênfase Superiores' }
]

const RESTRICTION_OPTS = [
  { id: 'knee', label: 'Joelho' },
  { id: 'lower_back', label: 'Lombar / Coluna' },
  { id: 'shoulder', label: 'Ombro' },
  { id: 'wrist', label: 'Punho / Cotovelo' }
]

export default function AnamnesisCapture() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const user = useStore(s => s.user)
  const config = useStore(s => s.config)
  const setUser = useStore(s => s.setUser)
  const pullState = useStore(s => s.pullState)
  const loadConfig = useStore(s => s.loadConfig)
  const toast = useUI(s => s.toast)

  const [account, setAccount] = useState({ name: '', email: '', whatsapp: '', password: '' })
  const [form, setForm] = useState({
    goal: 'hypertrophy',
    experience: 'beginner',
    daysPerWeek: 3,
    sessionMin: 60,
    environment: 'full_gym',
    focus: 'balanced',
    restrictions: [],
    sex: 'male',
    age: '',
    weightKg: '',
    heightCm: '',
    notes: ''
  })

  const [busy, setBusy] = useState(false)
  const [checkoutBusy, setCheckoutBusy] = useState('')
  const [result, setResult] = useState(null)
  const [catalog, setCatalog] = useState([])
  const [mpReady, setMpReady] = useState(true)
  const [entitlement, setEntitlement] = useState(() => config?.entitlement || { tier: 'lead', sheetUnlocked: false, appUnlocked: false })

  useEffect(() => {
    fetchBillingCatalog()
      .then(r => { setCatalog(r.products || []); setMpReady(r.mercadopagoConfigured !== false) })
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!user) return
    fetchMyAnamnesis()
      .then(r => {
        if (r?.anamnesis) {
          setForm(f => ({ ...f, ...(r.anamnesis.profile || {}) }))
          setResult(r.anamnesis.planSummary || null)
        }
      })
      .catch(() => {})
    fetchBillingEntitlement()
      .then(r => { if (r?.entitlement) setEntitlement(r.entitlement) })
      .catch(() => {})
  }, [user])

  useEffect(() => {
    const payStatus = params.get('pagamento')
    if (payStatus === 'sucesso') {
      loadConfig()
      fetchBillingEntitlement().then(r => { if (r?.entitlement) setEntitlement(r.entitlement) }).catch(() => {})
      toast('Pagamento confirmado! Seu acesso foi atualizado.')
    } else if (payStatus === 'pendente') {
      toast('Pagamento pendente. Assim que o Pix/cartão compensar, seu acesso será liberado.')
    }
  }, [params, loadConfig, toast])

  const toggleRestriction = key => {
    setForm(f => ({
      ...f,
      restrictions: f.restrictions.includes(key)
        ? f.restrictions.filter(x => x !== key)
        : [...f.restrictions, key]
    }))
  }

  const submit = async e => {
    e.preventDefault()
    if (!user) {
      if (!account.name.trim()) { toast('Informe seu nome para gerar seu treino'); return }
      if (!account.email.trim()) { toast('Informe seu e-mail para receber a planilha'); return }
      if ((account.password || '').length < 8) { toast('Escolha uma senha de pelo menos 8 caracteres'); return }
    }
    setBusy(true)
    try {
      const payload = {
        profile: {
          ...form,
          age: form.age ? Number(form.age) : null,
          weightKg: form.weightKg ? Number(form.weightKg) : null,
          heightCm: form.heightCm ? Number(form.heightCm) : null
        },
        ...(!user ? { account } : {})
      }
      const res = await generateAnamnesisPlan(payload)
      if (!user && res.user) setUser(res.user)
      await pullState()
      if (Array.isArray(res.routines) && res.routines.length) {
        const curRoutines = useStore.getState().S.routines || []
        const syncedAll = res.routines.every(r => curRoutines.some(x => x.id === r.id))
        if (!syncedAll) {
          useStore.getState().update(s => {
            const kept = (s.routines || []).filter(r => !String(r?.id || '').startsWith('ana_'))
            s.routines = [...kept, ...res.routines]
            s.week = { ...(s.week || {}), ...(res.week || {}) }
          })
        }
      }
      await loadConfig()
      setResult(res.summary)
      if (res.entitlement) setEntitlement(res.entitlement)
      toast('Treino gerado com sucesso a partir da sua anamnese!')
    } catch (err) {
      toast(err?.message || 'Erro ao gerar treino.')
    } finally {
      setBusy(false)
    }
  }

  const buy = async productId => {
    setCheckoutBusy(productId)
    try {
      const r = await startMercadoPagoCheckout(productId)
      const url = r.checkoutUrl || r.sandboxUrl
      if (url) window.location.href = url
      else toast('Link de pagamento indisponível.')
    } catch (err) {
      toast(err?.message || 'Erro ao abrir checkout do Mercado Pago.')
    } finally {
      setCheckoutBusy('')
    }
  }

  const sheetUnlocked = !!entitlement?.sheetUnlocked || !!user?.admin
  const appUnlocked = !!entitlement?.appUnlocked || !!user?.admin

  return (
    <div className="narrow" style={{ paddingBottom: 96 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '14px 0 18px' }}>
        <BrandLogo size={26} />
        {user
          ? <Button size="sm" variant="tinted" onClick={() => nav('/plan')}>Ir para Meu Treino</Button>
          : <Button size="sm" variant="ghost" onClick={() => nav('/home')}>Já tenho conta</Button>}
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h2 style={{ margin: '0 0 6px' }}>Anamnese & Treino Personalizado</h2>
        <div className="muted small">
          Responda sua avaliação física abaixo. O sistema monta seu treino automaticamente com segurança para o seu objetivo e restrições — pronto para baixar em <strong>Planilha (.xlsx / .pdf)</strong> ou treinar no <strong>App</strong>.
        </div>
      </div>

      {result && (
        <div className="card" style={{ marginBottom: 20, border: '1px solid var(--acc)' }}>
          <div className="row between" style={{ marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Seu Treino Foi Gerado!</h3>
            <span className="tag acc">{tierLabelPt(entitlement?.tier)}</span>
          </div>
          <div className="muted small" style={{ marginBottom: 12 }}>
            {result.daysPerWeek}x na semana · {result.sessionMin} min/sessão · {result.routines.length} treinos na sua grade
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
            {result.routines.map((r, i) => (
              <div key={r.id || i} className="card small" style={{ background: 'var(--bg2, rgba(255,255,255,0.03))' }}>
                <strong>{r.name}</strong>
                <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>
                  {r.exercises.map((ex, idx) => (
                    <li key={idx}>
                      {ex.name} — {ex.sets}x {ex.sec ? `${ex.sec}s` : `${ex.reps} reps`} (desc. {ex.rest}s)
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <Button variant="tinted" onClick={() => nav('/plan')}>
              {appUnlocked ? 'Treinar no App Pro' : 'Ver Treino no App (Preview)'}
            </Button>
            {sheetUnlocked && (
              <>
                <a className="btn primary" href={exportDownloadUrl('xlsx')} target="_blank" rel="noopener">Baixar Planilha Excel (.xlsx)</a>
                <a className="btn tinted" href={exportDownloadUrl('pdf')} target="_blank" rel="noopener">Baixar PDF (.pdf)</a>
              </>
            )}
            <Button variant="ghost" style={{ color: 'var(--red, #ef4444)' }} onClick={async () => {
              try {
                await deleteMyAnamnesis()
                useStore.getState().update(s => {
                  const removed = new Set((s.routines || []).filter(r => String(r?.id || '').startsWith('ana_')).map(r => r.id))
                  s.routines = (s.routines || []).filter(r => !removed.has(r?.id))
                  if (s.week) {
                    for (const d of Object.keys(s.week)) {
                      if (Array.isArray(s.week[d])) {
                        s.week[d] = s.week[d].filter(id => !removed.has(id))
                        if (!s.week[d].length) delete s.week[d]
                      }
                    }
                  }
                })
                setResult(null)
                toast('Anamnese e treino excluídos.')
              } catch (e) {
                toast(e?.message || 'Erro ao excluir anamnese.')
              }
            }}>Excluir Anamnese e Treino</Button>
          </div>

          {!appUnlocked && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="small muted">
                {mpReady ? 'Escolha como quer receber e treinar com esta ficha:' : 'Mercado Pago sem token configurado — após gerar, peça ao personal a ativação manual ou configure MP_ACCESS_TOKEN.'}
              </div>
              {catalog.filter(p => !(sheetUnlocked && p.id === 'sheet_custom')).map(p => (
                <div key={p.id} className="row between card small">
                  <div>
                    <div><strong>{p.title}</strong></div>
                    <div className="dim">R$ {Number(p.priceBrl).toFixed(2).replace('.', ',')}</div>
                  </div>
                  <Button
                    size="sm"
                    variant={p.id === 'sheet_custom' || p.id === 'app_pro_monthly' ? 'primary' : 'tinted'}
                    disabled={checkoutBusy === p.id}
                    onClick={() => buy(p.id)}
                  >
                    {checkoutBusy === p.id ? 'Abrindo…' : 'Comprar'}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {!user && (
          <div className="card">
            <h4 className="sec" style={{ marginTop: 0 }}>1. Seus Dados de Acesso</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input className="input" placeholder="Seu nome completo" maxLength={40} value={account.name}
                onChange={e => setAccount(a => ({ ...a, name: e.target.value }))} required />
              <input className="input" type="email" placeholder="Seu melhor e-mail" maxLength={120} value={account.email}
                onChange={e => setAccount(a => ({ ...a, email: e.target.value }))} required />
              <input className="input" type="tel" placeholder="WhatsApp com DDD (opcional)" maxLength={30} value={account.whatsapp}
                onChange={e => setAccount(a => ({ ...a, whatsapp: e.target.value }))} />
              <input className="input" type="password" placeholder="Crie uma senha (mínimo 8 caracteres)" minLength={8} maxLength={72} value={account.password}
                onChange={e => setAccount(a => ({ ...a, password: e.target.value }))} required />
            </div>
          </div>
        )}

        <div className="card">
          <h4 className="sec" style={{ marginTop: 0 }}>{user ? '1.' : '2.'} Objetivo & Experiência</h4>
          <div className="small dim" style={{ marginBottom: 6 }}>Qual é o seu objetivo principal?</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {GOAL_OPTS.map(g => (
              <button type="button" key={g.id} className={'chip nocap' + (form.goal === g.id ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, goal: g.id }))}>{g.label}</button>
            ))}
          </div>

          <div className="small dim" style={{ marginBottom: 6 }}>Seu nível atual na musculação</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {EXP_OPTS.map(ex => (
              <button type="button" key={ex.id} className={'chip nocap' + (form.experience === ex.id ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, experience: ex.id }))}>{ex.label}</button>
            ))}
          </div>

          <div className="small dim" style={{ marginBottom: 6 }}>Ênfase do treino</div>
          <div className="chips">
            {FOCUS_OPTS.map(fc => (
              <button type="button" key={fc.id} className={'chip nocap' + (form.focus === fc.id ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, focus: fc.id }))}>{fc.label}</button>
            ))}
          </div>
        </div>

        <div className="card">
          <h4 className="sec" style={{ marginTop: 0 }}>{user ? '2.' : '3.'} Rotina & Equipamentos</h4>
          <div className="small dim" style={{ marginBottom: 6 }}>Quantos dias por semana você pode treinar?</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {[2, 3, 4, 5, 6].map(d => (
              <button type="button" key={d} className={'chip' + (form.daysPerWeek === d ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, daysPerWeek: d }))}>{d}x</button>
            ))}
          </div>

          <div className="small dim" style={{ marginBottom: 6 }}>Quanto tempo por treino?</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {[30, 45, 60, 90].map(m => (
              <button type="button" key={m} className={'chip' + (form.sessionMin === m ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, sessionMin: m }))}>{m} min</button>
            ))}
          </div>

          <div className="small dim" style={{ marginBottom: 6 }}>Onde você vai treinar?</div>
          <div className="chips">
            {ENV_OPTS.map(ev => (
              <button type="button" key={ev.id} className={'chip nocap' + (form.environment === ev.id ? ' on' : '')}
                onClick={() => setForm(f => ({ ...f, environment: ev.id }))}>{ev.label}</button>
            ))}
          </div>
        </div>

        <div className="card">
          <h4 className="sec" style={{ marginTop: 0 }}>{user ? '3.' : '4.'} Restrições, Lesões & Medidas</h4>
          <div className="small dim" style={{ marginBottom: 6 }}>Possui dor ou limitação articular? (O gerador adapta os exercícios)</div>
          <div className="chips" style={{ marginBottom: 12 }}>
            {RESTRICTION_OPTS.map(r => (
              <button type="button" key={r.id} className={'chip nocap' + (form.restrictions.includes(r.id) ? ' on' : '')}
                onClick={() => toggleRestriction(r.id)}>{r.label}</button>
            ))}
          </div>

          <div className="row" style={{ gap: 8, marginBottom: 10 }}>
            <input className="input" type="number" placeholder="Idade" min={12} max={99} value={form.age}
              onChange={e => setForm(f => ({ ...f, age: e.target.value }))} />
            <input className="input" type="number" placeholder="Peso (kg)" min={30} max={300} step="0.1" value={form.weightKg}
              onChange={e => setForm(f => ({ ...f, weightKg: e.target.value }))} />
            <input className="input" type="number" placeholder="Altura (cm)" min={120} max={230} value={form.heightCm}
              onChange={e => setForm(f => ({ ...f, heightCm: e.target.value }))} />
          </div>

          <textarea className="input" rows={3} placeholder="Observações para o personal (ex.: dores específicas, histórico, preferências)"
            maxLength={400} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </div>

        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Montando seu treino…' : (result ? 'Gerar Novo Treino com Estas Respostas' : 'Gerar Meu Treino Personalizado')}
        </Button>
      </form>
    </div>
  )
}

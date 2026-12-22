/* Billing, product catalog & per-user entitlements: DATA_DIR/billing.json.
 * Controls access tiers:
 *   - lead: filled anamnesis, sees workout outline in preview mode
 *   - sheet_preview: bought .xlsx/.pdf spreadsheet, can download files + preview workout in App
 *   - app_pro: unlocked guided workouts, exercise animations, rest timer, load tracking & history
 *   - coaching_1on1: full App Pro + direct trainer link via org-store.js (TRAINERS=on) */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';

export const TIER_RANK = {
  lead: 0,
  sheet_preview: 1,
  app_pro: 2,
  coaching_1on1: 3
};

export const DEFAULT_PRODUCTS = [
  {
    id: 'sheet_custom',
    title: 'Planilha de Treino Personalizada (.xlsx + .pdf)',
    description: 'Treino gerado a partir da sua anamnese em Excel editável + PDF formatado, com visualização prévia no App.',
    priceBrl: 47.00,
    kind: 'one_time',
    grantsTier: 'sheet_preview'
  },
  {
    id: 'app_pro_monthly',
    title: 'App Musculação Pro (Acesso Total)',
    description: 'Desbloqueie animações dos exercícios, timer de descanso automático, registro de cargas, PRs e histórico completo.',
    priceBrl: 29.90,
    kind: 'subscription',
    grantsTier: 'app_pro'
  },
  {
    id: 'coaching_1on1',
    title: 'Consultoria Personal 1-a-1 + App Pro',
    description: 'Acompanhamento individual do Personal Trainer no painel, ajustes semanais de treino e acesso total ao App e Planilha.',
    priceBrl: 149.90,
    kind: 'subscription',
    grantsTier: 'coaching_1on1'
  }
];

const empty = () => ({ v: 1, trainerUid: null, products: DEFAULT_PRODUCTS, orders: [], entitlements: {} });
const makeOrderId = () => 'ord_' + crypto.randomBytes(8).toString('base64url');

export function defaultEntitlement() {
  return {
    tier: 'lead',
    sheetUnlocked: false,
    appUnlocked: false,
    coachingActive: false,
    updatedAt: null
  };
}

export function createBillingStore({ file, now = Date.now } = {}) {
  let data = load();

  function load() {
    if (!file) return empty();
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          v: 1,
          trainerUid: parsed.trainerUid || null,
          products: Array.isArray(parsed.products) && parsed.products.length ? parsed.products : DEFAULT_PRODUCTS,
          orders: Array.isArray(parsed.orders) ? parsed.orders : [],
          entitlements: parsed.entitlements && typeof parsed.entitlements === 'object' ? parsed.entitlements : {}
        };
      }
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('billing.json unreadable:', e.message);
    }
    return empty();
  }

  function save() {
    if (!file) return;
    const text = JSON.stringify(data, null, 2);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); } catch { /* ignore */ }
  }

  function products() {
    return data.products;
  }

  function productById(id) {
    return data.products.find(p => p.id === id) || null;
  }

  function setTrainerUid(uid) {
    data.trainerUid = uid || null;
    save();
  }

  function trainerUid() {
    return data.trainerUid || null;
  }

  function entitlementFor(userId) {
    return data.entitlements[userId] || defaultEntitlement();
  }

  function grantTier(userId, tier) {
    const cur = entitlementFor(userId);
    const curRank = TIER_RANK[cur.tier] ?? 0;
    const nextRank = TIER_RANK[tier] ?? 0;
    const resolvedTier = nextRank >= curRank ? tier : cur.tier;
    const next = {
      tier: resolvedTier,
      sheetUnlocked: cur.sheetUnlocked || TIER_RANK[resolvedTier] >= TIER_RANK.sheet_preview,
      appUnlocked: cur.appUnlocked || TIER_RANK[resolvedTier] >= TIER_RANK.app_pro,
      coachingActive: cur.coachingActive || resolvedTier === 'coaching_1on1',
      updatedAt: now()
    };
    data.entitlements[userId] = next;
    save();
    return next;
  }

  function revokeToLead(userId) {
    data.entitlements[userId] = { ...defaultEntitlement(), updatedAt: now() };
    save();
    return data.entitlements[userId];
  }

  function createOrder({ userId, productId, provider = 'mercadopago' }) {
    const prod = productById(productId);
    if (!prod) throw new Error('unknown product');
    const order = {
      id: makeOrderId(),
      userId,
      productId: prod.id,
      grantsTier: prod.grantsTier,
      amount: prod.priceBrl,
      provider,
      status: 'pending',
      mpPaymentId: null,
      mpPreferenceId: null,
      createdAt: now(),
      updatedAt: now()
    };
    data.orders.push(order);
    save();
    return order;
  }

  function findOrder(orderId) {
    return data.orders.find(o => o.id === orderId) || null;
  }

  function setOrderPreference(orderId, mpPreferenceId) {
    const o = findOrder(orderId);
    if (!o) return null;
    o.mpPreferenceId = mpPreferenceId;
    o.updatedAt = now();
    save();
    return o;
  }

  function applyOrderStatus(orderId, status, mpPaymentId = null) {
    const o = findOrder(orderId);
    if (!o) return null;
    o.status = status;
    if (mpPaymentId) o.mpPaymentId = String(mpPaymentId);
    o.updatedAt = now();
    let entitlement = entitlementFor(o.userId);
    if (status === 'approved') {
      entitlement = grantTier(o.userId, o.grantsTier);
    } else if (status === 'refunded' || status === 'charged_back') {
      // Only downgrade if no other approved order covers this tier
      const otherApproved = data.orders.filter(x => x.userId === o.userId && x.id !== o.id && x.status === 'approved');
      if (!otherApproved.length) entitlement = revokeToLead(o.userId);
      else {
        const best = otherApproved.reduce((acc, cur) => (TIER_RANK[cur.grantsTier] > TIER_RANK[acc] ? cur.grantsTier : acc), 'lead');
        data.entitlements[o.userId] = { ...defaultEntitlement(), updatedAt: now() };
        entitlement = grantTier(o.userId, best);
      }
    }
    save();
    return { order: o, entitlement };
  }

  function ordersForUser(userId) {
    return data.orders.filter(o => o.userId === userId);
  }

  function removeUser(userId) {
    delete data.entitlements[userId];
    data.orders = data.orders.filter(o => o.userId !== userId);
    save();
  }

  return {
    products,
    productById,
    setTrainerUid,
    trainerUid,
    entitlementFor,
    grantTier,
    revokeToLead,
    createOrder,
    findOrder,
    setOrderPreference,
    applyOrderStatus,
    ordersForUser,
    removeUser
  };
}

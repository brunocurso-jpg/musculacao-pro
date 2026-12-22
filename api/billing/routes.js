/* HTTP routes for Mercado Pago checkout, webhook handling, entitlements, and admin billing. */
import { verifyMercadoPagoSignature } from './mercadopago.js';

const FULL_COACHING_SCOPES = {
  metrics: 'view',
  workouts: 'apply',
  plans: 'apply',
  bodyweight: 'apply',
  measurements: 'view',
  photos: 'view',
  notes: 'view',
  nutrition: 'off'
};

export function billingRoutes({
  json,
  readBody,
  readSession,
  requireAdmin,
  isAdmin,
  db,
  billingStore,
  mpClient,
  org,
  audit
}) {
  function ensureTrainerLink(memberId) {
    let trainerId = billingStore.trainerUid();
    if (!trainerId) {
      const firstTrainer = db.users.find(u => !u.disabled && (org.isFreeTrainer(u.id) || isAdmin(u)));
      trainerId = firstTrainer?.id || null;
    }
    if (!trainerId || trainerId === memberId) return null;
    if (!org.isFreeTrainer(trainerId)) {
      org.setFreeTrainer(trainerId, true, 'billing');
    }
    const existing = org.memberRecord(memberId).grants.find(
      g => g.kind === 'trainer' && g.granteeId === trainerId && g.status !== 'ended'
    );
    if (existing) {
      if (existing.status === 'pending') return org.answer(trainerId, existing.id, true);
      return existing;
    }
    const { row } = org.createCode({ ownerId: trainerId, maxUses: 1, days: 1 });
    const { grant } = org.connect({
      memberId,
      code: row,
      scopes: FULL_COACHING_SCOPES,
      lang: 'pt-BR'
    });
    return org.answer(trainerId, grant.id, true);
  }

  return {
    'GET /api/billing/catalog': async (_req, res) => {
      json(res, 200, {
        products: billingStore.products(),
        mercadopagoConfigured: mpClient.configured()
      });
    },

    'GET /api/billing/entitlement': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const entitlement = isAdmin(user)
        ? { tier: 'coaching_1on1', sheetUnlocked: true, appUnlocked: true, coachingActive: true, adminBypass: true }
        : billingStore.entitlementFor(user.id);
      json(res, 200, {
        entitlement,
        orders: billingStore.ordersForUser(user.id)
      });
    },

    'POST /api/billing/checkout': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'Precisa estar logado para finalizar o pagamento', code: 'auth-required' });
      const body = await readBody(req);
      const productId = String(body.productId || '');
      const product = billingStore.productById(productId);
      if (!product) return json(res, 400, { error: 'Produto inválido', code: 'invalid-product' });

      const order = billingStore.createOrder({ userId: user.id, productId: product.id });
      if (!mpClient.configured()) {
        return json(res, 503, {
          error: 'Mercado Pago não configurado neste servidor (defina MP_ACCESS_TOKEN no .env)',
          code: 'mp-unconfigured',
          orderId: order.id
        });
      }
      try {
        const pref = await mpClient.createCheckoutPreference({
          order,
          product,
          payer: { name: user.name, email: user.email || undefined }
        });
        billingStore.setOrderPreference(order.id, pref.preferenceId);
        audit(req, 'billing.checkout.create', { user, msg: `${product.id} (${order.id})` });
        json(res, 200, {
          orderId: order.id,
          preferenceId: pref.preferenceId,
          checkoutUrl: pref.initPoint,
          sandboxUrl: pref.sandboxInitPoint
        });
      } catch (e) {
        json(res, 502, { error: e.message || 'Falha ao criar checkout no Mercado Pago', code: 'mp-error' });
      }
    },

    // Mercado Pago webhook (CSRF-exempt; verified via x-signature HMAC + live MP API payment lookup)
    'POST /api/billing/webhook/mercadopago': async (req, res) => {
      const url = new URL(req.url, 'http://x');
      const body = await readBody(req);
      const dataId = body?.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '';
      const topic = body?.type || body?.topic || url.searchParams.get('topic') || '';
      if (!dataId) return json(res, 400, { error: 'missing data.id' });

      const secret = mpClient.webhookSecret();
      if (secret) {
        const ok = verifyMercadoPagoSignature({
          signatureHeader: req.headers['x-signature'],
          requestId: req.headers['x-request-id'],
          dataId,
          secret
        });
        if (!ok) return json(res, 401, { error: 'invalid signature' });
      }

      if (topic && topic !== 'payment') {
        return json(res, 200, { ok: true, ignored: topic });
      }

      let payment;
      try {
        payment = await mpClient.fetchPayment(dataId);
      } catch (e) {
        return json(res, 502, { error: e.message || 'payment lookup failed' });
      }
      if (!payment.externalReference) {
        return json(res, 200, { ok: true, ignored: 'no-external-reference' });
      }

      const applied = billingStore.applyOrderStatus(payment.externalReference, payment.status, payment.id);
      if (!applied) return json(res, 404, { error: 'order not found' });

      if (applied.order.status === 'approved' && applied.entitlement.coachingActive) {
        try { ensureTrainerLink(applied.order.userId); } catch (e) { console.error('auto-link trainer failed:', e.message); }
      }
      const buyer = db.users.find(u => u.id === applied.order.userId) || null;
      audit(req, 'billing.webhook.mercadopago', { user: buyer, msg: `${applied.order.id}:${applied.order.status}` });
      json(res, 200, { ok: true, orderId: applied.order.id, status: applied.order.status, entitlement: applied.entitlement });
    },

    'POST /api/admin/billing/trainer': async (req, res) => {
      const admin = requireAdmin(req, res); if (!admin) return;
      const body = await readBody(req);
      const uid = String(body.trainerUid || '').trim();
      const target = db.users.find(u => u.id === uid);
      if (!target) return json(res, 404, { error: 'no such user' });
      billingStore.setTrainerUid(target.id);
      if (!org.isFreeTrainer(target.id)) org.setFreeTrainer(target.id, true, 'billing-admin');
      audit(req, 'admin.billing.trainer', { user: admin, target });
      json(res, 200, { ok: true, trainerUid: target.id });
    },

    // Allows admin/personal to manually unlock a tier (e.g., Pix direto no WhatsApp)
    'POST /api/admin/billing/grant': async (req, res) => {
      const admin = requireAdmin(req, res); if (!admin) return;
      const body = await readBody(req);
      const uid = String(body.userId || '').trim();
      const tier = String(body.tier || '').trim();
      const target = db.users.find(u => u.id === uid);
      if (!target) return json(res, 404, { error: 'no such user' });
      if (!['lead', 'sheet_preview', 'app_pro', 'coaching_1on1'].includes(tier)) {
        return json(res, 400, { error: 'invalid tier' });
      }
      const entitlement = tier === 'lead'
        ? billingStore.revokeToLead(target.id)
        : billingStore.grantTier(target.id, tier);
      if (entitlement.coachingActive) {
        try { ensureTrainerLink(target.id); } catch (e) { console.error('auto-link trainer failed:', e.message); }
      }
      audit(req, 'admin.billing.grant', { user: admin, target, msg: tier });
      json(res, 200, { ok: true, userId: target.id, entitlement });
    }
  };
}

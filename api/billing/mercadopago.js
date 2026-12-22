/* Mercado Pago Checkout Pro + Webhook signature verification & payment lookup. */
import crypto from 'node:crypto';

/**
 * Verifies Mercado Pago's `x-signature` HMAC-SHA256 header (`ts=...,v1=...`)
 * against `id:<dataId>;request-id:<x-request-id>;ts:<ts>;`.
 */
export function verifyMercadoPagoSignature({ signatureHeader, requestId, dataId, secret }) {
  if (!secret) return false;
  if (!signatureHeader || !dataId) return false;
  const parts = Object.fromEntries(
    String(signatureHeader).split(',').map(s => s.trim().split('=').map(x => x.trim())).filter(p => p.length === 2)
  );
  if (!parts.ts || !parts.v1) return false;
  const manifest = `id:${String(dataId).toLowerCase()};request-id:${requestId || ''};ts:${parts.ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts.v1, 'hex'));
  } catch {
    return false;
  }
}

export function createMercadoPagoClient({
  accessToken = process.env.MP_ACCESS_TOKEN || '',
  webhookSecret = process.env.MP_WEBHOOK_SECRET || '',
  publicUrl = process.env.APP_PUBLIC_URL || process.env.ORIGIN || 'http://localhost:8080',
  fetchImpl = globalThis.fetch
} = {}) {
  const configured = () => !!accessToken;

  async function createCheckoutPreference({ order, product, payer = {} }) {
    if (!accessToken) {
      const err = new Error('Mercado Pago access token not configured (MP_ACCESS_TOKEN)');
      err.code = 'mp_unconfigured';
      throw err;
    }
    const base = publicUrl.replace(/\/+$/, '');
    const payload = {
      items: [
        {
          id: product.id,
          title: product.title,
          description: product.description,
          quantity: 1,
          currency_id: 'BRL',
          unit_price: Number(product.priceBrl)
        }
      ],
      payer: {
        ...(payer.email ? { email: payer.email } : {}),
        ...(payer.name ? { name: payer.name } : {})
      },
      external_reference: order.id,
      notification_url: `${base}/api/billing/webhook/mercadopago`,
      back_urls: {
        success: `${base}/#/comecar?pagamento=sucesso&order=${order.id}`,
        pending: `${base}/#/comecar?pagamento=pendente&order=${order.id}`,
        failure: `${base}/#/comecar?pagamento=falha&order=${order.id}`
      },
      auto_return: 'approved',
      statement_descriptor: 'MUSCULACAO PRO'
    };

    const res = await fetchImpl('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const body = await res.json();
    if (!res.ok) {
      const err = new Error(body?.message || 'Mercado Pago preference failed');
      err.status = res.status;
      throw err;
    }
    return {
      preferenceId: body.id,
      initPoint: body.init_point,
      sandboxInitPoint: body.sandbox_init_point
    };
  }

  async function fetchPayment(paymentId) {
    if (!accessToken) {
      const err = new Error('Mercado Pago access token not configured');
      err.code = 'mp_unconfigured';
      throw err;
    }
    const cleanId = encodeURIComponent(String(paymentId));
    const res = await fetchImpl(`https://api.mercadopago.com/v1/payments/${cleanId}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    const body = await res.json();
    if (!res.ok) {
      const err = new Error(body?.message || 'Mercado Pago payment lookup failed');
      err.status = res.status;
      throw err;
    }
    return {
      id: String(body.id),
      status: body.status,
      externalReference: body.external_reference || null,
      amount: body.transaction_amount
    };
  }

  return {
    configured,
    webhookSecret: () => webhookSecret,
    createCheckoutPreference,
    fetchPayment
  };
}

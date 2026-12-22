import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

import { EXERCISES } from '../coach/core/library-data.js';
import { generateWorkoutFromAnamnesis } from '../anamnesis/generator.js';
import { createAnamnesisStore } from '../anamnesis/store.js';
import { anamnesisRoutes } from '../anamnesis/routes.js';
import { createBillingStore } from '../billing/store.js';
import { verifyMercadoPagoSignature, createMercadoPagoClient } from '../billing/mercadopago.js';
import { billingRoutes } from '../billing/routes.js';
import { buildWorkoutXlsx, buildWorkoutPdf } from '../exports/workout-export.js';
import { exportRoutes } from '../exports/routes.js';
import { createOrgStore } from '../trainers/org-store.js';

const EX_IDS = new Set(EXERCISES.map(e => e.id));

test('anamnesis generator creates valid openGym routines and avoids contraindicated exercises', () => {
  const cases = [
    { goal: 'hypertrophy', experience: 'beginner', daysPerWeek: 3, sessionMin: 60, environment: 'full_gym', restrictions: ['knee', 'lower_back'] },
    { goal: 'strength', experience: 'advanced', daysPerWeek: 4, sessionMin: 60, environment: 'full_gym', restrictions: [] },
    { goal: 'fatloss', experience: 'intermediate', daysPerWeek: 5, sessionMin: 45, environment: 'home_dumbbells', focus: 'lower_glutes', restrictions: ['shoulder'] },
    { goal: 'conditioning', experience: 'beginner', daysPerWeek: 2, sessionMin: 30, environment: 'home_bodyweight', restrictions: ['wrist'] }
  ];

  for (const input of cases) {
    const out = generateWorkoutFromAnamnesis(input);
    assert.equal(out.routines.length, input.daysPerWeek);
    assert.equal(Object.keys(out.week).length, input.daysPerWeek);

    for (const r of out.routines) {
      assert.ok(r.id.startsWith('ana_'));
      assert.ok(r.ex.length >= 4 && r.ex.length <= 6);
      for (const ex of r.ex) {
        assert.ok(EX_IDS.has(ex.id), `expected valid exercise id ${ex.id}`);
      }
    }

    if (input.restrictions.includes('knee')) {
      const allIds = out.routines.flatMap(r => r.ex.map(e => e.id));
      assert.ok(!allIds.includes('0043'), 'knee restriction should avoid barbell full squat');
    }
    if (input.restrictions.includes('lower_back')) {
      const allIds = out.routines.flatMap(r => r.ex.map(e => e.id));
      assert.ok(!allIds.includes('0027'), 'lower_back restriction should avoid barbell bent over row');
      assert.ok(!allIds.includes('0085'), 'lower_back restriction should avoid barbell romanian deadlift');
    }
  }
});

test('xlsx and pdf exporters build valid buffers with upgrade QR and Portuguese exercise names', async () => {
  const plan = generateWorkoutFromAnamnesis({ goal: 'hypertrophy', daysPerWeek: 3, environment: 'full_gym' });
  const xlsxBuf = await buildWorkoutXlsx({
    userName: 'Maria Silva',
    routines: plan.routines,
    anamnesis: { profile: plan.profile },
    upgradeUrl: 'https://treino.exemplo.com/#/comecar?upgrade=app'
  });

  assert.equal(xlsxBuf.subarray(0, 2).toString('utf8'), 'PK');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  assert.equal(wb.worksheets.length, 4); // Resumo + 3 treinos
  assert.equal(wb.worksheets[0].name, 'Resumo & Acesso App');
  assert.match(String(wb.worksheets[1].getCell('A2').value), /upgrade=app/);

  const pdfBuf = await buildWorkoutPdf({
    userName: 'Maria Silva',
    routines: plan.routines,
    anamnesis: { profile: plan.profile },
    upgradeUrl: 'https://treino.exemplo.com/#/comecar?upgrade=app'
  });
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
  assert.ok(pdfBuf.length > 2000);
});

test('Mercado Pago signature verification rejects invalid signatures and accepts valid HMAC', () => {
  const secret = 'mp_test_secret_123';
  const ts = '1700000000';
  const dataId = '987654321';
  const requestId = 'req-abc';
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  assert.equal(verifyMercadoPagoSignature({ signatureHeader: `ts=${ts},v1=${v1}`, requestId, dataId, secret }), true);
  assert.equal(verifyMercadoPagoSignature({ signatureHeader: `ts=${ts},v1=${'0'.repeat(64)}`, requestId, dataId, secret }), false);
  assert.equal(verifyMercadoPagoSignature({ signatureHeader: `ts=${ts},v1=${v1}`, requestId, dataId: 'tampered', secret }), false);
});

test('end-to-end flow: lead anamnesis capture -> locked export -> Mercado Pago webhook -> coaching link', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-ana-'));
  try {
    const trainer = { id: 'trainer_1', name: 'Personal Cunha', admin: true };
    const db = { users: [trainer], creds: [], subs: [], invites: [] };
    const states = new Map();
    const org = createOrgStore({ file: path.join(dir, 'org.json') });
    const anamnesisStore = createAnamnesisStore({ file: path.join(dir, 'anamnesis.json') });
    const billingStore = createBillingStore({ file: path.join(dir, 'billing.json') });
    billingStore.setTrainerUid(trainer.id);

    const mpSecret = 'whsec_test_123';
    const mpPayments = new Map();
    const mpClient = createMercadoPagoClient({
      accessToken: 'TEST-TOKEN',
      webhookSecret: mpSecret,
      publicUrl: 'https://treino.exemplo.com',
      fetchImpl: async (url, init) => {
        if (String(url).includes('/checkout/preferences')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'pref_123', init_point: 'https://mp.test/pay', sandbox_init_point: 'https://mp.test/sandbox' })
          };
        }
        const pid = decodeURIComponent(String(url).split('/').pop());
        const rec = mpPayments.get(pid);
        return {
          ok: !!rec,
          status: rec ? 200 : 404,
          json: async () => rec || { message: 'not found' }
        };
      }
    });

    const invoke = async (routes, key, { user = null, body = {}, headers = {}, query = '' } = {}) => {
      let out = null;
      const req = {
        url: key.split(' ')[1] + query,
        headers,
        user
      };
      const res = {
        headersSent: false,
        writeHead(status, hdrs = {}) { out = { status, headers: hdrs, body: null }; },
        end(buf) { out.raw = buf; }
      };
      const json = (r, status, payload, hdrs = {}) => { out = { status, body: payload, headers: hdrs }; };
      const ctx = {
        json,
        readBody: async () => body,
        readSession: r => r.user || null,
        requireAdmin: (r, resObj) => r.user?.admin ? r.user : (json(resObj, 403, { error: 'forbidden' }), null),
        isAdmin: u => !!u?.admin,
        publicUser: u => ({ id: u.id, name: u.name, admin: !!u.admin }),
        sessionCookie: u => [`og_sess=${u.id}`],
        db,
        saveDb: () => {},
        nameTaken: n => db.users.some(u => u.name.toLowerCase() === n.toLowerCase()),
        emailTaken: e => db.users.some(u => u.email === e),
        readStateStrict: uid => states.get(uid) || null,
        commitState: (uid, _cur, next) => { states.set(uid, next); return { status: 200, body: { ok: true } }; },
        claimFirstAdmin: () => {},
        audit: () => {},
        anamnesisStore,
        billingStore,
        mpClient,
        org,
        origin: 'https://treino.exemplo.com'
      };
      const map = routes(ctx);
      await map[key](req, res);
      return out;
    };

    // 1. Lead fills form & registers
    const genRes = await invoke(anamnesisRoutes, 'POST /api/anamnesis/generate', {
      body: {
        account: { name: 'João Aluno', email: 'joao@example.com', whatsapp: '11999990000', password: 'SenhaForte123!' },
        profile: { goal: 'hypertrophy', experience: 'beginner', daysPerWeek: 3, sessionMin: 60, environment: 'full_gym', restrictions: ['knee'] }
      }
    });
    assert.equal(genRes.status, 200);
    assert.equal(genRes.body.entitlement.tier, 'lead');
    assert.equal(genRes.body.routines.length, 3);
    const student = db.users.find(u => u.email === 'joao@example.com');
    assert.ok(student);

    // 2. Download blocked before purchase
    const lockedRes = await invoke(exportRoutes, 'GET /api/exports/workout.xlsx', { user: student });
    assert.equal(lockedRes.status, 403);
    assert.equal(lockedRes.body.code, 'sheet-locked');

    // 3. Checkout for spreadsheet
    const chk1 = await invoke(billingRoutes, 'POST /api/billing/checkout', {
      user: student,
      body: { productId: 'sheet_custom' }
    });
    assert.equal(chk1.status, 200);
    assert.equal(chk1.body.checkoutUrl, 'https://mp.test/pay');

    // 4. Mercado Pago webhook approves sheet_custom
    mpPayments.set('pay_101', { id: 'pay_101', status: 'approved', external_reference: chk1.body.orderId, transaction_amount: 47 });
    const ts = '1700000001';
    const sig1 = crypto.createHmac('sha256', mpSecret).update(`id:pay_101;request-id:req1;ts:${ts};`).digest('hex');
    const wh1 = await invoke(billingRoutes, 'POST /api/billing/webhook/mercadopago', {
      body: { type: 'payment', data: { id: 'pay_101' } },
      headers: { 'x-signature': `ts=${ts},v1=${sig1}`, 'x-request-id': 'req1' }
    });
    assert.equal(wh1.status, 200);
    assert.equal(wh1.body.entitlement.tier, 'sheet_preview');
    assert.equal(wh1.body.entitlement.sheetUnlocked, true);
    assert.equal(wh1.body.entitlement.appUnlocked, false);

    // 5. Excel download now succeeds
    const dlRes = await invoke(exportRoutes, 'GET /api/exports/workout.xlsx', { user: student });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.raw.subarray(0, 2).toString('utf8'), 'PK');

    // 6. Upgrade to coaching_1on1 links student to trainer automatically
    const chk2 = await invoke(billingRoutes, 'POST /api/billing/checkout', {
      user: student,
      body: { productId: 'coaching_1on1' }
    });
    mpPayments.set('pay_202', { id: 'pay_202', status: 'approved', external_reference: chk2.body.orderId, transaction_amount: 149.9 });
    const sig2 = crypto.createHmac('sha256', mpSecret).update(`id:pay_202;request-id:req2;ts:${ts};`).digest('hex');
    const wh2 = await invoke(billingRoutes, 'POST /api/billing/webhook/mercadopago', {
      body: { type: 'payment', data: { id: 'pay_202' } },
      headers: { 'x-signature': `ts=${ts},v1=${sig2}`, 'x-request-id': 'req2' }
    });
    assert.equal(wh2.status, 200);
    assert.equal(wh2.body.entitlement.tier, 'coaching_1on1');
    assert.equal(wh2.body.entitlement.appUnlocked, true);
    assert.equal(wh2.body.entitlement.coachingActive, true);

    const memberGrants = org.memberRecord(student.id).grants;
    assert.equal(memberGrants.length, 1);
    assert.equal(memberGrants[0].status, 'active');
    assert.equal(memberGrants[0].granteeId, trainer.id);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

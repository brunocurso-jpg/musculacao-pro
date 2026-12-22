/* HTTP routes for user capture, anamnesis intake, and automatic workout generation. */
import crypto from 'node:crypto';
import { generateWorkoutFromAnamnesis } from './generator.js';
import { hashPassword, passwordProblem, normalizeEmail } from '../password.js';

export function anamnesisRoutes({
  json,
  readBody,
  readSession,
  publicUser,
  sessionCookie,
  db,
  saveDb,
  nameTaken,
  emailTaken,
  readStateStrict,
  commitState,
  claimFirstAdmin,
  audit,
  anamnesisStore,
  billingStore
}) {
  return {
    // Lead capture + anamnesis + automatic workout creation.
    // If signed in, updates/appends generated routines to the caller's profile.
    // If anonymous and `account` ({ name, email, password }) is supplied, registers the account and signs in.
    'POST /api/anamnesis/generate': async (req, res) => {
      const body = await readBody(req);
      let user = readSession(req);
      let newCookie = null;

      if (!user) {
        const acc = body.account && typeof body.account === 'object' ? body.account : null;
        const name = String(acc?.name || '').trim().slice(0, 40);
        const emailRaw = String(acc?.email || '').trim();
        const password = String(acc?.password || '');
        if (!name) return json(res, 400, { error: 'Informe seu nome completo', code: 'name-required' });
        const email = emailRaw ? normalizeEmail(emailRaw) : null;
        if (emailRaw && !email) return json(res, 400, { error: 'E-mail inválido', code: 'email-invalid' });
        const problem = passwordProblem(password, name);
        if (problem) return json(res, 400, { error: problem.message || 'Senha não atende aos requisitos mínimos (mínimo 8 caracteres)', code: 'password-policy' });
        if (nameTaken(name)) return json(res, 409, { error: 'Já existe um perfil com este nome. Faça login para gerar um novo treino.', code: 'name-taken' });
        if (email && emailTaken(email)) return json(res, 409, { error: 'Este e-mail já está cadastrado. Faça login para continuar.', code: 'email-taken' });

        const h = await hashPassword(password);
        const created = new Date().toISOString();
        user = {
          id: crypto.randomBytes(12).toString('base64url'),
          name,
          created,
          pw: { h, set: created },
          source: 'anamnesis',
          ...(email ? { email } : {}),
          ...(acc?.whatsapp ? { whatsapp: String(acc.whatsapp).trim().slice(0, 30) } : {})
        };
        claimFirstAdmin(req, user);
        db.users.push(user);
        saveDb();
        audit(req, 'auth.register.ok', { user, msg: 'anamnesis' });
        newCookie = sessionCookie(user);
      }

      const generated = generateWorkoutFromAnamnesis(body.profile || {});
      const cur = readStateStrict(user.id);
      const baseState = cur && typeof cur === 'object' ? JSON.parse(JSON.stringify(cur)) : {
        unit: 'kg',
        restSec: 90,
        lang: 'pt-BR',
        theme: 'dark',
        accent: 'lime',
        body: generated.profile.sex || 'male',
        targetW: null,
        bodyweight: [],
        routines: [],
        week: {},
        dayPlan: {},
        workouts: []
      };

      const replaceExisting = body.replaceExisting !== false;
      const prevRoutines = Array.isArray(baseState.routines) ? baseState.routines : [];
      // Replace earlier auto-generated anamnesis routines by default so re-running stays tidy,
      // while preserving any routines the user or trainer created manually.
      const keptRoutines = replaceExisting
        ? prevRoutines.filter(r => !String(r?.id || '').startsWith('ana_'))
        : prevRoutines;
      baseState.routines = [...keptRoutines, ...generated.routines];
      baseState.week = { ...(baseState.week || {}), ...generated.week };
      if (generated.profile.weightKg && (!Array.isArray(baseState.bodyweight) || baseState.bodyweight.length === 0)) {
        baseState.bodyweight = [{ d: new Date().toISOString().slice(0, 10), w: generated.profile.weightKg, _ts: Date.now() }];
      }
      baseState._ts = Date.now();

      const saved = commitState(user.id, cur, baseState, { overRead: false, stamped: false });
      if (saved.status !== 200) return json(res, saved.status, saved.body);

      const entry = anamnesisStore.saveEntry({
        userId: user.id,
        lead: {
          name: user.name,
          email: user.email || body.account?.email || '',
          whatsapp: body.account?.whatsapp || user.whatsapp || ''
        },
        profile: generated.profile,
        planSummary: generated.summary
      });

      const entitlement = billingStore.entitlementFor(user.id);
      const headers = newCookie ? { 'Set-Cookie': newCookie } : {};
      json(res, 200, {
        ok: true,
        user: publicUser(user),
        anamnesis: entry,
        summary: generated.summary,
        routines: generated.routines,
        week: generated.week,
        entitlement
      }, headers);
    },

    'GET /api/anamnesis/me': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      const latest = anamnesisStore.latestForUser(user.id);
      json(res, 200, { anamnesis: latest });
    },

    'DELETE /api/anamnesis/me': async (req, res) => {
      const user = readSession(req);
      if (!user) return json(res, 401, { error: 'not signed in' });
      anamnesisStore.removeUser(user.id);
      const cur = readStateStrict(user.id);
      if (cur && typeof cur === 'object') {
        const next = JSON.parse(JSON.stringify(cur));
        const removedIds = new Set((next.routines || []).filter(r => String(r?.id || '').startsWith('ana_')).map(r => r.id));
        next.routines = (next.routines || []).filter(r => !removedIds.has(r?.id));
        if (next.week && typeof next.week === 'object') {
          for (const d of Object.keys(next.week)) {
            if (Array.isArray(next.week[d])) {
              next.week[d] = next.week[d].filter(id => !removedIds.has(id));
              if (!next.week[d].length) delete next.week[d];
            }
          }
        }
        next._ts = Date.now();
        commitState(user.id, cur, next, { overRead: false, stamped: false });
      }
      json(res, 200, { ok: true });
    }
  };
}

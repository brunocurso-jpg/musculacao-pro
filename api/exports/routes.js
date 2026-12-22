/* HTTP routes for downloading generated Excel (.xlsx) and PDF (.pdf) workout sheets. */
import { buildWorkoutXlsx, buildWorkoutPdf } from './workout-export.js';

export function exportRoutes({
  json,
  readSession,
  isAdmin,
  readStateStrict,
  anamnesisStore,
  billingStore,
  origin
}) {
  function ensureAccess(req, res) {
    const user = readSession(req);
    if (!user) { json(res, 401, { error: 'not signed in' }); return null; }
    const ent = billingStore.entitlementFor(user.id);
    if (!ent.sheetUnlocked && !isAdmin(user)) {
      json(res, 403, { error: 'Adquira a planilha para liberar o download do arquivo.', code: 'sheet-locked' });
      return null;
    }
    const state = readStateStrict(user.id);
    const routines = Array.isArray(state?.routines) ? state.routines : [];
    if (!routines.length) {
      json(res, 404, { error: 'Nenhum treino encontrado. Preencha sua anamnese primeiro.', code: 'no-routines' });
      return null;
    }
    const anamnesis = anamnesisStore.latestForUser(user.id);
    const upgradeUrl = `${String(origin || 'http://localhost:8080').replace(/\/+$/, '')}/#/comecar?upgrade=app`;
    return { user, routines, anamnesis, upgradeUrl };
  }

  return {
    'GET /api/exports/workout.xlsx': async (req, res) => {
      const ctx = ensureAccess(req, res); if (!ctx) return;
      const buf = await buildWorkoutXlsx({
        userName: ctx.user.name,
        routines: ctx.routines,
        anamnesis: ctx.anamnesis,
        upgradeUrl: ctx.upgradeUrl
      });
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="planilha-treino.xlsx"',
        'Content-Length': buf.length
      });
      res.end(buf);
    },

    'GET /api/exports/workout.pdf': async (req, res) => {
      const ctx = ensureAccess(req, res); if (!ctx) return;
      const buf = await buildWorkoutPdf({
        userName: ctx.user.name,
        routines: ctx.routines,
        anamnesis: ctx.anamnesis,
        upgradeUrl: ctx.upgradeUrl
      });
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="planilha-treino.pdf"',
        'Content-Length': buf.length
      });
      res.end(buf);
    }
  };
}

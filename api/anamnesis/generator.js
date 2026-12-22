/* Deterministic workout generator from user anamnesis answers.
 * Maps goal, experience, weekly frequency, session duration, equipment environment,
 * focus, and joint restrictions onto validated openGym exercises + Portuguese labels. */
import crypto from 'node:crypto';
import { EXERCISES } from '../coach/core/library-data.js';
import PT_NAMES from './pt-br-names.js';

const EX_BY_ID = new Map(EXERCISES.map(e => [e.id, e]));

export const GOALS = new Set(['hypertrophy', 'fatloss', 'strength', 'conditioning']);
export const EXPERIENCES = new Set(['beginner', 'intermediate', 'advanced']);
export const ENVIRONMENTS = new Set(['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight']);
export const FOCUSES = new Set(['balanced', 'lower_glutes', 'upper']);
export const RESTRICTIONS = new Set(['knee', 'lower_back', 'shoulder', 'wrist']);

// Curated slots ordered from preferred gym lift to condo/dumbbell/bodyweight alternatives.
// Each candidate carries optional `avoid` flags for joint restrictions.
const SLOTS = {
  chest_compound: [
    { id: '0025', envs: ['full_gym'], avoid: ['shoulder', 'wrist'] },
    { id: '0289', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['shoulder'] },
    { id: '1029', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0662', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: ['wrist'] },
    { id: '1299', envs: ['full_gym', 'condo_studio'], avoid: [] }
  ],
  chest_incline: [
    { id: '0047', envs: ['full_gym'], avoid: ['shoulder', 'wrist'] },
    { id: '0314', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['shoulder'] },
    { id: '1299', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0319', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0662', envs: ['home_bodyweight'], avoid: ['wrist'] }
  ],
  chest_fly: [
    { id: '1030', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0319', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['shoulder'] },
    { id: '0662', envs: ['home_bodyweight'], avoid: ['wrist'] }
  ],
  back_vertical: [
    { id: '2330', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0652', envs: ['full_gym'], avoid: ['shoulder'] },
    { id: '0293', envs: ['home_dumbbells'], avoid: ['lower_back'] },
    { id: '0499', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: [] }
  ],
  back_horizontal: [
    { id: '0027', envs: ['full_gym'], avoid: ['lower_back'] },
    { id: '1323', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0861', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '1350', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0293', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['lower_back'] },
    { id: '0499', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: [] }
  ],
  quad_compound: [
    { id: '0043', envs: ['full_gym'], avoid: ['knee', 'lower_back'] },
    { id: '0739', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '1760', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['knee'] },
    { id: '2960', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['knee'] },
    { id: '1197', envs: ['home_bodyweight'], avoid: ['knee'] },
    { id: '0781', envs: ['home_bodyweight'], avoid: ['knee'] },
    { id: '0585', envs: ['full_gym', 'condo_studio'], avoid: [] }
  ],
  quad_isolation: [
    { id: '0585', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0739', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '2960', envs: ['home_dumbbells'], avoid: ['knee'] },
    { id: '0781', envs: ['home_bodyweight'], avoid: ['knee'] }
  ],
  hinge_hamstring: [
    { id: '0085', envs: ['full_gym'], avoid: ['lower_back'] },
    { id: '1459', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['lower_back'] },
    { id: '0586', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0599', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '1409', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '1460', envs: ['home_bodyweight'], avoid: ['knee'] }
  ],
  glute_focus: [
    { id: '1060', envs: ['full_gym'], avoid: [] },
    { id: '1409', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0597', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0740', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '1460', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: ['knee'] }
  ],
  shoulder_press: [
    { id: '0405', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['shoulder'] },
    { id: '0426', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: ['shoulder', 'lower_back'] },
    { id: '0310', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0662', envs: ['home_bodyweight'], avoid: ['wrist', 'shoulder'] }
  ],
  side_delt: [
    { id: '0334', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0178', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0332', envs: ['home_bodyweight', 'home_dumbbells'], avoid: [] }
  ],
  biceps: [
    { id: '0031', envs: ['full_gym'], avoid: ['wrist'] },
    { id: '0294', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0313', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '0499', envs: ['home_bodyweight'], avoid: [] }
  ],
  triceps: [
    { id: '0241', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0200', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0060', envs: ['full_gym'], avoid: ['wrist'] },
    { id: '0306', envs: ['full_gym', 'condo_studio', 'home_dumbbells'], avoid: [] },
    { id: '1771', envs: ['home_bodyweight'], avoid: ['wrist'] },
    { id: '0815', envs: ['home_bodyweight'], avoid: ['shoulder', 'wrist'] }
  ],
  calves: [
    { id: '0605', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '1373', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: [] }
  ],
  core_plank: [
    { id: '0463', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: ['shoulder', 'wrist'], mode: 'time' },
    { id: '0276', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: [] }
  ],
  core_crunch: [
    { id: '0600', envs: ['full_gym', 'condo_studio'], avoid: [] },
    { id: '0274', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: ['lower_back'] },
    { id: '0276', envs: ['full_gym', 'condo_studio', 'home_dumbbells', 'home_bodyweight'], avoid: [] }
  ]
};

const WEEKDAYS_FOR = {
  2: [1, 4],
  3: [1, 3, 5],
  4: [1, 2, 4, 5],
  5: [1, 2, 3, 4, 5],
  6: [1, 2, 3, 4, 5, 6]
};

function templatesFor({ daysPerWeek, focus }) {
  if (daysPerWeek <= 2) {
    return [
      { name: 'Full Body A', emoji: 'barbell', slots: ['quad_compound', 'chest_compound', 'back_vertical', 'hinge_hamstring', 'shoulder_press', 'core_plank'] },
      { name: 'Full Body B', emoji: 'dumbbell', slots: ['hinge_hamstring', 'back_horizontal', 'chest_incline', 'glute_focus', 'side_delt', 'core_crunch'] }
    ];
  }
  if (daysPerWeek === 3) {
    if (focus === 'lower_glutes') {
      return [
        { name: 'Inferiores A (Quadríceps & Glúteo)', emoji: 'legs', slots: ['quad_compound', 'glute_focus', 'quad_isolation', 'hinge_hamstring', 'calves', 'core_plank'] },
        { name: 'Superiores Completo', emoji: 'barbell', slots: ['chest_compound', 'back_vertical', 'back_horizontal', 'shoulder_press', 'biceps', 'triceps'] },
        { name: 'Inferiores B (Posterior & Glúteo)', emoji: 'legs', slots: ['glute_focus', 'hinge_hamstring', 'quad_compound', 'quad_isolation', 'calves', 'core_crunch'] }
      ];
    }
    return [
      { name: 'Full Body A', emoji: 'figureStrength', slots: ['quad_compound', 'chest_compound', 'back_vertical', 'hinge_hamstring', 'side_delt', 'core_plank'] },
      { name: 'Full Body B', emoji: 'barbell', slots: ['hinge_hamstring', 'chest_incline', 'back_horizontal', 'glute_focus', 'biceps', 'triceps'] },
      { name: 'Full Body C', emoji: 'dumbbell', slots: ['quad_isolation', 'chest_fly', 'back_vertical', 'shoulder_press', 'calves', 'core_crunch'] }
    ];
  }
  if (daysPerWeek === 4) {
    return [
      { name: 'Superiores A', emoji: 'barbell', slots: ['chest_compound', 'back_vertical', 'shoulder_press', 'back_horizontal', 'triceps', 'biceps'] },
      { name: 'Inferiores A', emoji: 'legs', slots: ['quad_compound', 'hinge_hamstring', 'glute_focus', 'quad_isolation', 'calves', 'core_plank'] },
      { name: 'Superiores B', emoji: 'dumbbell', slots: ['chest_incline', 'back_horizontal', 'side_delt', 'chest_fly', 'biceps', 'triceps'] },
      { name: 'Inferiores B', emoji: 'legs', slots: ['glute_focus', 'hinge_hamstring', 'quad_compound', 'quad_isolation', 'calves', 'core_crunch'] }
    ];
  }
  if (daysPerWeek === 5) {
    if (focus === 'lower_glutes') {
      return [
        { name: 'Inferiores A (Quadríceps)', emoji: 'legs', slots: ['quad_compound', 'quad_isolation', 'glute_focus', 'calves', 'core_plank'] },
        { name: 'Superiores A (Empurrar)', emoji: 'barbell', slots: ['chest_compound', 'chest_incline', 'shoulder_press', 'side_delt', 'triceps'] },
        { name: 'Inferiores B (Glúteo & Posterior)', emoji: 'legs', slots: ['glute_focus', 'hinge_hamstring', 'quad_isolation', 'calves', 'core_crunch'] },
        { name: 'Superiores B (Puxar)', emoji: 'pullup', slots: ['back_vertical', 'back_horizontal', 'side_delt', 'biceps', 'core_plank'] },
        { name: 'Inferiores C (Metabólico & Glúteo)', emoji: 'legs', slots: ['glute_focus', 'quad_compound', 'hinge_hamstring', 'calves', 'core_crunch'] }
      ];
    }
    return [
      { name: 'Empurrar (Peito, Ombro, Tríceps)', emoji: 'barbell', slots: ['chest_compound', 'chest_incline', 'shoulder_press', 'side_delt', 'triceps', 'core_plank'] },
      { name: 'Puxar (Costas, Bíceps)', emoji: 'pullup', slots: ['back_vertical', 'back_horizontal', 'side_delt', 'biceps', 'core_crunch'] },
      { name: 'Pernas Completo', emoji: 'legs', slots: ['quad_compound', 'hinge_hamstring', 'glute_focus', 'quad_isolation', 'calves'] },
      { name: 'Superiores Completo', emoji: 'dumbbell', slots: ['chest_fly', 'back_vertical', 'back_horizontal', 'shoulder_press', 'biceps', 'triceps'] },
      { name: 'Inferiores & Core', emoji: 'legs', slots: ['glute_focus', 'quad_compound', 'hinge_hamstring', 'calves', 'core_plank'] }
    ];
  }
  return [
    { name: 'Empurrar A', emoji: 'barbell', slots: ['chest_compound', 'chest_incline', 'shoulder_press', 'side_delt', 'triceps'] },
    { name: 'Puxar A', emoji: 'pullup', slots: ['back_vertical', 'back_horizontal', 'side_delt', 'biceps', 'core_plank'] },
    { name: 'Pernas A', emoji: 'legs', slots: ['quad_compound', 'hinge_hamstring', 'glute_focus', 'quad_isolation', 'calves'] },
    { name: 'Empurrar B', emoji: 'dumbbell', slots: ['chest_incline', 'chest_fly', 'shoulder_press', 'side_delt', 'triceps'] },
    { name: 'Puxar B', emoji: 'pullup', slots: ['back_horizontal', 'back_vertical', 'biceps', 'core_crunch'] },
    { name: 'Pernas B', emoji: 'legs', slots: ['glute_focus', 'hinge_hamstring', 'quad_compound', 'calves', 'core_plank'] }
  ];
}

export function normalizeAnamnesisInput(raw = {}) {
  const goal = GOALS.has(raw.goal) ? raw.goal : 'hypertrophy';
  const experience = EXPERIENCES.has(raw.experience) ? raw.experience : 'beginner';
  const daysPerWeek = Math.min(6, Math.max(2, Number(raw.daysPerWeek) || 3));
  const sessionMin = Math.min(120, Math.max(25, Number(raw.sessionMin) || 60));
  const environment = ENVIRONMENTS.has(raw.environment) ? raw.environment : 'full_gym';
  const focus = FOCUSES.has(raw.focus) ? raw.focus : 'balanced';
  const restrictions = Array.isArray(raw.restrictions)
    ? [...new Set(raw.restrictions.filter(r => RESTRICTIONS.has(r)))]
    : [];
  return {
    goal,
    experience,
    daysPerWeek,
    sessionMin,
    environment,
    focus,
    restrictions,
    sex: raw.sex === 'female' || raw.sex === 'male' ? raw.sex : null,
    age: raw.age ? Math.min(99, Math.max(12, Number(raw.age) || 0)) || null : null,
    weightKg: raw.weightKg ? Math.min(300, Math.max(30, Number(raw.weightKg) || 0)) || null : null,
    heightCm: raw.heightCm ? Math.min(230, Math.max(120, Number(raw.heightCm) || 0)) || null : null,
    notes: String(raw.notes || '').trim().slice(0, 400)
  };
}

function pickCandidate(slotKey, environment, restrictions, usedInDay) {
  const list = SLOTS[slotKey] || [];
  const envOk = c => c.envs.includes(environment);
  const safe = c => !c.avoid.some(r => restrictions.includes(r));

  // Prefer environment + safe + not repeated in the same day.
  const exact = list.find(c => envOk(c) && safe(c) && !usedInDay.has(c.id) && EX_BY_ID.has(c.id));
  if (exact) return exact;

  // Fallback 1: safe + not repeated, relaxing environment to any available home/condo match.
  const safeAny = list.find(c => safe(c) && !usedInDay.has(c.id) && EX_BY_ID.has(c.id));
  if (safeAny) return safeAny;

  // Fallback 2: environment match even if avoided (last resort so day is never empty).
  return list.find(c => !usedInDay.has(c.id) && EX_BY_ID.has(c.id)) || list[0];
}

function prescriptionFor({ goal, experience, slotKey, mode }) {
  const isCompound = ['chest_compound', 'back_vertical', 'back_horizontal', 'quad_compound', 'hinge_hamstring', 'glute_focus', 'shoulder_press'].includes(slotKey);
  const sets = experience === 'beginner' ? (isCompound ? 3 : 2) : experience === 'intermediate' ? (isCompound ? 4 : 3) : 4;

  if (mode === 'time') {
    return {
      sets: experience === 'beginner' ? 3 : 4,
      sec: experience === 'beginner' ? 30 : 45,
      rest: 45,
      mode: 'time'
    };
  }

  if (goal === 'strength') {
    return {
      sets: isCompound ? Math.max(sets, 4) : 3,
      reps: isCompound ? 6 : 10,
      rest: isCompound ? 150 : 90,
      progression: 'linear'
    };
  }
  if (goal === 'fatloss' || goal === 'conditioning') {
    return {
      sets,
      reps: 15,
      rest: 50,
      progression: 'double'
    };
  }
  // hypertrophy default
  return {
    sets,
    reps: isCompound ? 10 : 12,
    rest: isCompound ? 90 : 60,
    progression: 'double'
  };
}

export function exerciseLabelPt(id) {
  return PT_NAMES[id] || EX_BY_ID.get(id)?.n || id;
}

/** Generates openGym routines, weekly schedule map, and a readable Portuguese summary. */
export function generateWorkoutFromAnamnesis(rawProfile = {}) {
  const profile = normalizeAnamnesisInput(rawProfile);
  const templates = templatesFor(profile);
  const maxEx = profile.sessionMin <= 35 ? 4 : profile.sessionMin <= 50 ? 5 : 6;
  const weekdays = WEEKDAYS_FOR[profile.daysPerWeek] || WEEKDAYS_FOR[3];

  const routines = [];
  const week = {};

  templates.forEach((tpl, idx) => {
    const used = new Set();
    const ex = [];
    for (const slotKey of tpl.slots.slice(0, maxEx)) {
      const picked = pickCandidate(slotKey, profile.environment, profile.restrictions, used);
      if (!picked || !EX_BY_ID.has(picked.id)) continue;
      used.add(picked.id);
      const rx = prescriptionFor({ goal: profile.goal, experience: profile.experience, slotKey, mode: picked.mode });
      const entry = rx.mode === 'time'
        ? { id: picked.id, sets: rx.sets, sec: rx.sec, rest: rx.rest, weight: 0, mode: 'time' }
        : { id: picked.id, sets: rx.sets, reps: rx.reps, rest: rx.rest, weight: 0, prog: { rule: rx.progression } };
      ex.push(entry);
    }

    const routineId = 'ana_' + crypto.randomBytes(6).toString('base64url');
    routines.push({
      id: routineId,
      name: tpl.name,
      emoji: tpl.emoji,
      ex,
      note: `Gerado pela anamnese · ${profile.goal} · ${profile.sessionMin} min`
    });
    const day = weekdays[idx];
    if (day != null) week[String(day)] = [routineId];
  });

  const summary = {
    goal: profile.goal,
    experience: profile.experience,
    daysPerWeek: profile.daysPerWeek,
    sessionMin: profile.sessionMin,
    environment: profile.environment,
    restrictions: profile.restrictions,
    routines: routines.map(r => ({
      id: r.id,
      name: r.name,
      exercises: r.ex.map(e => ({
        id: e.id,
        name: exerciseLabelPt(e.id),
        sets: e.sets,
        reps: e.reps ?? null,
        sec: e.sec ?? null,
        rest: e.rest
      }))
    }))
  };

  return { profile, routines, week, summary };
}

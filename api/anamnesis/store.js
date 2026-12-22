/* Anamnesis & intake submissions: DATA_DIR/anamnesis.json.
 * Stores each lead/user's questionnaire answers and generated plan summary atomically
 * following the same temp-then-rename pattern as org-store.js. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';

const empty = () => ({ v: 1, entries: [] });
const makeId = () => 'ana_' + crypto.randomBytes(8).toString('base64url');

export function createAnamnesisStore({ file, now = Date.now } = {}) {
  let data = load();

  function load() {
    if (!file) return empty();
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed && Array.isArray(parsed.entries)) return { v: 1, entries: parsed.entries };
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('anamnesis.json unreadable:', e.message);
    }
    return empty();
  }

  function save() {
    if (!file) return;
    const text = JSON.stringify(data, null, 2);
    atomicWrite(file, text, 0o600);
    try { atomicWrite(file + '.bak', text, 0o600); } catch { /* ignore backup error */ }
  }

  function saveEntry({ userId, lead = {}, profile, planSummary }) {
    const entry = {
      id: makeId(),
      userId,
      lead: {
        name: String(lead.name || '').slice(0, 80),
        email: String(lead.email || '').slice(0, 120),
        whatsapp: String(lead.whatsapp || '').slice(0, 30)
      },
      profile,
      planSummary,
      createdAt: now()
    };
    data.entries.push(entry);
    save();
    return entry;
  }

  function latestForUser(userId) {
    for (let i = data.entries.length - 1; i >= 0; i--) {
      if (data.entries[i].userId === userId) return data.entries[i];
    }
    return null;
  }

  function listByUser(userId) {
    return data.entries.filter(e => e.userId === userId);
  }

  function listAll() {
    return [...data.entries];
  }

  function removeUser(userId) {
    const before = data.entries.length;
    data.entries = data.entries.filter(e => e.userId !== userId);
    if (data.entries.length !== before) save();
  }

  return { saveEntry, latestForUser, listByUser, listAll, removeUser };
}

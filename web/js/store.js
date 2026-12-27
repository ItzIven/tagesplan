// Lokaler Speicher (local-first): alle Zeilen liegen im localStorage und gelten sofort.
import { mergeData, same } from './core.js';
// Zeile: { id, data, google, deleted, updated_at (vom Server), dirty (noch nicht hochgeladen),
//          base: { data, deleted } = letzter bekannter Serverstand, nur bei dirty }

const KEY = 'tp.rows.v1';
const META = 'tp.meta.v1';

const rows = new Map();
const listeners = new Set();
let meta = {};
let saveTimer = null;
let pending = false;

export function load() {
  rows.clear();
  try {
    const arr = JSON.parse(localStorage.getItem(KEY) || '[]');
    for (const r of arr) if (r && typeof r.id === 'string') rows.set(r.id, r);
  } catch (e) { console.warn('Lokale Daten unlesbar', e); }
  try { meta = JSON.parse(localStorage.getItem(META) || '{}') || {}; } catch { meta = {}; }
}

function persist() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!pending) return;
  pending = false;
  try {
    localStorage.setItem(KEY, JSON.stringify([...rows.values()]));
    localStorage.setItem(META, JSON.stringify(meta));
  } catch (e) { console.error('Speichern fehlgeschlagen', e); emit('error', 'Lokales Speichern fehlgeschlagen (Speicher voll?)'); }
}
function schedulePersist() { pending = true; if (!saveTimer) saveTimer = setTimeout(persist, 50); }
// Änderungen aus einem anderen Tab/Fenster übernehmen
addEventListener('storage', (e) => {
  if (e.key !== KEY && e.key !== META) return;
  persist();
  load();
  emit('change', { ids: [], local: false });
});
addEventListener('pagehide', persist);
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });

function emit(type, detail) { for (const fn of listeners) { try { fn(type, detail); } catch (e) { console.error(e); } } }
export function on(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function all() { return [...rows.values()]; }
export function get(id) { return rows.get(id) || null; }
export function getMeta(k) { return meta[k]; }
export function setMeta(k, v) { meta[k] = v; schedulePersist(); }

let clock = Date.now(); // eindeutig, auch bei zwei Änderungen in derselben Millisekunde
function baseOf(old) { return !old ? null : old.dirty ? old.base || null : { data: old.data, deleted: old.deleted }; }

/** Lokale Änderung (aus der App): sofort speichern, als „dirty“ markieren */
export function put(id, data, { deleted = false } = {}) {
  const old = rows.get(id);
  const row = { id, data, google: old ? old.google : null, deleted: !!deleted, updated_at: old ? old.updated_at : null, dirty: true, localTs: ++clock, base: baseOf(old) };
  rows.set(id, row);
  schedulePersist();
  emit('change', { ids: [id], local: true });
  return row;
}

/** Zeilen vom Server übernehmen. Noch nicht hochgeladene lokale Änderungen werden feldweise eingearbeitet. */
export function applyRemote(list) {
  const ids = [];
  for (const r of list) {
    const old = rows.get(r.id);
    if (old && old.dirty) {
      if (old.updated_at && old.updated_at >= r.updated_at) continue; // schon eingearbeitet
      const base = old.base || { data: {}, deleted: false };
      const data = mergeData(base.data, old.data, r.data);
      const deleted = old.deleted !== base.deleted ? old.deleted : !!r.deleted;
      const dirty = !same(data, r.data) || deleted !== !!r.deleted;
      rows.set(r.id, { id: r.id, data, google: r.google || null, deleted, updated_at: r.updated_at, dirty, ...(dirty ? { localTs: ++clock, base: { data: r.data || {}, deleted: !!r.deleted } } : {}) });
      ids.push(r.id);
      continue;
    }
    if (old && old.updated_at && r.updated_at && old.updated_at > r.updated_at) continue; // älterer Stand
    const row = { id: r.id, data: r.data || {}, google: r.google || null, deleted: !!r.deleted, updated_at: r.updated_at, dirty: false };
    if (old && same([old.data, old.google, old.deleted], [row.data, row.google, row.deleted])) { old.updated_at = r.updated_at; old.dirty = false; continue; }
    rows.set(r.id, row);
    ids.push(r.id);
  }
  schedulePersist();
  if (ids.length) emit('change', { ids, local: false });
  return ids.length;
}

/** Nach erfolgreichem Hochladen: dirty zurücksetzen, sofern seitdem nicht erneut geändert */
export function markClean(id, localTs, updated_at, pushed) {
  const r = rows.get(id);
  if (!r) return;
  if (r.localTs === localTs) { r.dirty = false; delete r.base; } else if (r.dirty) r.base = pushed;
  if (updated_at && (!r.updated_at || updated_at > r.updated_at)) r.updated_at = updated_at;
  schedulePersist();
}

export function dirtyRows() { return all().filter((r) => r.dirty); }

/** Alles lokal löschen (z. B. beim Wechsel des Kontos) */
export function clearAll() { rows.clear(); meta = {}; pending = true; persist(); emit('change', { ids: [], local: false }); }

/** Export als Backup */
export function exportJson() {
  return JSON.stringify({ app: 'tagesplan', format: 1, exportedAt: new Date().toISOString(), rows: all().map(({ id, data, google, deleted, updated_at }) => ({ id, data, google, deleted, updated_at })) }, null, 2);
}

/** Import: Einträge übernehmen (überschreibt gleiche IDs), als dirty markieren, damit sie synchronisiert werden */
export function importJson(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { throw new Error('Das ist keine gültige Sicherungsdatei.'); }
  const list = Array.isArray(obj) ? obj : obj && Array.isArray(obj.rows) ? obj.rows : null;
  if (!list) throw new Error('Das ist keine Tagesplan-Sicherung.');
  let n = 0;
  for (const r of list) {
    if (!r || typeof r.id !== 'string' || r.id.length > 300 || typeof r.data !== 'object' || r.data === null) continue;
    const old = rows.get(r.id);
    rows.set(r.id, { id: r.id, data: r.data, google: old ? old.google : (r.google || null), deleted: !!r.deleted, updated_at: old ? old.updated_at : null, dirty: true, localTs: ++clock, base: baseOf(old) });
    n++;
  }
  pending = true;
  persist();
  emit('change', { ids: [], local: true });
  return n;
}

export function flush() { persist(); }

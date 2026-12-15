// Lokaler Speicher (local-first): alle Zeilen liegen im localStorage und gelten sofort.
// Zeile: { id, data, google, deleted, updated_at (vom Server), dirty (noch nicht hochgeladen) }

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

/** Lokale Änderung (aus der App): sofort speichern, als „dirty“ markieren */
export function put(id, data, { deleted = false } = {}) {
  const old = rows.get(id);
  const row = { id, data, google: old ? old.google : null, deleted: !!deleted, updated_at: old ? old.updated_at : null, dirty: true, localTs: Date.now() };
  rows.set(id, row);
  schedulePersist();
  emit('change', { ids: [id], local: true });
  return row;
}

/** Zeilen vom Server übernehmen. Lokale, noch nicht hochgeladene Änderungen gewinnen bei data/deleted. */
export function applyRemote(list) {
  const ids = [];
  for (const r of list) {
    const old = rows.get(r.id);
    if (old && old.dirty) {
      // nur google (Server-Feld) und updated_at übernehmen, data/deleted bleiben lokal
      if (JSON.stringify(old.google) !== JSON.stringify(r.google)) { old.google = r.google; ids.push(r.id); }
      continue;
    }
    if (old && old.updated_at && r.updated_at && old.updated_at > r.updated_at) continue; // älterer Stand
    const row = { id: r.id, data: r.data || {}, google: r.google || null, deleted: !!r.deleted, updated_at: r.updated_at, dirty: false };
    if (old && JSON.stringify([old.data, old.google, old.deleted]) === JSON.stringify([row.data, row.google, row.deleted])) { old.updated_at = r.updated_at; old.dirty = false; continue; }
    rows.set(r.id, row);
    ids.push(r.id);
  }
  schedulePersist();
  if (ids.length) emit('change', { ids, local: false });
  return ids.length;
}

/** Nach erfolgreichem Hochladen: dirty zurücksetzen, sofern seitdem nicht erneut geändert */
export function markClean(id, localTs, updated_at) {
  const r = rows.get(id);
  if (!r) return;
  if (r.localTs === localTs) r.dirty = false;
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
  const obj = JSON.parse(text);
  const list = Array.isArray(obj) ? obj : obj && Array.isArray(obj.rows) ? obj.rows : null;
  if (!list) throw new Error('Keine Tagesplan-Sicherung');
  let n = 0;
  for (const r of list) {
    if (!r || typeof r.id !== 'string' || r.id.length > 300 || typeof r.data !== 'object' || r.data === null) continue;
    const old = rows.get(r.id);
    rows.set(r.id, { id: r.id, data: r.data, google: old ? old.google : (r.google || null), deleted: !!r.deleted, updated_at: old ? old.updated_at : null, dirty: true, localTs: Date.now() });
    n++;
  }
  pending = true;
  persist();
  emit('change', { ids: [], local: true });
  return n;
}

export function flush() { persist(); }

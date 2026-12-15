// Sync mit Supabase – wird in Stufe 2 ausgebaut. Bis dahin: nur lokal.
export function init() {}
export function statusHtml() { return '<span>Nur auf diesem Gerät gespeichert</span>'; }
export function renderMenu(el) { el.innerHTML = '<p class="muted">Sync zwischen iPhone und Mac folgt in Stufe 2.</p>'; }
export function pullNow() { return Promise.resolve(); }

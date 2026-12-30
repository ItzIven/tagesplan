// Mitteilungen auf diesem Gerät: ein- und ausschalten, Einstellungen, Test.
import * as S from './store.js';
import * as C from './core.js';
import * as Sync from './sync.js';

const DEFAULTS = { morning: '07:00', lead: 30, scope: 'eigene' };
const FLAG = 'tp.push';
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const device = () => (/iPhone/.test(navigator.userAgent) ? 'iPhone' : ios() ? 'iPad' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Gerät');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const sameKey = (sub, key) => { const a = sub.options?.applicationServerKey; if (!a) return true; const x = new Uint8Array(a), y = unb64u(key); return x.length === y.length && x.every((v, i) => v === y[i]); };

async function call(body) {
  const { data, error } = await Sync.client().functions.invoke('mitteilungen', { body });
  if (!error) return data;
  let text = 'Der Server ist gerade nicht erreichbar.';
  try { text = (await error.context.json()).error || text; } catch { /* keine lesbare Antwort */ }
  throw new Error(text);
}
const current = async () => (supported() ? (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null : null);
const save = (sub) => { const j = sub.toJSON(); return call({ action: 'save', endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, label: device() }); };

let publicKey = null; // vorab geladen, damit die Erlaubnisfrage direkt auf den Tipp folgt
async function enable() {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(ios() ? 'Nicht erlaubt. Du kannst es in den iPhone-Einstellungen unter Mitteilungen → Tagesplan ändern.' : 'Nicht erlaubt. Du kannst es in den Browser-Einstellungen für diese Seite ändern.');
  const reg = await navigator.serviceWorker.ready, key = publicKey || (await call({ action: 'key' })).publicKey;
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub, key)) { await sub.unsubscribe(); sub = null; }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(key) });
  await save(sub);
  localStorage.setItem(FLAG, '1');
}
/** Beim Abmelden vom Konto oder über den Schalter */
export async function disable() {
  localStorage.removeItem(FLAG);
  const sub = await current().catch(() => null); if (!sub) return;
  await call({ action: 'remove', endpoint: sub.endpoint }).catch(() => {}); // ein totes Abo räumt der Server selbst weg
  await sub.unsubscribe().catch(() => {});
}
/** Beim Start: Das Betriebssystem kann das Abo erneuert oder verworfen haben */
export async function refresh() {
  if (!localStorage.getItem(FLAG) || !Sync.currentUser() || !supported() || Notification.permission !== 'granted') return;
  try { await enable(); } catch (e) { console.warn('Mitteilungen', e.message); }
}

export async function render(el, toast) {
  if (!Sync.client() || !Sync.currentUser()) { el.innerHTML = ''; return; }
  const uid = Sync.currentUser().id;
  const head = '<h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Mitteilungen</h4>';
  if (!supported()) {
    el.innerHTML = `${head}<p class="muted" style="margin:0">${ios() && !standalone() ? 'Auf dem iPhone gehen Mitteilungen nur in der App vom Home-Bildschirm: In Safari auf Teilen tippen, „Zum Home-Bildschirm“ wählen und den Tagesplan von dort öffnen.' : 'Dieser Browser unterstützt keine Mitteilungen.'}</p>`;
    return;
  }
  const sub = await current().catch(() => null), on = !!sub && Notification.permission === 'granted' && !!localStorage.getItem(FLAG);
  if (Sync.currentUser()?.id !== uid) return;
  if (!on) {
    el.innerHTML = `${head}<p class="muted" style="margin:0 0 8px">Morgens ein Überblick und vor Terminen eine Erinnerung, auch wenn der Tagesplan geschlossen ist.</p><div class="menu-list"><button class="btn" id="pu-on">Auf diesem Gerät einschalten</button></div><div class="err-text" id="pu-err" role="alert"></div>`;
    call({ action: 'key' }).then((r) => { publicKey = r.publicKey; }).catch(() => {});
    el.querySelector('#pu-on').onclick = async (e) => {
      e.target.disabled = true; el.querySelector('#pu-err').textContent = '';
      try { await enable(); toast('Mitteilungen sind eingeschaltet.'); await render(el, toast); }
      catch (err) { e.target.disabled = false; el.querySelector('#pu-err').textContent = err.message; }
    };
    return;
  }
  const p = { ...DEFAULTS, ...(S.get(C.SETTINGS_ID)?.data?.push || {}) };
  const opt = (v, t, cur) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${t}</option>`;
  el.innerHTML = `${head}<div class="menu-list">
    <label class="f">Morgenüberblick <select id="pu-morning">${opt('', 'Aus', p.morning)}${['05:30', '06:00', '06:30', '07:00', '07:30', '08:00', '09:00'].map((t) => opt(t, `${t} Uhr`, p.morning)).join('')}</select></label>
    <label class="f">Vor Terminen <select id="pu-lead">${opt(-1, 'Aus', p.lead)}${opt(0, 'Zum Beginn', p.lead)}${opt(10, '10 Minuten vorher', p.lead)}${opt(15, '15 Minuten vorher', p.lead)}${opt(30, '30 Minuten vorher', p.lead)}${opt(60, '1 Stunde vorher', p.lead)}${opt(120, '2 Stunden vorher', p.lead)}</select></label>
    <label class="f">Für welche Termine <select id="pu-scope">${opt('eigene', 'Nur im Tagesplan angelegte (z. B. KaWa)', p.scope)}${opt('alle', 'Alle, auch aus dem iCloud-Kalender', p.scope)}</select></label>
    <button class="btn" id="pu-test">Test senden</button><button class="btn" id="pu-off">Auf diesem Gerät ausschalten</button></div>
    <p class="muted" style="margin:8px 0 0">Aufgaben mit Uhrzeit melden sich zu ihrer Zeit. An leeren Tagen bleibt der Morgen still. Die Zeiten gelten für alle deine Geräte, Mitteilungen können bis zu 5 Minuten später kommen.</p>`;
  const store = () => { const old = S.get(C.SETTINGS_ID)?.data || {}; S.put(C.SETTINGS_ID, { ...old, push: { morning: el.querySelector('#pu-morning').value, lead: +el.querySelector('#pu-lead').value, scope: el.querySelector('#pu-scope').value } }); };
  for (const id of ['#pu-morning', '#pu-lead', '#pu-scope']) el.querySelector(id).onchange = store;
  el.querySelector('#pu-test').onclick = async (e) => {
    e.target.disabled = true;
    try { await call({ action: 'test', endpoint: sub.endpoint }); toast('Test ist unterwegs.'); } catch (err) { toast(err.message); }
    e.target.disabled = false;
  };
  el.querySelector('#pu-off').onclick = async () => { await disable(); toast('Mitteilungen sind auf diesem Gerät aus.'); render(el, toast); };
}

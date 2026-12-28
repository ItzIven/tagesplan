// iCloud-Kalender über CalDAV, ausschließlich lesend (PROPFIND, REPORT, GET). Zugangsdaten kommen vom Aufrufer.
const CHUNK_DAYS = 180; // iCloud begrenzt den Zeitraum einer Abfrage; lange Zeiträume werden gestückelt
const DAY = 86400000;

export class CalError extends Error {
  constructor(message, { status, auth = false } = {}) { super(message); this.status = status; this.auth = auth; }
}

// ───────── XML ─────────
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m));
export const escapeXml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

/** Kleiner XML-Leser ohne Namensräume. Abgeschnittene oder kaputte Antworten werfen, statt halb zu gelten. */
export function parseXml(src) {
  const root = { name: '#', kids: [], text: '' }, stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let pos = 0, m;
  const text = (s) => { if (s.includes('<')) throw new CalError('Antwort von iCloud ist unvollständig'); stack.at(-1).text += decode(s); };
  while ((m = re.exec(src))) {
    text(src.slice(pos, m.index));
    pos = re.lastIndex;
    if (m[1] !== undefined) stack.at(-1).text += m[1];
    else if (m[2]) { if (stack.length < 2 || stack.pop().tag !== m[2]) throw new CalError('Antwort von iCloud ist unvollständig'); }
    else if (m[3]) {
      const node = { tag: m[3], name: m[3].replace(/^.*:/, '').toLowerCase(), attrs: m[4], kids: [], text: '' };
      stack.at(-1).kids.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  text(src.slice(pos));
  if (stack.length !== 1 || root.kids.length !== 1) throw new CalError('Antwort von iCloud ist unvollständig');
  return root.kids[0];
}
const kid = (n, name) => n?.kids.find((k) => k.name === name);
const kids = (n, name) => (n ? n.kids.filter((k) => k.name === name) : []);
const code = (n) => +(/\s(\d{3})/.exec(kid(n, 'status')?.text || '')?.[1] || 0);

/** multistatus → [{ href, status, prop(name) }] */
function responses(xml) {
  const root = parseXml(xml);
  if (root.name !== 'multistatus') throw new CalError('Unerwartete Antwort von iCloud');
  return kids(root, 'response').map((r) => {
    const good = kids(r, 'propstat').filter((p) => code(p) === 200).map((p) => kid(p, 'prop'));
    return { href: (kid(r, 'href')?.text || '').trim(), status: code(r), prop: (name) => good.map((p) => kid(p, name)).find(Boolean) };
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');

export function createClient({ user, password, base = 'https://caldav.icloud.com', wait = 500 }) {
  const basic = 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)));
  const baseUrl = new URL(base);
  /** Zugangsdaten gehen nur an iCloud (oder den ausdrücklich gesetzten Testserver) */
  const check = (u) => {
    const ok = u.origin === baseUrl.origin || (u.protocol === 'https:' && !u.port && (u.hostname === 'icloud.com' || u.hostname.endsWith('.icloud.com')));
    if (!ok) throw new CalError('iCloud verweist auf eine fremde Adresse, Abgleich abgebrochen');
    return u;
  };

  async function once(method, url, depth, body) {
    let u = check(new URL(url));
    for (let hop = 0; hop < 5; hop++) {
      const res = await fetch(u, {
        method, redirect: 'manual', signal: AbortSignal.timeout(30000), body,
        headers: { Authorization: basic, 'User-Agent': 'Tagesplan/1.0', ...(depth === undefined ? {} : { Depth: String(depth) }), ...(body ? { 'Content-Type': 'application/xml; charset=utf-8' } : {}) },
      });
      const loc = res.headers.get('location');
      if (![301, 302, 307, 308].includes(res.status) || !loc) return { status: res.status, text: await res.text(), url: u.href };
      await res.body?.cancel();
      u = check(new URL(loc, u));
    }
    throw new CalError('Zu viele Weiterleitungen bei iCloud');
  }

  /** Ein Aufruf; bei Überlastung, Serverfehler und Netzproblemen bis zu 3 Versuche */
  async function call(method, url, { depth, body, missingOk = false } = {}) {
    let last;
    for (let i = 0; i < 3; i++) {
      if (i) await sleep(wait * 4 ** (i - 1));
      let r;
      try { r = await once(method, url, depth, body); }
      catch (e) {
        if (e instanceof CalError) throw e;
        last = new CalError(`iCloud nicht erreichbar (${e.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'Netzwerkfehler'})`);
        continue;
      }
      if (r.status === 200 || r.status === 207) return r;
      if (missingOk && (r.status === 404 || r.status === 410)) return null;
      if (r.status === 401) throw new CalError('Anmeldung bei iCloud abgelehnt: ICLOUD_USER und app-spezifisches Passwort (ICLOUD_APP_PASSWORD) prüfen', { status: 401, auth: true });
      last = new CalError(`iCloud-Fehler ${r.status}`, { status: r.status });
      if (r.status !== 429 && r.status < 500) throw last;
    }
    throw last;
  }

  const propfind = async (url, depth, props) => {
    const r = await call('PROPFIND', url, { depth, body: `<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"><d:prop>${props}</d:prop></d:propfind>` });
    return { url: r.url, list: responses(r.text) };
  };

  /** Alle eigenen und geteilten Terminkalender (keine Erinnerungen, keine abonnierten) und die eigenen Adressen */
  async function calendars() {
    const a = await propfind(new URL('/', baseUrl), 0, '<d:current-user-principal/>');
    const principal = kid(a.list[0]?.prop('current-user-principal'), 'href')?.text.trim();
    if (!principal) throw new CalError('iCloud hat kein Konto geliefert');
    const b = await propfind(new URL(principal, a.url), 0, '<c:calendar-home-set/><c:calendar-user-address-set/>');
    const home = kid(b.list[0]?.prop('calendar-home-set'), 'href')?.text.trim();
    if (!home) throw new CalError('iCloud hat keinen Kalenderordner geliefert');
    const me = [user, ...kids(b.list[0].prop('calendar-user-address-set'), 'href').map((h) => h.text.trim())];
    const c = await propfind(new URL(home, b.url), 1, '<d:displayname/><d:resourcetype/><cs:getctag/><c:supported-calendar-component-set/>');
    const list = [];
    for (const r of c.list) {
      const type = r.prop('resourcetype');
      if (!kid(type, 'calendar') || kid(type, 'subscribed')) continue;
      const comps = r.prop('supported-calendar-component-set');
      if (comps && !kids(comps, 'comp').some((k) => /name\s*=\s*["']VEVENT["']/i.test(k.attrs))) continue;
      const url = check(new URL(r.href, c.url));
      list.push({ id: url.pathname, url: url.href, name: r.prop('displayname')?.text.trim() || 'Kalender', ctag: r.prop('getctag')?.text.trim() || null });
    }
    if (!list.length) throw new CalError('iCloud hat keine Kalender geliefert');
    return { me, list };
  }

  const report = async (cal, body) => responses((await call('REPORT', cal.url, { depth: 1, body })).text);
  const DATA = '<d:prop><d:getetag/><c:calendar-data/></d:prop>';
  const pathOf = (cal, href) => check(new URL(href, cal.url)).pathname;

  async function query(cal, from, to, out, missing) {
    const list = await report(cal, `<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${DATA}<c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${utc(from)}" end="${utc(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
    if (list.some((r) => r.status === 507)) { // Server hat gekürzt: Zeitraum halbieren
      if (to - from <= DAY) throw new CalError('iCloud liefert zu viele Termine für einen Tag');
      const mid = from + Math.ceil((to - from) / 2 / DAY) * DAY;
      await query(cal, from, mid, out, missing);
      return query(cal, mid, to, out, missing);
    }
    for (const r of list) {
      if (r.status === 404 || r.status === 410) continue;
      if (r.status >= 400) throw new CalError(`iCloud-Fehler ${r.status}`, { status: r.status });
      const path = pathOf(cal, r.href), ics = r.prop('calendar-data')?.text;
      if (ics?.trim()) out.set(path, ics); else if (path !== cal.id) missing.add(path);
    }
  }

  /** Alle Termin-Dateien, die den Zeitraum berühren: Map(Pfad → Text). Wirft, wenn irgendetwas fehlt. */
  async function resources(cal, fromMs, toMs) {
    const out = new Map(), missing = new Set();
    for (let a = fromMs; a < toMs; a += CHUNK_DAYS * DAY) await query(cal, a, Math.min(a + CHUNK_DAYS * DAY, toMs), out, missing);
    for (const path of missing) {
      if (out.has(path)) continue;
      const ics = await resource(cal, path);
      if (ics !== null) out.set(path, ics);
    }
    return out;
  }

  /** Eine Termin-Datei nachsehen; null = gibt es nicht mehr */
  async function resource(cal, path) {
    const r = await call('GET', new URL(path, cal.url), { missingOk: true });
    return r ? r.text : null;
  }

  return { calendars, resources, resource };
}

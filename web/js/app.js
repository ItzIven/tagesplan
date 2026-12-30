// Tagesplan – Oberfläche
import * as C from './core.js';
import * as S from './store.js';
import * as Sync from './sync.js';
import * as P from './plus.js';
import * as Push from './push.js';

export const APP_VERSION = '__BUILD__';

// ───────────── Einstellungen & Zustand ─────────────
const SETTINGS_KEY = 'tp.settings.v1';
const settings = Object.assign({ view: 'now', theme: 'orbit', filter: 'alle', state: C.DEFAULT_STATE, showHidden: false }, safeJson(localStorage.getItem(SETTINGS_KEY)));
function saveSettings() { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); }
if (!settings.v) { settings.v = 2; settings.view = 'now'; saveSettings(); } // erster Start mit dem Überblick
function safeJson(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const desk = matchMedia('(min-width: 900px)');

const params = new URLSearchParams(location.search);
let cursor = C.isYmd(params.get('date')) ? params.get('date') : C.berlinNow().date;
if (['now', 'day', 'week', 'month', 'year'].includes(params.get('view'))) settings.view = params.get('view');
let miniCursor = cursor.slice(0, 7) + '-01';
let jumpToNow = true;
let lastToday = C.berlinNow().date;
let hiddenSince = 0;
const segIndex = new Map(); // data-k → Abschnitt (für Klicks)


const view = $('#view');

// ───────────── Hilfen Anzeige ─────────────
function fmtDateLong(s) { const p = C.parseYmd(s); return `${C.WEEKDAYS[C.weekday(s) - 1]}, ${p.d}. ${C.MONTHS[p.m - 1]} ${p.y}`; }
function fmtDateMid(s) { const p = C.parseYmd(s); return `${C.WEEKDAYS_SHORT[C.weekday(s) - 1]}, ${p.d}. ${C.MONTHS_SHORT[p.m - 1]} ${p.y}`; }
function fmtDateShort(s) { const p = C.parseYmd(s); return `${C.WEEKDAYS_SHORT[C.weekday(s) - 1]}, ${p.d}. ${C.MONTHS_SHORT[p.m - 1]}`; }
function fmtTimeRange(seg) {
  if (seg.allDay) return 'ganztägig';
  const a = seg.continued ? `(${fmtDateShort(seg.date)}) ${seg.start}` : seg.start;
  const end = seg.end === '24:00' ? '24:00' : seg.end;
  const b = seg.continues ? `${end} (${fmtDateShort(seg.endDate)})` : end;
  return end ? `${a}–${b}` : a;
}
function holidaysHtml(hs, cls = 'hol') {
  return hs.map((h) => `<span class="${cls} ${h.kind}" title="${esc(holTitle(h))}">${esc(C.holidayLabel(h))}</span>`).join('');
}
function holTitle(h) {
  if (h.kind === 'free') return `${h.name} – gesetzlicher Feiertag in ${C.STATES[settings.state]}`;
  if (h.kind === 'none') return `${h.name} – kein gesetzlicher Feiertag`;
  return `${h.name} – frei nur in: ${h.stateNames.join(', ')}${h.note ? ' (' + h.note + ')' : ''}`;
}
let detailSegs = new Map(); // Aufgaben im offenen Details-Fenster (überleben ein Neuzeichnen)
function reg(seg) { const k = `${seg.key}|${seg.segDate || seg.date}`; segIndex.set(k, seg); return k; }
function dayOpts(effs) { return { effs, filter: settings.filter, state: settings.state }; }
function effsNow() { return C.effectiveAll(S.all(), { showHidden: settings.showHidden }); }

// ───────────── Rendern ─────────────
function render() {
  const keepTop = view.scrollTop, keepLeft = view.scrollLeft;
  segIndex.clear();
  const effs = effsNow();
  renderHeader();
  document.body.dataset.view = settings.view;
  if (settings.view === 'now') view.innerHTML = renderNow(effs);
  else if (settings.view === 'day') view.innerHTML = renderGrid([cursor], effs);
  else if (settings.view === 'week') view.innerHTML = renderGrid(weekDays(cursor), effs);
  else if (settings.view === 'month') view.innerHTML = renderMonth(effs);
  else view.innerHTML = renderYear(effs);
  if (desk.matches) renderSidebar(effs);
  renderStatus();
  if (jumpToNow) { jumpToNow = false; requestAnimationFrame(scrollToNow); }
  else { view.scrollTop = keepTop; view.scrollLeft = keepLeft; }
}

function weekDays(s) { const m = C.startOfWeek(s); return Array.from({ length: 7 }, (_, i) => C.addDays(m, i)); }

function renderHeader() {
  const v = settings.view;
  let t = '';
  if (v === 'day' || v === 'now') {
    const hs = C.holidaysOn(cursor, settings.state);
    t = `${esc(desk.matches ? fmtDateLong(cursor) : fmtDateMid(cursor))}${hs.length ? `<small>${holidaysHtml(hs)}</small>` : ''}`;
  } else if (v === 'week') {
    const d = weekDays(cursor), a = C.parseYmd(d[0]), b = C.parseYmd(d[6]);
    t = desk.matches ? `KW ${C.isoWeek(cursor)} · ${a.d}.${a.m !== b.m ? ' ' + C.MONTHS_SHORT[a.m - 1] : ''}–${b.d}. ${C.MONTHS_SHORT[b.m - 1]} ${b.y}` : `KW ${C.isoWeek(cursor)} · ${a.d}.${a.m}.–${b.d}.${b.m}.${String(b.y).slice(2)}`;
  } else if (v === 'month') { const p = C.parseYmd(cursor); t = `${C.MONTHS[p.m - 1]} ${p.y}`; }
  else t = cursor.slice(0, 4);
  $('#title').innerHTML = t;
  for (const b of $$('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  for (const b of $$('[data-filter]')) b.setAttribute('aria-pressed', String(b.dataset.filter === settings.filter));
  const isToday = ((v === 'day' || v === 'now') && cursor === C.berlinNow().date);
  $('#today').disabled = false;
  $('#today').style.opacity = isToday ? .6 : 1;
}

function renderStatus() { $('#status').innerHTML = Sync.statusHtml(); }
$('#status').addEventListener('click', (e) => { if (e.target.closest('[data-action="menu-login"]')) openMenu(); });

// Zeitraster für Tag und Woche
function renderGrid(days, effs) {
  const now = C.berlinNow();
  const single = days.length === 1;
  const mobileWeek = !single && !desk.matches;
  const models = days.map((d) => C.buildDay(null, d, dayOpts(effs)));
  let head = `<div class="gtop"><div class="ghead" style="--days:${days.length}"><div class="corner"></div>`;
  for (const m of models) {
    const p = C.parseYmd(m.date);
    const today = m.date === now.date ? ' today' : '';
    head += single
      ? `<div class="dayhead single${today}" data-date="${m.date}"><span class="dn">${esc(m.weekday)}</span><span class="dd">${p.d}.</span>${holidaysHtml(m.holidays)}</div>`
      : `<div class="dayhead${today}" data-date="${m.date}" role="button" tabindex="0" aria-label="${esc(fmtDateLong(m.date))} öffnen"><div class="dn">${C.WEEKDAYS_SHORT[C.weekday(m.date) - 1]}</div><div class="dd">${p.d}</div>${holidaysHtml(m.holidays)}</div>`;
  }
  head += '</div>';
  // Ganztägig + Aufgaben ohne Block und ohne Uhrzeit
  let allday = `<div class="allday" style="--days:${days.length}"><div class="corner">ganzt.</div>`;
  for (const m of models) {
    allday += `<div class="cell" data-date="${m.date}">`;
    for (const b of m.allDayBlocks) allday += `<div class="chip ${b.cat}" data-k="${reg(b)}" data-open="block" title="${esc(b.title)}">${b.source === 'google' ? '<span class="gicon">☁ </span>' : ''}${esc(b.title)}</div>`;
    for (const t of m.looseTasks.filter((t) => t.startMin == null || t.allDay)) allday += taskChip(t);
    allday += '</div>';
  }
  allday += '</div></div>';
  // Raster
  let body = `<div class="gbody" style="--days:${days.length}"><div class="hours">`;
  for (let h = 0; h < 24; h++) body += `<div>${String(h).padStart(2, '0')}:00</div>`;
  body += '</div>';
  for (const m of models) {
    const free = m.holidays.some((h) => h.kind === 'free');
    body += `<div class="daycol${m.date === now.date ? ' today' : ''}${free ? ' holiday-free' : ''}" data-date="${m.date}">`;
    for (const o of m.overlaps) body += `<div class="overband" style="top:calc(${o.from / 60} * var(--hh));height:calc(${(o.to - o.from) / 60} * var(--hh))" title="Überschneidung: ${esc(o.aTitle)} / ${esc(o.bTitle)}"></div>`;
    for (const b of m.blocks) body += blockHtml(b, single);
    // Aufgaben mit Uhrzeit ohne passenden Block → eigene kleine Karte
    const timed = m.looseTasks.filter((t) => t.startMin != null && !t.allDay);
    const stack = new Map();
    for (const t of timed) {
      const n = stack.get(t.startMin) || 0; stack.set(t.startMin, n + 1);
      body += `<div class="taskcard ${t.cat}" style="top:calc(${t.startMin / 60} * var(--hh) + ${n * 32}px);left:3px;right:3px">${taskLi(t, 'div')}</div>`;
    }
    if (m.date === now.date) body += `<div class="nowline" style="top:calc(${now.minutes / 60} * var(--hh))"></div>`;
    body += '</div>';
  }
  body += '</div>';
  return `<div class="grid ${single ? 'day' : 'week'}${mobileWeek ? ' mobile' : ''}" style="--days:${days.length}">${head}${allday}${body}</div>`;
}

function blockHtml(b, single) {
  const k = reg(b);
  const hh = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 52;
  const hhEff = (single && !desk.matches) ? 64 : hh;
  const heightPx = Math.max(20, (b.endMin - b.startMin) / 60 * hhEff);
  const { col, cols } = b.layout || { col: 0, cols: 1 };
  const style = `top:calc(${b.startMin / 60} * var(--hh));height:calc(${Math.max(b.endMin - b.startMin, 20) / 60} * var(--hh) - 2px);left:calc(${col} / ${cols} * 100% + 2px);width:calc(100% / ${cols} - 4px)`;
  const cls = `block ${b.cat}${b.overlap ? ' overlap' : ''}`;
  const g = b.source === 'google' ? '<span class="gicon" title="Aus iCloud-Kalender">☁ </span>' : '';
  const label = `${b.title}, ${fmtTimeRange(b)}${b.tasks.length ? `, ${b.tasks.length} Aufgaben` : ''}`;
  const ovIcon = b.overlap ? `<span class="ovi" title="Überschneidung mit ${esc(b.overlapWith.join(', '))}">⚠</span>` : '';
  if (heightPx < 30) {
    return `<div class="${cls}" style="${style}" data-k="${k}" data-open="block" role="button" tabindex="0" aria-label="${esc(label)}"><div class="bh"><span class="bt">${ovIcon}${g}${esc(b.title)}</span><span class="bm">${esc(fmtTimeRange(b))}${b.tasks.length ? ` · ☐ ${b.tasks.filter((t) => !t.done).length}` : ''}</span></div></div>`;
  }
  const lineH = desk.matches ? 20 : 27;
  const roomy = heightPx >= 96;
  const headerH = roomy ? (desk.matches ? 34 : 38) + (b.overlap ? 15 : 0) : (desk.matches ? 20 : 22);
  const fit = Math.floor((heightPx - headerH - 8) / lineH);
  let tasksHtml = '';
  let meta = esc(fmtTimeRange(b));
  let count = '';
  if (b.tasks.length) {
    if (fit < 1) count = ` · ☐ ${b.tasks.filter((t) => !t.done).length}/${b.tasks.length}`;
    else {
      const show = fit >= b.tasks.length ? b.tasks.length : fit - 1;
      tasksHtml = `<ul class="tasks">${b.tasks.slice(0, show).map((t) => taskLi(t)).join('')}</ul>`;
      if (show < b.tasks.length) tasksHtml += `<div class="more">+ ${b.tasks.length - show} weitere Aufgabe${b.tasks.length - show > 1 ? 'n' : ''}</div>`;
    }
  }
  const head = roomy
    ? `<div class="bt">${g}${esc(b.title)}</div><div class="bm">${meta}${count}</div>${b.overlap ? `<div class="ov">⚠ Überschneidung mit ${esc(b.overlapWith.join(', '))}</div>` : ''}`
    : `<div class="bh"><span class="bt">${ovIcon}${g}${esc(b.title)}</span><span class="bm">${meta}${count}</span></div>`;
  return `<div class="${cls}" style="${style}" data-k="${k}" data-open="block" role="button" tabindex="0" aria-label="${esc(label)}">${head}${tasksHtml}</div>`;
}

const rem = (t) => (t.source === 'reminder' ? '<span class="gicon">☁ </span>' : '');
function taskLi(t, tag = 'li') {
  const k = reg(t);
  const time = t.start && !t.allDay ? `<span class="tm">${esc(t.start)}</span>` : '';
  return `<${tag} class="task${t.source === 'dup' ? ' dup' : ''}${t.done ? ' done' : ''}${time ? '' : ' notime'}" data-k="${k}"><input type="checkbox" class="check" data-k="${k}" ${t.done ? 'checked' : ''}${t.source === 'reminder' ? ' disabled title="Bitte in der Erinnerungen-App abhaken"' : ''} aria-label="${esc(t.title)} erledigt"><span class="tt" data-open="task" data-k="${k}" title="${esc(t.title)}">${rem(t)}${esc(t.title)}</span>${time}</${tag}>`;
}
function taskChip(t) {
  const k = reg(t);
  return `<div class="chip task ${t.cat}${t.done ? ' done' : ''}" data-k="${k}"><input type="checkbox" class="check" data-k="${k}" ${t.done ? 'checked' : ''}${t.source === 'reminder' ? ' disabled title="Bitte in der Erinnerungen-App abhaken"' : ''} aria-label="${esc(t.title)} erledigt"><span class="tt" data-open="task" data-k="${k}" style="overflow:hidden;text-overflow:ellipsis">${rem(t)}${esc(t.title)}</span></div>`;
}

// ───────────── Überblick: der Tag als 24-Stunden-Ring, Mittag oben, Mitternacht unten ─────────────
const RING = 118, MID = 160;
const polar = (min, r) => { const a = (min / 1440) * 2 * Math.PI + Math.PI / 2; return [MID + r * Math.cos(a), MID + r * Math.sin(a)]; };
const xy = (min, r) => polar(min, r).map((n) => n.toFixed(2)).join(' ');
function arc(a, b, r) {
  if (b - a >= 1440) return `M${xy(0, r)}A${r} ${r} 0 1 1 ${xy(720, r)}A${r} ${r} 0 1 1 ${xy(0, r)}`;
  return `M${xy(a, r)}A${r} ${r} 0 ${b - a > 720 ? 1 : 0} 1 ${xy(b, r)}`;
}
function ringHtml(day, now) {
  const live = day.date === now.date;
  let s = `<svg class="ring" viewBox="0 0 320 320" role="group" aria-label="Tagesring für ${esc(fmtDateLong(day.date))}"><circle class="track" cx="${MID}" cy="${MID}" r="${RING}"/>`;
  for (let h = 0; h < 24; h++) s += `<path class="tick${h % 6 ? '' : ' big'}" d="M${xy(h * 60, 136)}L${xy(h * 60, h % 6 ? 140 : 143)}"/>`;
  for (const h of [0, 6, 12, 18]) { const [x, y] = polar(h * 60, 152); s += `<text class="hr" x="${x.toFixed(1)}" y="${y.toFixed(1)}">${h}</text>`; }
  for (const b of [...day.blocks].sort((x, y) => (y.endMin - y.startMin) - (x.endMin - x.startMin))) {
    const { col, cols } = b.layout || { col: 0, cols: 1 };
    const wide = 22 / cols, rad = RING + 11 - wide * (col + .5), pad = Math.min(3, (b.endMin - b.startMin) / 4);
    s += `<path class="arc ${b.cat}${live && b.endMin <= now.minutes ? ' past' : ''}${live && b.startMin <= now.minutes && now.minutes < b.endMin ? ' on' : ''}" style="stroke-width:${(wide - (cols > 1 ? 1.5 : 0)).toFixed(1)}" d="${arc(b.startMin + pad, Math.max(b.endMin, b.startMin + 12) - pad, rad)}" data-k="${reg(b)}" data-open="block" role="button" tabindex="0" aria-label="${esc(`${b.title}, ${fmtTimeRange(b)}`)}"><title>${esc(`${b.title}, ${fmtTimeRange(b)}`)}</title></path>`;
  }
  if (live) { const [x, y] = polar(now.minutes, RING); s += `<path class="hand" d="M${xy(now.minutes, 96)}L${xy(now.minutes, 133)}"/><circle class="tip" cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="5"/>`; }
  return s + '</svg>';
}
function ringCenter(day, now) {
  if (day.date !== now.date) {
    const min = Object.values(P.minutesByCat(day)).reduce((a, b) => a + b, 0), p = C.parseYmd(day.date);
    return `<div class="clock">${p.d}.${p.m}.</div><div class="what">${esc(day.weekday)}</div><div class="sub">${min ? `${P.fmtDur(min)} verplant` : 'Noch nichts geplant'}</div>`;
  }
  const { current, next } = P.nowAndNext(day, now.minutes);
  const clock = `<div class="clock">${esc(now.time)}</div>`;
  if (current) return `${clock}<div class="what">${esc(current.title)}</div><div class="sub">${current.continues ? 'läuft bis morgen' : `noch ${P.fmtDur(current.endMin - now.minutes)}`}</div>`;
  if (next) return `${clock}<div class="what">Frei</div><div class="sub">bis ${esc(next.start)}, noch ${P.fmtDur(next.startMin - now.minutes)}</div>`;
  if (day.allDayBlocks.length) return `${clock}<div class="what">${esc(day.allDayBlocks[0].title)}</div><div class="sub">ganztägig${day.allDayBlocks.length > 1 ? `, und ${day.allDayBlocks.length - 1} weitere` : ''}</div>`;
  return `${clock}<div class="what">Frei</div><div class="sub">heute steht nichts mehr an</div>`;
}
function agendaRow(b, day) {
  return `<button class="ag ${b.cat}" data-k="${reg(b)}" data-open="${b.kind === 'task' ? 'task' : 'block'}"><span class="at">${b.allDay ? 'ganzt.' : esc(b.start || '')}</span><span class="an">${esc(b.title)}</span>${day ? `<span class="ad">${esc(day)}</span>` : b.allDay || !b.end ? '' : `<span class="ad">bis ${esc(b.end)}</span>`}</button>`;
}
function renderNow(effs) {
  const now = C.berlinNow(), live = cursor === now.date;
  const day = C.buildDay(null, cursor, dayOpts(effs));
  const box = (title, html, cls = '') => `<section class="panel ${cls}"><h3>${title}</h3>${html}</section>`;
  const rest = day.blocks.filter((b) => !live || b.endMin > now.minutes);
  let html = `<div class="over"><div class="dial"><div class="ringbox">${ringHtml(day, now)}<div class="center">${ringCenter(day, now)}</div></div>`;
  if (day.allDayBlocks.length) html += `<div class="allchips">${day.allDayBlocks.map((b) => `<button class="chip ${b.cat}" data-k="${reg(b)}" data-open="block">${esc(b.title)}</button>`).join('')}</div>`;
  html += '</div><div class="panels">';

  if (live) {
    // Überschneidungen der nächsten zwei Wochen, unabhängig vom Filter
    const clash = P.conflicts(effs, now.date, now.minutes, { state: settings.state });
    if (clash.length) html += box('Überschneidungen', `<div class="rows">${clash.slice(0, 3).map((x) => `<button class="clash" data-goto="${x.date}"><b>${esc(x.a)}</b> und <b>${esc(x.b)}</b><small>${x.date === now.date ? 'heute' : esc(fmtDateShort(x.date))}, ${C.fromMin(x.from)}–${C.fromMin(x.to)}${x.more ? `, danach noch ${x.more}-mal` : ''}</small></button>`).join('')}</div>${clash.length > 3 ? `<p class="muted">und ${clash.length - 3} weitere in den nächsten zwei Wochen</p>` : ''}`, 'warn');
    // Countdown
    const pins = P.countdowns(effs, now.date, { state: settings.state }).filter(({ o }) => settings.filter === 'alle' || o.cat === settings.filter);
    if (pins.length) html += box('Countdown', `<div class="counts">${pins.slice(0, 6).map(({ o, days }) => `<button class="count ${o.cat}" data-goto="${o.date}" aria-label="${esc(`${o.title}, ${days ? `noch ${days} Tage` : 'heute'}`)}"><b>${days || 'Heute'}</b><span>${days ? (days === 1 ? 'Tag' : 'Tage') : ''}</span><em>${esc(o.title)}</em><small>${esc(fmtDateShort(o.date))}${o.start ? `, ${esc(o.start)}` : ''}</small></button>`).join('')}</div>${pins.length > 6 ? `<p class="muted">und ${pins.length - 6} weitere</p>` : ''}`);
  }

  // Liegengebliebenes
  const late = live ? P.overdueTasks(effs, now.date).filter((t) => settings.filter === 'alle' || t.cat === settings.filter) : [];
  if (late.length) html += box('Liegen geblieben', `<div class="rows">${late.slice(0, 5).map((t) => { const o = C.makeOccurrence(t, t.date), k = reg({ ...o, segDate: o.date }); return `<div class="late ${t.cat}"><input type="checkbox" class="check" data-k="${k}" aria-label="${esc(t.title)} erledigt"><button class="lt" data-k="${k}" data-open="task">${esc(t.title)}<small>${esc(fmtDateShort(t.date))}</small></button><button class="mini-btn" data-move="${esc(t.id)}">Auf heute</button></div>`; }).join('')}</div>${late.length > 5 ? `<p class="muted">und ${late.length - 5} weitere</p>` : ''}`);

  // Aufgaben
  const tasks = [...day.blocks.flatMap((b) => b.tasks), ...day.looseTasks];
  const open = tasks.filter((t) => !t.done).length;
  html += box(live ? 'Aufgaben heute' : 'Aufgaben', tasks.length ? `<ul class="tasks todaylist">${tasks.map((t) => taskLi(t).replace('class="task', `class="task ${t.cat}`)).join('')}</ul>${open ? '' : '<p class="muted">Alles erledigt.</p>'}` : '<p class="empty">Keine Aufgaben. Über + kannst du eine anlegen.</p>');

  // Ablauf und freie Zeit
  const slots = P.freeSlots(day, { from: live ? Math.max(8 * 60, Math.ceil(now.minutes / 15) * 15) : 8 * 60 });
  html += box(live ? 'Heute noch' : 'Ablauf', `<div class="rows">${rest.length ? rest.map((b) => agendaRow(b)).join('') : '<p class="empty">Keine Termine mit Uhrzeit.</p>'}</div>${slots.length ? `<div class="freeslots"><span class="muted">Freie Zeit:</span>${slots.map(([a, b]) => `<button class="mini-btn" data-free="${a}-${b}">${C.fromMin(a)}–${C.fromMin(b)}</button>`).join('')}</div>` : ''}`);

  // Die nächsten Tage
  const soon = [];
  for (let i = 1; i <= 14 && soon.length < 6; i++) {
    const d = C.addDays(cursor, i), m = C.buildDay(null, d, dayOpts(effs));
    for (const b of [...m.allDayBlocks.filter((x) => x.date === d), ...m.blocks.filter((x) => !x.continued)]) if (soon.length < 6) soon.push(agendaRow(b, i === 1 && live ? 'morgen' : fmtDateShort(d)));
  }
  html += box('Demnächst', `<div class="rows">${soon.join('') || '<p class="empty">In den nächsten zwei Wochen ist nichts geplant.</p>'}</div>`);

  // Wochenbilanz
  const week = weekDays(cursor).map((d) => ({ d, m: P.minutesByCat(C.buildDay(null, d, dayOpts(effs))) }));
  const sum = (c) => week.reduce((n, x) => n + x.m[c], 0);
  const top = Math.max(480, ...week.map((x) => C.CATS.reduce((n, c) => n + x.m[c], 0)));
  html += box(`Woche ${C.isoWeek(cursor)}`, `<div class="bars" aria-hidden="true">${week.map((x) => `<button class="bar${x.d === cursor ? ' sel' : ''}" data-day="${x.d}" tabindex="-1"><span class="col">${C.CATS.map((c) => (x.m[c] ? `<i class="${c}" style="height:${(x.m[c] / top * 100).toFixed(1)}%"></i>` : '')).join('')}</span>${C.WEEKDAYS_SHORT[C.weekday(x.d) - 1]}</button>`).join('')}</div><div class="sums">${C.CATS.map((c) => `<span class="${c}"><b>${esc((sum(c) / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 }))} Std.</b> ${C.CAT_NAMES[c]}</span>`).join('')}</div>`, 'week');
  return html + '</div></div>';
}
function moveToToday(id) {
  const row = S.get(id); if (!row) return;
  const old = row.data;
  S.put(id, { ...old, date: C.berlinNow().date }, { deleted: row.deleted });
  toast(`„${old.title}“ steht jetzt bei heute.`, 'Rückgängig', () => { const cur = S.get(id); if (cur) S.put(id, { ...cur.data, date: old.date }, { deleted: cur.deleted }); });
}

// Suche
let hits = [];
function openSearch() { $('#sr-q').value = ''; renderHits(); $('#search').showModal(); setTimeout(() => $('#sr-q').focus(), 50); }
function renderHits() {
  const q = $('#sr-q').value, today = C.berlinNow().date;
  hits = P.searchEntries(effsNow(), q, today, { state: settings.state });
  if (!q.trim()) { $('#sr-list').innerHTML = '<p class="empty">Durchsucht Titel, Notizen und Orte.</p>'; return; }
  if (!hits.length) { $('#sr-list').innerHTML = `<p class="empty">Nichts gefunden für „${esc(q.trim())}“.</p>`; return; }
  let past = false, html = '<div class="rows">';
  hits.forEach((h, i) => {
    if (h.date < today && !past) { past = true; html += '</div><h3 class="sr-past">Vergangen</h3><div class="rows">'; }
    html += `<button class="ag ${h.e.cat}" data-hit="${i}"><span class="at">${h.e.allDay ? 'ganzt.' : esc(h.e.start || (h.e.kind === 'task' ? 'Aufg.' : ''))}</span><span class="an">${esc(h.e.title)}${h.more ? `<small>und ${h.more} weitere</small>` : ''}</span><span class="ad">${esc(fmtDateShort(h.date))}${h.date.slice(0, 4) !== today.slice(0, 4) ? ` ${h.date.slice(0, 4)}` : ''}</span></button>`;
  });
  $('#sr-list').innerHTML = html + '</div>';
}
$('#sr-q').addEventListener('input', renderHits);
$('#sr-list').addEventListener('click', (e) => { const b = e.target.closest('[data-hit]'); if (b) { $('#search').close(); setView('day', hits[+b.dataset.hit].date); } });
$('#sr-q').addEventListener('keydown', (e) => { if (e.key === 'Enter' && hits[0]) { e.preventDefault(); $('#search').close(); setView('day', hits[0].date); } });

// Monat
function renderMonth(effs) {
  const now = C.berlinNow().date;
  const first = cursor.slice(0, 7) + '-01';
  const p = C.parseYmd(first);
  const last = C.ymd(p.y, p.m, C.daysInMonth(p.y, p.m));
  let d = C.startOfWeek(first);
  const max = desk.matches ? 5 : 3;
  const nWeeks = Math.ceil((C.diffDays(C.startOfWeek(first), last) + 1) / 7);
  let html = `<div class="month" style="grid-template-rows:auto repeat(${nWeeks}, minmax(92px, 1fr))"><div class="mhead">${C.WEEKDAYS_SHORT.map((w) => `<div>${w}</div>`).join('')}</div>`;
  while (d <= last) {
    html += '<div class="mweek">';
    for (let i = 0; i < 7; i++, d = C.addDays(d, 1)) {
      const m = C.buildDay(null, d, dayOpts(effs));
      const free = m.holidays.some((h) => h.kind === 'free');
      const items = [];
      for (const b of m.allDayBlocks) items.push(`<div class="mitem ${b.cat}" title="${esc(b.title)}">${esc(b.title)}</div>`);
      for (const b of m.blocks) items.push(`<div class="mitem ${b.cat}" title="${esc(b.start + ' ' + b.title)}">${b.continued || !desk.matches ? '' : esc(b.start) + ' '}${esc(b.title)}</div>`);
      const tasks = [...m.blocks.flatMap((b) => b.tasks), ...m.looseTasks];
      for (const t of tasks) items.push(`<div class="mitem task ${t.cat}${t.done ? ' done' : ''}" title="${esc(t.title)}">☐ ${esc(t.title)}</div>`);
      const more = items.length > max ? `<div class="mmore">+${items.length - max + 1} mehr</div>` : '';
      const shown = items.length > max ? items.slice(0, max - 1) : items;
      html += `<div class="mcell${d.slice(0, 7) !== first.slice(0, 7) ? ' out' : ''}${d === now ? ' today' : ''}${free ? ' hfree' : ''}" data-goto="${d}" role="button" tabindex="0" aria-label="${esc(fmtDateLong(d))}"><span class="num">${C.parseYmd(d).d}</span>${holidaysHtml(m.holidays)}${shown.join('')}${more}</div>`;
    }
    html += '</div>';
  }
  return html + '</div>';
}

// Jahr
function renderYear(effs) {
  const y = +cursor.slice(0, 4);
  const now = C.berlinNow().date;
  let html = '<div class="year">';
  html += `<div class="ylegend"><span><i style="background:var(--hol-free)"></i>Feiertag in ${esc(C.STATES[settings.state])}</span><span><i style="background:var(--hol-other)"></i>nur in anderen Ländern</span><span><i style="background:var(--hol-none)"></i>kein gesetzl. Feiertag</span>${C.CATS.map((c) => `<span><i style="background:var(--${c})"></i>${C.CAT_NAMES[c]}</span>`).join('')}</div>`;
  for (let mo = 1; mo <= 12; mo++) {
    const first = C.ymd(y, mo, 1);
    html += `<div class="ymonth"><h3 data-gomonth="${first}" role="button" tabindex="0">${C.MONTHS[mo - 1]}</h3><div class="ygrid">${C.WEEKDAYS_SHORT.map((w) => `<div class="wd">${w[0]}</div>`).join('')}`;
    for (let i = 1; i < C.weekday(first); i++) html += '<div></div>';
    const hols = [];
    for (let d = 1; d <= C.daysInMonth(y, mo); d++) {
      const s = C.ymd(y, mo, d);
      const m = C.buildDay(null, s, dayOpts(effs));
      const cats = new Set();
      const titles = [];
      for (const b of [...m.allDayBlocks, ...m.blocks]) { cats.add(b.cat); titles.push(b.title); }
      for (const t of [...m.blocks.flatMap((b) => b.tasks), ...m.looseTasks]) { cats.add(t.cat); titles.push('☐ ' + t.title); }
      const h = m.holidays[0];
      if (m.holidays.length) hols.push(...m.holidays.map((x) => ({ d, ...x })));
      const hc = h ? ({ free: ' hfree', other: ' hother', none: ' hnone' })[h.kind] : '';
      const tip = [...m.holidays.map(holTitle), ...titles.slice(0, 6)].join('\n');
      html += `<div class="yday${s === now ? ' today' : ''}${hc}" data-goto="${s}" title="${esc(fmtDateShort(s) + (tip ? '\n' + tip : ''))}" role="button" tabindex="0">${d}<div class="dots">${[...cats].sort().map((c) => `<span class="dot ${c}"></span>`).join('')}</div></div>`;
    }
    html += '</div>';
    if (hols.length) html += `<div style="margin-top:6px;display:flex;flex-direction:column;gap:1px">${hols.map((x) => `<span class="hol ${x.kind}" title="${esc(holTitle(x))}">${x.d}. ${esc(C.holidayLabel(x))}</span>`).join('')}</div>`;
    html += '</div>';
  }
  return html + '</div>';
}

// Seitenleiste (Mac)
function renderSidebar(effs) {
  const sb = $('#sidebar');
  const now = C.berlinNow().date;
  const p = C.parseYmd(miniCursor);
  let html = `<section><div class="mini-head"><button data-mini="-1" aria-label="Voriger Monat">‹</button><b>${C.MONTHS[p.m - 1]} ${p.y}</b><button data-mini="1" aria-label="Nächster Monat">›</button></div><div class="mini">${C.WEEKDAYS_SHORT.map((w) => `<div class="wd">${w}</div>`).join('')}`;
  let d = C.startOfWeek(miniCursor);
  const last = C.ymd(p.y, p.m, C.daysInMonth(p.y, p.m));
  const end = C.addDays(C.startOfWeek(last), 6);
  for (; d <= end; d = C.addDays(d, 1)) {
    const m = C.buildDay(null, d, dayOpts(effs));
    const has = m.blocks.length + m.allDayBlocks.length + m.looseTasks.length > 0;
    const free = m.holidays.some((h) => h.kind === 'free');
    html += `<button data-goto="${d}" class="${d.slice(0, 7) !== miniCursor.slice(0, 7) ? 'out' : ''}${d === now ? ' today' : ''}${d === cursor ? ' sel' : ''}${free ? ' hfree' : ''}" title="${esc(m.holidays.map(holTitle).join('\n'))}">${C.parseYmd(d).d}${has ? '<span class="mdot"></span>' : ''}</button>`;
  }
  html += '</div></section>';
  if (settings.view === 'now') { sb.innerHTML = html; return; } // Aufgaben stehen schon im Überblick
  const tm = C.buildDay(null, now, dayOpts(effs));
  const tasks = [...tm.blocks.flatMap((b) => b.tasks.map((t) => ({ t, in: b.title }))), ...tm.looseTasks.map((t) => ({ t, in: null }))];
  html += `<section><h4>Aufgaben heute</h4>${holidaysHtml(tm.holidays)}<div class="todaylist">`;
  if (!tasks.length) html += '<div class="empty">Keine Aufgaben für heute.</div>';
  for (const { t, in: inside } of tasks) {
    const k = reg(t);
    html += `<div class="task ${t.cat}${t.done ? ' done' : ''}${t.start ? '' : ' notime'}"><input type="checkbox" class="check" data-k="${k}" ${t.done ? 'checked' : ''}${t.source === 'reminder' ? ' disabled title="Bitte in der Erinnerungen-App abhaken"' : ''} aria-label="${esc(t.title)} erledigt"><span class="tt" data-open="task" data-k="${k}" style="white-space:normal">${esc(t.title)}${inside ? `<span class="in">in ${esc(inside)}</span>` : ''}</span>${t.start ? `<span class="tm">${esc(t.start)}</span>` : ''}</div>`;
  }
  html += '</div></section>';
  sb.innerHTML = html;
}

function scrollToNow() {
  const now = C.berlinNow();
  if (settings.view === 'day' || settings.view === 'week') {
    const col = $(`.daycol[data-date="${now.date}"]`) || $('.daycol');
    if (!col) return;
    const hh = col.offsetHeight / 24;
    const target = (col.dataset.date === now.date ? now.minutes : 7 * 60) / 60 * hh;
    const headH = $('.gtop').offsetHeight;
    view.scrollTop = Math.max(0, $('.gbody').offsetTop + target - headH - view.clientHeight * 0.3);
    if (settings.view === 'week' && !desk.matches && col.dataset.date === now.date) view.scrollLeft = Math.max(0, col.offsetLeft - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gutter')));
    else view.scrollLeft = 0;
  } else if (settings.view === 'year') {
    const el = $(`.yday[data-goto="${now.date}"]`);
    view.scrollTop = el ? Math.max(0, el.closest('.ymonth').offsetTop - 12) : 0;
  } else view.scrollTop = 0;
}

function tickNow() {
  const now = C.berlinNow();
  if (now.date !== lastToday) { lastToday = now.date; render(); return; }
  if (settings.view === 'now' && cursor === now.date) { render(); return; }
  for (const l of $$('.nowline')) l.style.top = `calc(${now.minutes / 60} * var(--hh))`;
}

// ───────────── Navigation ─────────────
function go(delta) {
  const v = settings.view;
  if (v === 'day' || v === 'now') cursor = C.addDays(cursor, delta);
  else if (v === 'week') cursor = C.addDays(cursor, 7 * delta);
  else if (v === 'month') cursor = C.addMonths(cursor.slice(0, 7) + '-01', delta);
  else cursor = C.addMonths(cursor, 12 * delta);
  miniCursor = cursor.slice(0, 7) + '-01';
  jumpToNow = true;
  render();
}
function setView(v, date) {
  settings.view = v; saveSettings();
  if (date) { cursor = date; miniCursor = cursor.slice(0, 7) + '-01'; }
  jumpToNow = true;
  render();
}
function goToday() { cursor = C.berlinNow().date; miniCursor = cursor.slice(0, 7) + '-01'; jumpToNow = true; render(); }

$('#prev').addEventListener('click', () => go(-1));
$('#next').addEventListener('click', () => go(1));
$('#today').addEventListener('click', goToday);
for (const b of $$('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
for (const b of $$('[data-filter]')) b.addEventListener('click', () => { settings.filter = b.dataset.filter; saveSettings(); render(); });
for (const b of $$('[data-action="menu"]')) b.addEventListener('click', openMenu);
for (const b of $$('[data-action="search"]')) b.addEventListener('click', openSearch);
$('#add').addEventListener('click', () => openNew({}));

// Wischen blättert (Überblick, Tag, Monat). Die Woche und das Jahr scrollen selbst.
let touch = null;
view.addEventListener('touchstart', (e) => { const t = e.touches[0]; touch = e.touches.length === 1 && ['now', 'day', 'month'].includes(settings.view) && t.clientX > 24 && t.clientX < innerWidth - 24 ? { x: t.clientX, y: t.clientY, at: Date.now() } : null; }, { passive: true });
view.addEventListener('touchmove', (e) => { if (e.touches.length > 1) touch = null; }, { passive: true });
view.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
view.addEventListener('touchend', (e) => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y, quick = Date.now() - touch.at < 600;
  touch = null;
  if (quick && Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(dx < 0 ? 1 : -1);
}, { passive: true });

// Klicks im Inhalt (Delegation)
function onContentClick(e) {
  const chk = e.target.closest('.check');
  if (chk) { e.stopPropagation(); const seg = segIndex.get(chk.dataset.k); if (seg) toggleDone(seg, chk.checked); return; }
  const mini = e.target.closest('[data-mini]');
  if (mini) { miniCursor = C.addMonths(miniCursor, +mini.dataset.mini); render(); return; }
  const mv = e.target.closest('[data-move]');
  if (mv) { moveToToday(mv.dataset.move); return; }
  const free = e.target.closest('[data-free]');
  if (free) { const [a, b] = free.dataset.free.split('-').map(Number); openNew({ date: cursor, start: C.fromMin(a), end: C.fromMin(Math.min(b, a + 60)) }); return; }
  const goto = e.target.closest('[data-goto]');
  if (goto) { setView('day', goto.dataset.goto); return; }
  const dy = e.target.closest('[data-day]');
  if (dy) { cursor = dy.dataset.day; render(); return; }
  const gm = e.target.closest('[data-gomonth]');
  if (gm) { setView('month', gm.dataset.gomonth); return; }
  const open = e.target.closest('[data-open]');
  if (open) {
    const seg = segIndex.get(open.dataset.k);
    if (!seg) return;
    if (open.dataset.open === 'task') openEditor(seg); else openDetails(seg);
    return;
  }
  const dh = e.target.closest('.dayhead[data-date]');
  if (dh && settings.view === 'week') { setView('day', dh.dataset.date); return; }
  const col = e.target.closest('.daycol');
  if (col && e.target === col) {
    const rect = col.getBoundingClientRect();
    const min = Math.max(0, Math.min(1425, Math.floor(((e.clientY - rect.top) / rect.height) * 1440 / 15) * 15));
    openNew({ date: col.dataset.date, start: C.fromMin(min), end: C.fromMin(Math.min(1440, min + 60)).replace('24:00', '23:59') });
  }
  const cell = e.target.closest('.allday .cell');
  if (cell && e.target === cell) openNew({ date: cell.dataset.date, allDay: true });
}
view.addEventListener('click', onContentClick);
$('#sidebar').addEventListener('click', onContentClick);
view.addEventListener('keydown', (e) => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]')) { e.preventDefault(); e.target.click(); }
});

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === 'ArrowLeft') go(-1);
  else if (key === 'ArrowRight') go(1);
  else if (key === 't' || key === 'h') goToday();
  else if (key === 'n' || key === '+') openNew({});
  else if (key === '/' || key === 's') { e.preventDefault(); openSearch(); }
  else if (key === '0' || key === 'u') setView('now');
  else if (key === '1' || key === 'd') setView('day');
  else if (key === '2' || key === 'w') setView('week');
  else if (key === '3' || key === 'm') setView('month');
  else if (key === '4' || key === 'j' || key === 'y') setView('year');
});

// ───────────── Abhaken ─────────────
function toggleDone(seg, done) {
  const rowId = seg.parentId || seg.id;
  const row = S.get(rowId);
  try {
    const data = C.applyDone(row, seg.id, seg.occDate, done);
    S.put(rowId, data, { deleted: row.deleted });
  } catch (err) { toast(err.message); render(); }
}

// ───────────── Details (Block) ─────────────
let detailsSeg = null;
function openDetails(seg) {
  detailsSeg = seg;
  const dlg = $('#details');
  $('#dt-title').textContent = seg.title;
  const tasks = seg.tasks || [];
  let html = `<div class="muted">${esc(fmtDateLong(seg.segDate || seg.date))} · ${esc(fmtTimeRange(seg))} · <b style="color:var(--${seg.cat})">${C.CAT_NAMES[seg.cat]}</b>${seg.recurring ? ' · wiederkehrend' : ''}</div>`;
  if (seg.overlap) html += `<div class="notice" style="border-color:var(--overlap);color:var(--overlap)">⚠ Überschneidet sich mit: ${esc(seg.overlapWith.join(', '))}</div>`;
  if (seg.source === 'google') html += `<div class="notice google">Aus dem iCloud-Kalender${seg.calendarName ? ` „${esc(seg.calendarName)}“` : ''}.</div>`;
  if (seg.description) html += `<div class="notice" style="white-space:pre-wrap">${esc(seg.description)}</div>`;
  if (seg.note) html += `<div class="notice" style="white-space:pre-wrap">${esc(seg.note)}</div>`;
  html += `<h4 style="margin:4px 0 0;font-size:13px;color:var(--muted)">Aufgaben</h4>`;
  html += tasks.length ? `<ul class="tasks todaylist" style="margin:0">${tasks.map((t) => taskLi(t)).join('')}</ul>` : '<div class="empty">Keine Aufgaben in diesem Block.</div>';
  detailSegs = new Map(tasks.map((t) => [reg(t), t]));
  $('#dt-body').innerHTML = html;
  $('#dt-foot').classList.remove('hidden');
  $('#dt-edit').classList.toggle('hidden', seg.kind !== 'block');
  $('#dt-addtask').classList.toggle('hidden', !!seg.allDay);
  dlg.showModal();
}
$('#dt-body').addEventListener('click', (e) => {
  const chk = e.target.closest('.check');
  if (chk) { const seg = detailSegs.get(chk.dataset.k); if (seg) { toggleDone(seg, chk.checked); chk.closest('.task').classList.toggle('done', chk.checked); } return; }
  const open = e.target.closest('[data-open="task"]');
  if (open) { const seg = detailSegs.get(open.dataset.k); $('#details').close(); if (seg) openEditor(seg); }
});
$('#dt-edit').addEventListener('click', () => { const s = detailsSeg; $('#details').close(); if (s) openEditor(s); });
$('#dt-addtask').addEventListener('click', () => {
  const b = detailsSeg; $('#details').close();
  if (!b) return;
  // Ohne Uhrzeit landet die Aufgabe im längsten Block der Kategorie – ist das dieser Block, keine Uhrzeit vorgeben
  const day = C.buildDay(null, b.segDate, { effs: effsNow(), filter: 'alle', state: settings.state });
  const longest = day.blocks.filter((x) => x.cat === b.cat).sort((x, y) => (y.endMin - y.startMin) - (x.endMin - x.startMin))[0];
  const start = longest && longest.key === b.key ? '' : C.fromMin(b.startMin);
  openNew({ kind: 'task', date: b.segDate, cat: b.cat, start });
});

/** Doppelt-Hinweis vollständig zeigen */
function openDupHint(seg) {
  detailsSeg = null;
  detailSegs = new Map([[reg(seg), seg]]);
  $('#dt-title').textContent = 'Doppelter Termin?';
  $('#dt-body').innerHTML = `<div style="line-height:1.5">${esc(seg.title)}</div>
    <div class="muted">Der iCloud-Termin ist deshalb nicht zusätzlich eingetragen. Der Hinweis verschwindet, wenn die Zeiten gleich sind, sich nicht mehr überschneiden oder du ihn abhakst.</div>
    <ul class="tasks todaylist" style="margin:0">${taskLi({ ...seg, title: 'Erledigt', start: null })}</ul>`;
  $('#dt-body [data-open]').removeAttribute('data-open');
  $('#dt-foot').classList.add('hidden');
  if (!$('#details').open) $('#details').showModal();
}

// ───────────── Editor ─────────────
const ed = {
  dlg: $('#editor'), form: $('#ed-form'), kind: 'block', cat: 'privat', wdays: [], seg: null, row: null, isNew: true,
};
const wdWrap = $('#ed-wdays');
wdWrap.innerHTML = C.WEEKDAYS_SHORT.map((w, i) => `<button type="button" data-wd="${i + 1}" aria-pressed="false">${w}</button>`).join('');
wdWrap.addEventListener('click', (e) => {
  const b = e.target.closest('[data-wd]'); if (!b) return;
  const n = +b.dataset.wd;
  ed.wdays = ed.wdays.includes(n) ? ed.wdays.filter((x) => x !== n) : [...ed.wdays, n].sort();
  syncEditorUi();
});
for (const b of $$('#ed-kind [data-kind]')) b.addEventListener('click', () => { ed.kind = b.dataset.kind; syncEditorUi(); });
for (const b of $$('#ed-cat [data-cat]')) b.addEventListener('click', () => { ed.cat = b.dataset.cat; syncEditorUi(); });
$('#ed-allday').addEventListener('change', syncEditorUi);
$('#ed-date').addEventListener('change', syncEditorUi);
$('#ed-freq').addEventListener('change', () => { if ($('#ed-freq').value === 'weekly' && !ed.wdays.length) ed.wdays = [C.weekday($('#ed-date').value || cursor)]; syncEditorUi(); });
for (const el of $$('[data-close]')) el.addEventListener('click', () => el.closest('dialog').close());
for (const d of $$('dialog')) d.addEventListener('close', () => $$('.toast', d).forEach((t) => document.body.appendChild(t)));
for (const d of $$('dialog')) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

// Schnelleingabe füllt das Formular darunter live aus; was sie nicht nennt, bleibt wie vorbelegt
let quickBase = null;
$('#ed-quick').addEventListener('focus', () => { if (!$('#ed-quick').value) quickBase = { date: $('#ed-date').value }; });
$('#ed-quick').addEventListener('input', () => {
  const text = $('#ed-quick').value;
  if (!text.trim()) return;
  const today = C.berlinNow().date, f = P.parseQuick(text, today);
  const named = f.date !== today || /heute/i.test(text);
  ed.kind = f.kind; ed.cat = f.cat; ed.wdays = f.repeat?.weekdays.slice() || [];
  $('#ed-name').value = f.title;
  $('#ed-date').value = named || f.repeat ? f.date : (quickBase?.date || f.date);
  $('#ed-allday').checked = f.allDay;
  $('#ed-start').value = f.start || '';
  $('#ed-end').value = f.end || '';
  $('#ed-freq').value = f.repeat?.freq || '';
  $('#ed-err').textContent = '';
  syncEditorUi();
});

function syncEditorUi() {
  const locked = ed.row && ed.row.google;
  for (const b of $$('#ed-kind [data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === ed.kind));
  for (const b of $$('#ed-cat [data-cat]')) b.setAttribute('aria-pressed', String(b.dataset.cat === ed.cat));
  for (const b of $$('#ed-wdays [data-wd]')) b.setAttribute('aria-pressed', String(ed.wdays.includes(+b.dataset.wd)));
  const allDay = $('#ed-allday').checked;
  const task = ed.kind === 'task';
  $('#ed-times').classList.toggle('hidden', allDay);
  $('#ed-end-wrap').classList.toggle('hidden', task);
  $('#ed-start-l').textContent = task ? 'Uhrzeit (optional)' : 'Start';
  $('#ed-times').style.gridTemplateColumns = task ? '1fr' : '';
  $('#ed-done-wrap').classList.toggle('hidden', !task || !!locked);
  const freq = $('#ed-freq').value;
  $('#ed-repeat-more').classList.toggle('hidden', !freq);
  $('#ed-iv-wrap').classList.toggle('hidden', !freq);
  $('#ed-wdays').classList.toggle('hidden', freq !== 'weekly');
  const unit = { daily: 'Tage', weekly: 'Wochen', monthly: 'Monate', yearly: 'Jahre' }[freq] || '';
  $('#ed-monthhint').classList.toggle('hidden', !(freq === 'monthly' && +$('#ed-date').value.slice(8) > 28));
  $('#ed-iv-wrap').firstChild.textContent = `Alle … ${unit} `;
  $('#ed-repeat-wrap').classList.toggle('hidden', !!locked);
  $('#ed-pin').closest('label').classList.toggle('hidden', ed.row?.google?.type === 'reminder');
  $('#ed-kind').classList.toggle('hidden', !!locked);
}

function openNew(preset) {
  const now = C.berlinNow();
  const date = preset.date || (['now', 'day', 'week'].includes(settings.view) ? (settings.view === 'week' && weekDays(cursor).includes(now.date) ? now.date : cursor) : (cursor.slice(0, 7) === now.date.slice(0, 7) ? now.date : cursor));
  let start = preset.start, end = preset.end;
  if (start === undefined) {
    const h = date === now.date ? Math.min(23, Math.floor(now.minutes / 60) + 1) : 9;
    start = C.fromMin(h * 60); end = C.fromMin(Math.min(23 * 60 + 59, h * 60 + 60));
  }
  ed.seg = null; ed.row = null; ed.isNew = true;
  ed.kind = preset.kind || 'block';
  ed.cat = preset.cat || (settings.filter === 'alle' ? 'privat' : settings.filter);
  ed.wdays = [];
  $('#ed-title').textContent = 'Neuer Eintrag';
  $('#ed-name').value = preset.title || '';
  $('#ed-quick').value = '';
  $('#ed-quick-wrap').classList.remove('hidden');
  $('#ed-date').value = date;
  $('#ed-allday').checked = !!preset.allDay;
  $('#ed-start').value = start || '';
  $('#ed-end').value = end || '';
  $('#ed-note').value = '';
  $('#ed-freq').value = '';
  $('#ed-interval').value = 1;
  $('#ed-until').value = '';
  $('#ed-skiphol').checked = false;
  $('#ed-done').checked = false;
  $('#ed-pin').checked = false;
  $('#ed-google').classList.add('hidden');
  $('#ed-hidden-wrap').classList.add('hidden');
  $('#ed-delete').classList.add('hidden');
  setLocked(false);
  $('#ed-err').textContent = '';
  syncEditorUi();
  ed.dlg.showModal();
  setTimeout(() => $('#ed-quick').focus(), 50);
}

function setLocked(locked) {
  for (const id of ['#ed-name', '#ed-date', '#ed-allday', '#ed-start', '#ed-end', '#ed-done']) $(id).disabled = locked;
}

function openEditor(seg) {
  const rowId = seg.parentId || seg.id;
  const row = S.get(rowId);
  if (!row) return;
  if (seg.source === 'dup') {
    openDupHint(seg);
    return;
  }
  $('#ed-quick-wrap').classList.add('hidden');
  ed.seg = seg; ed.row = JSON.parse(JSON.stringify(row)); ed.isNew = false; // Stand beim Öffnen
  const d = row.data || {};
  const google = row.google;
  ed.kind = seg.kind;
  ed.cat = seg.cat;
  const r = google ? null : d.repeat;
  ed.wdays = r && r.weekdays ? r.weekdays.slice() : [];
  $('#ed-title').textContent = google ? (google.type === 'reminder' ? 'Erinnerung' : 'iCloud-Termin') : (seg.kind === 'task' ? 'Aufgabe bearbeiten' : 'Block bearbeiten');
  $('#ed-name').value = seg.title;
  $('#ed-date').value = seg.date;
  $('#ed-allday').checked = !!seg.allDay;
  $('#ed-start').value = seg.start && seg.start !== '24:00' ? seg.start : (seg.start === '24:00' ? '23:59' : '');
  $('#ed-end').value = seg.end ? (seg.end === '24:00' ? '23:59' : seg.end) : '';
  $('#ed-note').value = seg.note || '';
  $('#ed-freq').value = r ? r.freq : '';
  $('#ed-interval').value = r ? (r.interval || 1) : 1;
  $('#ed-until').value = r && r.until ? r.until : '';
  $('#ed-skiphol').checked = !!(r && r.skipHolidays);
  $('#ed-done').checked = !!seg.done;
  $('#ed-pin').checked = !!d.pin;
  if (google) {
    const g = $('#ed-google');
    g.innerHTML = `${google.type === 'reminder' ? `Aus der Erinnerungsliste „${esc(google.calendarName || '')}“. <b>Bitte in der Erinnerungen-App ändern und abhaken.</b>` : 'Dieser Termin kommt aus dem iCloud-Kalender. <b>Titel und Zeiten bitte in der Kalender-App ändern.</b>'}${seg.description ? `<div class="muted" style="margin-top:6px;white-space:pre-wrap">${esc(seg.description)}</div>` : ''}<div class="muted" style="margin-top:6px">Hier änderbar: Kategorie, eigene Notiz${google.type === 'reminder' ? '' : ', Countdown'}, ausblenden.</div>`;
    g.classList.remove('hidden');
    $('#ed-hidden-wrap').classList.remove('hidden');
    $('#ed-hidden').checked = !!d.hidden;
  } else {
    $('#ed-google').classList.add('hidden');
    $('#ed-hidden-wrap').classList.add('hidden');
  }
  setLocked(!!google);
  $('#ed-delete').classList.remove('hidden');
  $('#ed-err').textContent = '';
  syncEditorUi();
  ed.dlg.showModal();
}

function readForm() {
  const kind = ed.kind;
  const allDay = $('#ed-allday').checked;
  const f = {
    kind, title: $('#ed-name').value.trim(), cat: ed.cat, date: $('#ed-date').value, allDay,
    start: allDay ? null : ($('#ed-start').value || null), end: allDay || kind === 'task' ? null : ($('#ed-end').value || null),
    note: $('#ed-note').value.trim(),
  };
  const freq = $('#ed-freq').value;
  f.repeat = freq ? {
    freq, interval: Math.max(1, Math.min(99, parseInt($('#ed-interval').value, 10) || 1)),
    weekdays: freq === 'weekly' ? (ed.wdays.length ? ed.wdays.slice() : [C.weekday(f.date)]) : [],
    until: $('#ed-until').value || null, skipHolidays: $('#ed-skiphol').checked,
  } : null;
  f.done = $('#ed-done').checked;
  f.pin = $('#ed-pin').checked || undefined;
  return f;
}
function validate(f, seriesStart = f.date) {
  if (!f.title) return 'Bitte einen Titel eingeben.';
  if (!C.isYmd(f.date)) return 'Bitte ein gültiges Datum wählen.';
  if (f.kind === 'block' && !f.allDay) {
    if (!f.start || !f.end) return 'Bitte Start und Ende angeben (oder „Ganztägig“).';
    if (f.start === f.end) return 'Start und Ende sind gleich.';
  }
  if (f.repeat && f.repeat.until && f.repeat.until < seriesStart) return 'Das Enddatum der Wiederholung liegt vor dem ersten Termin.';
  return null;
}

/** Speichert die Änderung gegenüber dem Stand beim Öffnen; was inzwischen woanders geändert wurde, bleibt erhalten */
function save(data) {
  const cur = S.get(ed.row.id);
  S.put(ed.row.id, cur ? C.mergeData(ed.row.data, data, cur.data) : data, { deleted: false });
}

ed.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = readForm();
  const row = ed.row;
  if (row && row.google) {
    const data = { ...(row.data || {}) };
    if (ed.cat !== ed.seg.cat || data.cat) data.cat = ed.cat;
    data.note = f.note || undefined;
    if (!data.note) delete data.note;
    data.hidden = $('#ed-hidden').checked || undefined;
    if (!data.hidden) delete data.hidden;
    if (f.pin) data.pin = true; else delete data.pin;
    save(data);
    ed.dlg.close();
    if ($('#ed-hidden').checked) toast('Ausgeblendet. Wieder einblenden: Menü → „Ausgeblendete iCloud-Termine zeigen“.');
    return;
  }
  const inSeries = row && row.data.repeat && f.repeat && f.date === ed.seg.date;
  const err = validate(f, inSeries ? row.data.date : f.date);
  if (err) { $('#ed-err').textContent = err; return; }
  if (ed.isNew) {
    const data = { kind: f.kind, title: f.title, cat: f.cat, date: f.date, allDay: f.allDay, start: f.start, end: f.end, note: f.note, repeat: f.repeat, pin: f.pin };
    if (f.kind === 'task' && f.done) { if (f.repeat) data.doneDates = { [f.date]: true }; else data.done = true; }
    S.put(newId(), clean(data));
    ed.dlg.close();
    if (f.date !== cursor && settings.view === 'day') { cursor = f.date; render(); }
    return;
  }
  const old = row.data || {};
  const seg = ed.seg;
  if (old.repeat) {
    const repeatChanged = JSON.stringify(normRep(old.repeat)) !== JSON.stringify(normRep(f.repeat)) || old.kind !== f.kind;
    const onlyDone = !repeatChanged && ['title', 'cat', 'date', 'allDay', 'start', 'end'].every((k) => (f[k] ?? null) === (seg[k] ?? null)) && (f.note || '') === (seg.note || '');
    if (!f.repeat && !confirm('Wiederholung entfernen? Es bleibt nur dieser eine Termin. Alle anderen Termine der Serie, auch vergangene, verschwinden.')) return;
    const scope = repeatChanged ? 'all' : onlyDone ? 'one' : await askScope('Ändern');
    if (!scope) return;
    const data = JSON.parse(JSON.stringify(old));
    data.pin = f.pin; // gilt immer für die ganze Serie
    let occ = seg.occDate;
    if (scope === 'one') {
      const ex = { ...(data.exceptions?.[seg.occDate] || {}) };
      for (const k of ['title', 'cat', 'date', 'allDay', 'start', 'end', 'note']) {
        const now = f[k] ?? null, before = seg[k] ?? null;
        if (k === 'note' ? (now || '') !== (before || '') : now !== before) ex[k] = now;
      }
      if (ex.date === seg.occDate) delete ex.date;
      data.exceptions = { ...(data.exceptions || {}), [seg.occDate]: ex };
      if (!Object.keys(ex).length) delete data.exceptions[seg.occDate];
    } else {
      // Nur geänderte Felder auf die Serie übertragen; ein einzeln geänderter Termin soll seine Werte nicht allen aufdrücken
      const changed = ['title', 'cat', 'allDay', 'start', 'end', 'note'].filter((k) => (f[k] || null) !== (seg[k] || null));
      for (const k of changed) data[k] = f[k];
      data.kind = f.kind; data.repeat = f.repeat;
      const ex = data.exceptions?.[seg.occDate];
      if (ex && !ex.deleted) { for (const k of changed) delete ex[k]; if (!Object.keys(ex).length) delete data.exceptions[seg.occDate]; }
      const delta = C.diffDays(seg.date, f.date);
      if (!data.repeat) { for (const k of ['title', 'cat', 'date', 'allDay', 'start', 'end', 'note']) data[k] = f[k]; delete data.exceptions; }
      else if (delta && !repeatChanged) {
        data.date = C.addDays(old.date, delta);
        if (data.repeat.freq === 'weekly') data.repeat.weekdays = data.repeat.weekdays.map((w) => ((w - 1 + delta) % 7 + 7) % 7 + 1).sort();
        // Ausnahmen und Häkchen wandern mit, sonst tauchen gelöschte Termine wieder auf
        const shift = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [C.addDays(k, delta), v]));
        if (data.exceptions) data.exceptions = shift(data.exceptions);
        if (data.doneDates) data.doneDates = shift(data.doneDates);
        occ = C.addDays(occ, delta);
        if (data.exceptions?.[occ]?.date) delete data.exceptions[occ].date;
      } else if (delta) data.date = f.date;
    }
    if (f.kind === 'task') {
      if (data.repeat) { const dd = { ...(data.doneDates || {}) }; if (f.done) dd[occ] = true; else delete dd[occ]; data.doneDates = dd; delete data.done; }
      else data.done = f.done;
    }
    save(clean(data));
  } else {
    const data = { ...old, kind: f.kind, title: f.title, cat: f.cat, date: f.date, allDay: f.allDay, start: f.start, end: f.end, note: f.note, repeat: f.repeat, pin: f.pin };
    if (f.kind === 'task') { if (f.repeat) { data.doneDates = f.done ? { [f.date]: true } : {}; delete data.done; } else data.done = f.done; }
    save(clean(data));
  }
  ed.dlg.close();
});

function normRep(r) { return r ? { freq: r.freq, interval: r.interval || 1, weekdays: (r.weekdays || []).slice().sort(), until: r.until || null, skipHolidays: !!r.skipHolidays } : null; }
function clean(o) { for (const k of Object.keys(o)) if (o[k] === undefined || o[k] === null || o[k] === '') delete o[k]; return o; }
function newId() { return (crypto.randomUUID ? crypto.randomUUID() : 'id' + Date.now().toString(36) + Math.random().toString(36).slice(2)); }

$('#ed-delete').addEventListener('click', async () => {
  const row = ed.row, seg = ed.seg;
  if (!row) return;
  const now = () => S.get(row.id)?.data || row.data || {};
  let undo = () => S.put(row.id, now(), { deleted: false });
  if (row.data && row.data.repeat && !row.google) {
    const scope = await askScope('Löschen');
    if (!scope) return;
    if (scope === 'one') {
      const before = now().exceptions?.[seg.occDate];
      const withEx = (v) => { const d = JSON.parse(JSON.stringify(now())); d.exceptions = { ...(d.exceptions || {}) }; if (v) d.exceptions[seg.occDate] = v; else delete d.exceptions[seg.occDate]; return d; };
      S.put(row.id, withEx({ deleted: true }));
      undo = () => S.put(row.id, withEx(before));
    } else S.put(row.id, now(), { deleted: true });
  } else S.put(row.id, now(), { deleted: true });
  ed.dlg.close();
  toast(`„${seg.title}“ gelöscht${row.google ? ' – kommt auch beim nächsten iCloud-Abgleich nicht wieder' : ''}`, 'Rückgängig', undo);
});

function askScope(action) {
  return new Promise((resolve) => {
    const dlg = $('#scope');
    $('#sc-text').textContent = action === 'Löschen' ? 'Welche Termine sollen gelöscht werden?' : 'Für welche Termine soll die Änderung gelten?';
    $('#sc-title').textContent = action === 'Löschen' ? 'Wiederkehrenden Eintrag löschen' : 'Wiederkehrenden Eintrag ändern';
    let result = '';
    const onClick = (e) => { const b = e.target.closest('[data-scope]'); if (!b) return; result = b.dataset.scope; dlg.close(); };
    dlg.addEventListener('click', onClick);
    dlg.addEventListener('close', () => { dlg.removeEventListener('click', onClick); resolve(result || null); }, { once: true });
    dlg.showModal();
    $('[data-scope="one"]', dlg).focus();
  });
}

// ───────────── Menü ─────────────
function calendarsHtml() {
  const cals = C.calendarsOf(S.all()), cats = C.calCatsOf(S.all());
  if (!cals.length) return '';
  const opt = (v, t, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
  return `<section><h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Kalender zuordnen</h4><div class="menu-list">${cals.map((c) => {
    const cur = cats[c.id] || '';
    return `<label class="f">${esc(c.reminders ? `Erinnerungen: ${c.name}` : c.name)} <select data-cal="${esc(c.id)}">${opt('', 'Automatisch (nach Titel)', cur)}${C.CATS.map((k) => opt(k, C.CAT_NAMES[k], cur)).join('')}</select></label>`;
  }).join('')}</div><p class="muted" style="margin:8px 0 0">Eine Auswahl direkt am Termin geht vor.</p></section>`;
}
function openMenu() {
  const body = $('#menu-body');
  body.innerHTML = `
    <section><h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Konto & Sync</h4><div id="menu-sync"></div></section>
    <section><h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Sicherung</h4>
      <div class="menu-list"><button class="btn" id="mn-export">Export als JSON-Datei</button><button class="btn" id="mn-import">Import aus JSON-Datei</button></div></section>
    <section><h4 style="margin:0 0 8px;font-size:13px;color:var(--muted)">Anzeige</h4>
      <label class="f">Design <select id="mn-theme"><option value="orbit"${settings.theme !== 'ruhig' ? ' selected' : ''}>Neon (Schwarz, Grün, Blau)</option><option value="ruhig"${settings.theme === 'ruhig' ? ' selected' : ''}>Ruhig (bisher)</option></select></label>
      <label class="f">Bundesland für Feiertage <select id="mn-state">${Object.entries(C.STATES).map(([k, v]) => `<option value="${k}"${k === settings.state ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="switch"><input type="checkbox" id="mn-hidden" ${settings.showHidden ? 'checked' : ''}> Ausgeblendete iCloud-Termine zeigen</label>
      <div class="muted" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:6px"><span class="hol free">Feiertag (${esc(C.STATES[settings.state])})</span><span class="hol other">nur andere Länder</span><span class="hol none">kein gesetzlicher Feiertag</span></div></section>
    ${calendarsHtml()}
    <section id="menu-push"></section>
    <section id="menu-reminders"></section>
    <section class="muted">Version ${esc(APP_VERSION)} · <button class="btn ghost" id="mn-update" style="height:auto;padding:0;border:0;text-decoration:underline">Nach Update suchen</button><br>Tastatur: ← → blättern, T heute, N neu, S suchen, U/D/W/M/J Ansicht</section>`;
  Sync.renderMenu($('#menu-sync'));
  $('#mn-theme').onchange = (e) => { settings.theme = e.target.value; saveSettings(); applyTheme(); render(); };
  Sync.renderReminders($('#menu-reminders'));
  Push.render($('#menu-push'), toast);
  for (const el of $$('[data-cal]', body)) el.onchange = () => {
    const old = S.get(C.SETTINGS_ID)?.data || {}, calCats = { ...(old.calCats || {}) };
    if (el.value) calCats[el.dataset.cal] = el.value; else delete calCats[el.dataset.cal];
    S.put(C.SETTINGS_ID, { ...old, calCats });
  };
  $('#mn-export').onclick = doExport;
  $('#mn-import').onclick = () => $('#import-file').click();
  $('#mn-state').onchange = (e) => { settings.state = e.target.value; saveSettings(); S.put(C.SETTINGS_ID, { ...(S.get(C.SETTINGS_ID)?.data || {}), state: settings.state }); };
  $('#mn-hidden').onchange = (e) => { settings.showHidden = e.target.checked; saveSettings(); render(); };
  $('#mn-update').onclick = async () => { const r = await navigator.serviceWorker?.getRegistration(); if (r) { await r.update(); toast(r.waiting || r.installing ? 'Update wird geladen …' : 'Die App ist aktuell.'); } else toast('Kein Service Worker aktiv.'); };
  $('#menu').showModal();
}

function doExport() {
  const blob = new Blob([S.exportJson()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tagesplan-${C.berlinNow().date}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast('Sicherung gespeichert.');
}
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const n = S.importJson(await file.text());
    $('#menu').close();
    toast(`${n} Einträge importiert.`);
  } catch (err) { toast('Import fehlgeschlagen: ' + err.message); }
});

// ───────────── Toast ─────────────
let toastTimer;
export function toast(msg, actionLabel, action) {
  $$('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast'; el.setAttribute('role', 'status');
  el.innerHTML = `<span>${esc(msg)}</span>${actionLabel ? `<button>${esc(actionLabel)}</button>` : ''}`;
  if (actionLabel) el.querySelector('button').onclick = () => { action(); el.remove(); };
  // In einem offenen Dialog muss die Meldung im Dialog liegen, sonst verdeckt er sie
  ($$('dialog').filter((d) => d.open).pop() || document.body).appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), actionLabel ? 6000 : 3500);
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.theme === 'ruhig' ? 'ruhig' : 'orbit';
  $('meta[name="theme-color"]').content = settings.theme === 'ruhig' ? '#0e1116' : '#000000';
}

// ───────────── Start ─────────────
S.load();
/** Das Bundesland gilt für alle Geräte und den Claude-Connector */
function applyShared() { if (S.get(C.SETTINGS_ID)) settings.state = C.stateOf(S.all()); }
applyShared();
S.on((type, detail) => { if (type === 'change') { applyShared(); render(); } else if (type === 'error') toast(detail); });
desk.addEventListener('change', () => { jumpToNow = true; render(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenSince = Date.now(); return; }
  // Nach längerer Pause wieder auf „jetzt“ springen
  if (hiddenSince && Date.now() - hiddenSince > 10 * 60 * 1000) { cursor = C.berlinNow().date; jumpToNow = true; }
  render();
});
setInterval(tickNow, 30 * 1000);
render();
Sync.init({ render, renderStatus, toast, openMenu: () => { if (!$('#menu').open) openMenu(); }, onLogin: Push.refresh, beforeLogout: Push.disable });
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'open' && !$('#editor').open) { $$('dialog[open]').forEach((d) => d.close()); setView('now', C.isYmd(e.data.date) ? e.data.date : C.berlinNow().date); } });
window.tagesplan = { render, C, S, Sync, settings }; // für Tests und Fehlersuche

// Service Worker: neue Version wird beim nächsten Öffnen aktiv
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const started = Date.now();
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((e) => console.warn('SW', e));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !hadController) return;
    if (Date.now() - started < 8000 || document.visibilityState === 'hidden') { reloading = true; location.reload(); }
    else toast('Neue Version geladen.', 'Neu laden', () => { reloading = true; location.reload(); });
  });
}

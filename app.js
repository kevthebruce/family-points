/* Family Points app — plain JavaScript, no build step. */

const CATEGORIES = ['Left mess out', 'Stuff left on stairs', 'Not ready on time', 'Chore not done', 'Attitude', 'Room inspection failed'];
const POINT_LIMIT = 5; // trial limit while everyone gets used to the app; planned to drop to 3
const LOCKDOWN_DAYS = 5;
const ROOM_DEADLINE = { day: 0, hour: 15, minute: 30 }; // Sunday 3:30pm
const DAY = 24 * 60 * 60 * 1000;
// Requests the girls can send to Mum and Dad. A family can override this list in families.settings.requestOptions.
// "ask" shows a box for more detail; "required" means she has to fill it in.
const DEFAULT_REQUEST_OPTIONS = [
  { key: 'sheets', icon: '🛏️', label: 'Change my bed sheets' },
  { key: 'washing', icon: '🧺', label: 'Do my washing', caption: 'I need my washing done' },
  { key: 'buy', icon: '🛒', label: 'I need something bought', ask: 'What do you need?', required: true, placeholder: 'e.g. School socks, size 4' },
  { key: 'school', icon: '📚', label: 'Something for school', ask: 'What is it, and when is it needed?', required: true, placeholder: 'e.g. Sign my trip form by Friday' },
  { key: 'lift', icon: '🚗', label: 'A lift', ask: 'Where to, and when?', required: true, placeholder: 'e.g. To swimming, Saturday 9am' },
  { key: 'talk', icon: '🗣️', label: 'Can we talk?', caption: 'Can we talk?', chooseParent: true, ask: 'What about? (optional)', placeholder: 'You can leave this blank. Sometimes you just want to talk.',
    reassure: 'No judgement. We just want to listen.' },
  { key: 'other', icon: '✏️', label: 'Something else', ask: 'What do you need?', required: true },
];
const REQUEST_URGENCY = { today: 'Needed today', soon: 'This week', no_rush: 'No rush' };
const REQUEST_NOTE_MAX = 200;
const EMAIL_DOMAIN = (window.APP_CONFIG && window.APP_CONFIG.emailDomain) || '@example.com';

const state = { me: null, family: null, profiles: [], events: [], cases: [], answers: [], requests: [], announcements: [], themes: [], avatarUrls: {}, view: 'home', childId: null, caseId: null, recordsChild: 'all' };
let sb = null;

/* ---------- small helpers ---------- */

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n < 0 ? '-£' : '£') + Math.abs(n).toFixed(2);
const nameOf = (id) => state.profiles.find((p) => p.id === id)?.name || 'Someone';
const children = () => state.profiles.filter((p) => p.role === 'child').sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
const isParent = () => state.me?.role === 'parent';
const live = (e) => e.status !== 'cancelled'; // cancelled items stay in the records but don't count

function weekStart(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay()); // back to Sunday
  return d;
}

function fmtWhen(iso) {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return 'Today ' + time;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + time;
}

const fmtDay = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 2600);
}

function openModal(html) {
  const m = $('#modal');
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.classList.remove('hidden');
  m.onclick = (e) => { if (e.target === m) closeModal(); };
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal').innerHTML = ''; }

/* ---------- the rules, worked out from the event history ---------- */

function pointsFor(childId) {
  return state.events.filter((e) => e.kind === 'point' && e.child_id === childId && live(e));
}

function pointsThisWeek(childId) {
  const start = weekStart();
  return pointsFor(childId).filter((e) => new Date(e.created_at) >= start);
}

// Lockdown starts at the 3rd point in a week and lasts 5 days.
function lockdownFor(childId) {
  const byWeek = {};
  pointsFor(childId)
    .slice()
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at))
    .forEach((p) => {
      const k = weekStart(p.created_at).getTime();
      (byWeek[k] = byWeek[k] || []).push(p);
    });
  let latest = null;
  Object.values(byWeek).forEach((list) => {
    if (list.length >= POINT_LIMIT) {
      const start = new Date(list[POINT_LIMIT - 1].created_at);
      const end = new Date(start.getTime() + LOCKDOWN_DAYS * DAY);
      if (!latest || end > latest.end) latest = { start, end };
    }
  });
  if (!latest) return null;
  const now = new Date();
  if (now < latest.end) return { ...latest, active: true };
  if (now < new Date(latest.end.getTime() + DAY)) return { ...latest, justEnded: true };
  return null;
}

function balanceFor(childId) {
  return state.events
    .filter((e) => e.child_id === childId && ((e.kind === 'money' && live(e)) || (e.kind === 'chore' && e.status === 'approved')))
    .reduce((sum, e) => sum + Number(e.amount || 0), 0);
}

// One choice for every completed week (Sunday to Sunday) with zero points.
function choicesFor(child) {
  const points = pointsFor(child.id).map((p) => new Date(p.created_at).getTime());
  const thisWeek = weekStart();
  // Step week by week in local time (safe across clock changes). First full week after joining.
  const w = weekStart(child.created_at);
  w.setDate(w.getDate() + 7);
  let earned = 0;
  while (true) {
    const end = new Date(w);
    end.setDate(end.getDate() + 7);
    if (end > thisWeek) break;
    const a = w.getTime();
    const b = end.getTime();
    if (!points.some((t) => t >= a && t < b)) earned += 1;
    w.setDate(w.getDate() + 7);
  }
  const spent = state.events.filter((e) => e.kind === 'choice_spent' && e.child_id === child.id && live(e)).length;
  return { earned, spent, banked: Math.max(0, earned - spent) };
}

function roomStatusThisWeek(childId) {
  const start = weekStart();
  return state.events
    .filter((e) => e.kind === 'room' && e.child_id === childId && live(e) && new Date(e.created_at) >= start)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0] || null;
}

function roomDeadlinePassed() {
  const now = new Date();
  const deadline = weekStart();
  deadline.setHours(ROOM_DEADLINE.hour, ROOM_DEADLINE.minute, 0, 0);
  return now >= deadline;
}

// After Sunday 3:30pm: girls with no room photo and no room point yet this week.
function missingRoomPhotos() {
  if (!roomDeadlinePassed()) return [];
  const start = weekStart();
  const deadline = weekStart();
  deadline.setHours(ROOM_DEADLINE.hour, ROOM_DEADLINE.minute, 0, 0);
  return children().filter((c) => new Date(c.created_at) < deadline && !roomStatusThisWeek(c.id)
    && !pointsFor(c.id).some((p) => p.category === 'Room inspection failed' && new Date(p.created_at) >= start));
}

const pendingReviews = () => state.events.filter((e) => (e.kind === 'chore' || e.kind === 'room') && e.status === 'pending');

/* ---------- data ---------- */

async function loadAll() {
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return renderLogin();
  const [p, e] = await Promise.all([
    sb.from('profiles').select('*'),
    sb.from('events').select('*').order('created_at', { ascending: false }).limit(3000),
  ]);
  if (p.error || e.error) {
    $('#app').innerHTML = `<div class="card">Couldn't load data: ${esc((p.error || e.error).message)}</div>`;
    return;
  }
  state.profiles = p.data;
  state.events = e.data;
  // "Who did this?" tables: tolerate them not existing yet (before the update SQL is run).
  const [c, a] = await Promise.all([
    sb.from('cases').select('*').order('created_at', { ascending: false }).limit(500),
    sb.from('case_answers').select('*'),
  ]);
  state.cases = c.error ? [] : c.data;
  state.answers = a.error ? [] : a.data;
  // Requests and families: tolerate them not existing yet (before update 4 is run).
  const [r, f] = await Promise.all([
    sb.from('requests').select('*').order('created_at', { ascending: false }).limit(300),
    sb.from('families').select('*').limit(1),
  ]);
  state.requests = r.error ? [] : r.data;
  state.family = f.error ? null : (f.data[0] || null);
  // "What's new" notes: tolerate the table not existing yet (before update 5 is run).
  const n = await sb.from('announcements').select('*').order('created_at', { ascending: false }).limit(30);
  state.announcements = n.error ? [] : n.data;
  state.me = state.profiles.find((x) => x.id === user.id) || null;
  await loadThemes(); // personal.js: colours, pictures, stamp style
  applyMyTheme();
  if (state.me && !loadAll.didInit) {
    loadAll.didInit = true;
    refreshSubscription();
    if (location.hash === '#review' && state.me.role === 'parent') state.view = 'review';
    if (location.hash === '#requests') state.view = 'requests';
    if (location.hash) history.replaceState(null, '', location.pathname);
  }
  if (!state.me) {
    $('#app').innerHTML = `<div class="card">This login isn't linked to a family member yet. Run the link-logins SQL in Supabase, then reopen the app.
      <div class="actions"><button class="secondary" id="out">Sign out</button></div></div>`;
    $('#out').onclick = signOut;
    return;
  }
  render();
}

async function addEvent(row) {
  const { error } = await sb.from('events').insert(row);
  if (error) throw error;
}

async function updateEvent(id, patch) {
  const { error } = await sb.from('events').update(patch).eq('id', id);
  if (error) throw error;
}

// Shrinks a photo to 1280px and re-encodes it (which also strips location data).
// opts.decorate(ctx, width, height) can draw on top, e.g. a caption.
// opts.stamp adds the date and time in her chosen style (personal.js).
async function shrinkPhoto(file, opts = {}) {
  const { decorate, stamp = false } = opts;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const max = 1280;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    if (decorate) decorate(ctx, canvas.width, canvas.height);
    // Date stamp in her chosen style. Always the real time now, so it can't be faked.
    if (stamp) drawStamp(ctx, canvas.width, canvas.height, new Date(), myStamp());
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function uploadPhoto(file, opts) {
  const blob = await shrinkPhoto(file, opts);
  const path = `${state.me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

async function showPhoto(path, bucket = 'photos') {
  const { data, error } = await sb.storage.from(bucket).createSignedUrl(path, 600);
  if (error) return toast("Couldn't load photo");
  openModal(`<img class="full" src="${esc(data.signedUrl)}" alt="Photo"><div class="foot"><button class="secondary" id="close">Close</button></div>`);
  $('#close').onclick = closeModal;
}

async function signOut() {
  await sb.auth.signOut();
  renderLogin();
}

/* ---------- screens ---------- */

function renderLogin() {
  $('#app').innerHTML = `
    <div class="login">
      <h1>Family Points</h1>
      <form id="login" class="card">
        <label for="name">Name</label>
        <input id="name" autocomplete="username" autocapitalize="none" placeholder="e.g. Dad">
        <label for="pin">PIN</label>
        <input id="pin" type="password" inputmode="numeric" autocomplete="current-password">
        <div class="actions" style="grid-template-columns:1fr"><button type="submit">Sign in</button></div>
        <p class="muted center" id="err"></p>
      </form>
    </div>`;
  $('#login').onsubmit = async (ev) => {
    ev.preventDefault();
    const email = $('#name').value.trim().toLowerCase().replace(/\s+/g, '') + EMAIL_DOMAIN;
    const { error } = await sb.auth.signInWithPassword({ email, password: $('#pin').value });
    if (error) { $('#err').textContent = 'Name or PIN not right. Try again.'; return; }
    loadAll();
  };
}

function header(title) {
  return `<header class="top">
    <div>${state.view !== 'home' ? '<button class="link" id="back">‹ Back</button>' : ''}<h1>${esc(title)}</h1></div>
    <div class="center"><div class="who">${avatarHtml(state.me, 'sm')} ${esc(state.me.name)}</div><button class="link" id="refresh">Refresh</button> · <button class="link" id="about">How it works</button></div>
  </header>`;
}

function wireHeader() {
  const back = $('#back');
  if (back) back.onclick = () => go('home');
  $('#refresh').onclick = () => loadAll().then(() => toast('Up to date'));
  const about = $('#about');
  if (about) about.onclick = () => go('about');
}

function renderAbout() {
  const news = state.announcements.slice(0, 10);
  $('#app').innerHTML = `${header('How it works')}<div class="card intro">${window.INTRO_HTML || ''}</div>
    ${news.length ? `<h2>What's new</h2><div class="card feed">${news.map((a) => `<div class="news-line"><strong>${esc(a.title)}</strong>
      <span class="muted">${esc(nameOf(a.created_by))} · ${esc(new Date(a.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</span>
      ${a.body ? `<p>${esc(a.body)}</p>` : ''}</div>`).join('')}</div>` : ''}
    <div class="actions" style="grid-template-columns:1fr"><button id="got-it">Got it</button></div>`;
  wireHeader();
  $('#got-it').onclick = () => go('home');
}

function go(view, extra = {}) { Object.assign(state, extra, { view }); render(); window.scrollTo(0, 0); }

function introKey() { return 'fp_intro_seen_' + (state.me ? state.me.id : ''); }

function childCard(child, { tappable, hideMoney = false }) {
  const pts = pointsThisWeek(child.id).length;
  const lock = lockdownFor(child.id);
  const ch = choicesFor(child);
  const dots = Array.from({ length: POINT_LIMIT }, (_, i) => `<span class="dot ${i < pts ? 'on' : ''}"></span>`).join('');
  let banner = '';
  if (lock?.active) banner = `<div class="banner bad">Phone lockdown until ${esc(fmtDay(lock.end))}</div>`;
  else if (lock?.justEnded && isParent()) banner = `<div class="banner warn">Lockdown ended. Turn Downtime off in Screen Time.</div>`;
  const room = roomStatusThisWeek(child.id);
  const roomTxt = room ? { pending: 'Room: waiting for check', passed: 'Room: passed ✓', failed: 'Room: failed' }[room.status] || '' : '';
  return `<div class="card kid ${tappable ? 'tap' : ''}" data-child="${esc(child.id)}" style="--accent:${accentOf(child.id).color}">
    <div class="row"><span class="name">${avatarHtml(child)} ${esc(child.name)}</span><span class="dots" title="${pts} point(s) this week">${dots}</span></div>
    <div class="meta"><span>${pts} point${pts === 1 ? '' : 's'} this week</span><span>Choices: ${ch.banked}</span>${hideMoney ? '' : `<span>Pocket money: ${money(balanceFor(child.id))}</span>`}${roomTxt ? `<span>${esc(roomTxt)}</span>` : ''}</div>
    ${banner}
  </div>`;
}

function eventLine(e, { showChild, undo = false }) {
  const who = showChild ? `<strong>${esc(nameOf(e.child_id))}</strong> · ` : '';
  let tag = '';
  let text = '';
  switch (e.kind) {
    case 'point': tag = '<span class="tag point">Point</span>'; text = e.note || e.category; break;
    case 'shoutout': tag = '<span class="tag good">Shout-out</span>'; text = e.note; break;
    case 'chore':
      tag = e.status === 'pending' ? '<span class="tag pending">Chore · waiting</span>'
        : e.status === 'approved' ? `<span class="tag good">Chore · ${money(Number(e.amount))}</span>`
        : '<span class="tag neutral">Chore · not approved</span>';
      text = e.note || 'Chore done';
      break;
    case 'room':
      tag = { pending: '<span class="tag pending">Room · waiting</span>', passed: '<span class="tag good">Room · passed</span>', failed: '<span class="tag point">Room · failed</span>' }[e.status] || '';
      text = 'Room photo';
      break;
    case 'money': tag = `<span class="tag ${Number(e.amount) < 0 ? 'point' : 'good'}">${money(Number(e.amount))}</span>`; text = e.note || 'Pocket money adjustment'; break;
    case 'choice_spent': tag = '<span class="tag neutral">Choice used</span>'; text = e.note; break;
  }
  const photo = e.photo_path ? ` <button class="link" data-photo="${esc(e.photo_path)}">📷 Photo</button>` : '';
  const by = e.created_by !== e.child_id ? ` · from ${esc(nameOf(e.created_by))}` : '';
  const cancelled = e.status === 'cancelled';
  if (cancelled) tag = '<span class="tag neutral">Cancelled</span>' + tag;
  const undoBtn = undo && !cancelled ? ` · <button class="link" data-undo="${e.id}">Cancel</button>` : '';
  const said = e.review_note ? `<div class="said">${esc(e.reviewed_by ? nameOf(e.reviewed_by) : 'Mum or Dad')}: ${esc(e.review_note)}</div>` : '';
  return `<div class="item ${cancelled ? 'cancelled' : ''}">${who}${tag}${esc(text)}${photo}${said}<div class="when">${esc(fmtWhen(e.created_at))}${by}${undoBtn}</div></div>`;
}

function wirePhotos(root = document) {
  root.querySelectorAll('[data-photo]').forEach((b) => { b.onclick = (ev) => { ev.stopPropagation(); showPhoto(b.dataset.photo); }; });
}

function leaderboard() {
  const rows = children()
    .map((c) => ({ c, ch: choicesFor(c) }))
    .sort((a, b) => b.ch.banked - a.ch.banked)
    .map(({ c, ch }) => `<tr><td>${esc(c.name)}</td><td class="num">${ch.banked} choice${ch.banked === 1 ? '' : 's'}</td></tr>`)
    .join('');
  return `<h2>Choosing leaderboard</h2><div class="card"><table class="board">${rows}</table>
    <p class="muted">A clean week (Sunday to Sunday, no points) earns one choice: takeaway, Sunday dinner, pudding or film.</p></div>`;
}

// "Owned up" shout-outs come from a Who did this? answer, which only Mum and Dad see.
// So sisters never see each other's: not in the list, not in the counts.
const OWNED_UP = 'Owned up honestly: ';
const shoutoutVisible = (e) => isParent() || e.child_id === state.me?.id || !String(e.note || '').startsWith(OWNED_UP);

function shoutoutBoard() {
  const kids = children();
  if (!kids.length) return '';
  const start = weekStart();
  const shouts = state.events.filter((e) => e.kind === 'shoutout' && live(e) && shoutoutVisible(e));
  const isThisWeek = (e) => new Date(e.created_at) >= start;
  const rows = kids
    .map((c, i) => {
      const mine = shouts.filter((e) => e.child_id === c.id);
      return { c, i, week: mine.filter(isThisWeek).length, all: mine.length };
    })
    .sort((a, b) => b.week - a.week || b.all - a.all || a.i - b.i);
  const top = rows[0].week;
  const body = rows
    .map(({ c, week, all }) => `<tr><td>${avatarHtml(c, 'sm')} ${esc(c.name)}${top && week === top ? ' ⭐' : ''}</td><td class="num">${week}</td><td class="num">${all}</td></tr>`)
    .join('');
  const line = (e) => eventLine(e, { showChild: true });
  const thisWeek = shouts.filter(isThisWeek);
  const earlier = shouts.filter((e) => !isThisWeek(e));
  return `<h2>Shout-outs</h2><div class="card"><table class="board">
    <tr><td></td><td class="num muted">This week</td><td class="num muted">All time</td></tr>${body}</table>
    <p class="muted">Shout-outs are for doing something well. The week starts again every Sunday.</p></div>
    <h2>This week's shout-outs</h2>
    <div class="card feed">${thisWeek.map(line).join('') || '<p class="muted">None yet this week.</p>'}
    ${earlier.length ? `<details class="earlier"><summary>Earlier shout-outs (${earlier.length})</summary>${earlier.map(line).join('')}</details>` : ''}</div>`;
}

function render() {
  try {
    if (state.me && !localStorage.getItem(introKey())) { localStorage.setItem(introKey(), '1'); state.view = 'about'; }
  } catch (e) { /* storage unavailable: skip first-run intro */ }
  if (state.view === 'about') return renderAbout();
  if (state.view === 'requests') return renderRequests();
  if (state.view === 'theme') return renderTheme();
  if (state.view === 'myroom') return renderMyRoom();
  if (state.view === 'child' && isParent()) return renderChild();
  if (state.view === 'review' && isParent()) return renderReview();
  if (state.view === 'records' && isParent()) return renderRecords();
  if (state.view === 'case' && isParent()) return renderCase();
  return isParent() ? renderParentHome() : renderChildHome();
}

function renderParentHome() {
  const pending = pendingReviews().length;
  const missing = missingRoomPhotos();
  const reviewBanner = pending || missing.length
    ? `<div class="card tap" id="go-review"><div class="row"><span class="name">To check</span><span>›</span></div>
       <div class="meta">${pending ? `<span>${pending} photo${pending === 1 ? '' : 's'} waiting</span>` : ''}${missing.length ? `<span>No room photo: ${esc(missing.map((c) => c.name).join(', '))}</span>` : ''}</div></div>`
    : '';
  const open = state.cases.filter((c) => c.status === 'open');
  $('#app').innerHTML = `${header('Family Points')}
    ${notifyCard()}
    ${reviewBanner}
    <div class="actions">
      <button class="secondary" id="go-who">❓ Who did this?</button>
      <button class="secondary" id="go-records">📊 Records</button>
    </div>
    <div class="actions" style="grid-template-columns:1fr"><button class="secondary" id="go-news">📣 Tell everyone what's new</button></div>
    ${whatsNewCard()}
    ${open.length ? `<h2>Who did this? (open)</h2>${open.map(caseCard).join('')}` : ''}
    ${parentRequestsSection()}
    <h2>This week</h2>
    ${children().map((c) => childCard(c, { tappable: true })).join('') || '<div class="card muted">No girls set up yet.</div>'}
    ${leaderboard()}
    ${shoutoutBoard()}
    <h2>Recent</h2>
    <div class="card feed">${state.events.slice(0, 25).map((e) => eventLine(e, { showChild: true })).join('') || '<p class="muted">Nothing yet.</p>'}</div>
    <div class="center"><button class="link" id="theme">🎨 Make it yours</button> · <button class="link" id="out">Sign out</button></div>`;
  wireHeader();
  wirePhotos();
  document.querySelectorAll('[data-child]').forEach((el) => { el.onclick = () => go('child', { childId: el.dataset.child }); });
  const gr = $('#go-review');
  if (gr) gr.onclick = () => go('review');
  wireNotifyCard();
  $('#go-who').onclick = () => caseForm();
  $('#go-records').onclick = () => go('records');
  $('#go-news').onclick = () => whatsNewForm();
  wireWhatsNew();
  wireRequests();
  document.querySelectorAll('[data-case]').forEach((el) => { el.onclick = () => go('case', { caseId: el.dataset.case }); });
  $('#theme').onclick = () => { state.themeDraft = null; go('theme'); };
  $('#out').onclick = signOut;
}

function renderChild() {
  const child = state.profiles.find((p) => p.id === state.childId);
  if (!child) { state.view = 'home'; return render(); }
  const ch = choicesFor(child);
  const history = state.events.filter((e) => e.child_id === child.id);
  $('#app').innerHTML = `${header(child.name)}
    ${childCard(child, { tappable: false })}
    ${streakCard(child, { own: false })}
    <div class="actions">
      <button class="bad" id="a-point">Give a point</button>
      <button class="good" id="a-shout">Shout-out</button>
      <button class="secondary" id="a-money">Pocket money</button>
      <button class="secondary" id="a-choice" ${ch.banked ? '' : 'disabled'}>Use a choice</button>
    </div>
    <h2>History</h2>
    <div class="card feed">${history.map((e) => eventLine(e, { showChild: false, undo: true })).join('') || '<p class="muted">Nothing yet.</p>'}</div>
    ${themeOf(child.id).photo_path ? `<div class="center"><button class="link" id="rm-avatar">Remove ${esc(child.name)}'s profile photo</button></div>` : ''}`;
  wireHeader();
  const rm = $('#rm-avatar');
  if (rm) rm.onclick = () => guard(rm, async () => {
    const { icon, photo_path: oldPath } = themeOf(child.id);
    const { error } = await sb.from('personal_themes').update({ avatar: icon ? 'icon' : 'initial', photo_path: null }).eq('profile_id', child.id);
    if (error) throw error;
    await sb.storage.from('photos').remove([oldPath]); // delete the file too, not just the link to it
    toast('Profile photo removed');
  });
  wirePhotos();
  document.querySelectorAll('[data-undo]').forEach((b) => {
    b.onclick = () => {
      const ev = state.events.find((x) => String(x.id) === b.dataset.undo);
      openModal(`<h3>Cancel this?</h3><p>${esc(ev?.note || ev?.category || ev?.kind || '')}</p>
        <p class="muted">It will stop counting, but stays in the records marked as cancelled.</p>
        <div class="foot"><button class="secondary" id="no">Keep it</button><button class="bad" id="yes">Cancel it</button></div>`);
      $('#no').onclick = closeModal;
      $('#yes').onclick = async () => {
        $('#yes').disabled = true;
        const { error } = await sb.from('events').update({ status: 'cancelled', reviewed_by: state.me.id, reviewed_at: new Date().toISOString() }).eq('id', ev.id);
        closeModal();
        if (error) return toast('Could not cancel: ' + error.message);
        await loadAll();
        toast('Cancelled');
      };
    };
  });
  $('#a-point').onclick = () => pointForm(child);
  $('#a-shout').onclick = () => shoutForm(child);
  $('#a-money').onclick = () => moneyForm(child);
  $('#a-choice').onclick = () => choiceForm(child);
}

function renderChildHome() {
  const me = state.me;
  const mine = state.events.filter((e) => e.child_id === me.id);
  const sisters = children().filter((c) => c.id !== me.id);
  const room = roomStatusThisWeek(me.id);
  const roomNote = room
    ? (room.status === 'pending' ? 'Room photo sent. Waiting for Mum or Dad.' : room.status === 'passed' ? 'Room passed this week ✓' : 'Room failed this week.')
    : 'Room photo due Sunday by 3:30pm.';
  const now = new Date();
  const myAnswer = (c) => state.answers.find((a) => String(a.case_id) === String(c.id) && a.child_id === me.id);
  const toAnswer = state.cases.filter((c) => c.status === 'open' && (new Date(c.deadline) > now || myAnswer(c)));
  $('#app').innerHTML = `${header('Hi ' + me.name)}
    ${notifyCard()}
    ${whatsNewCard()}
    ${toAnswer.map((c) => {
      const mine = myAnswer(c);
      return `<div class="card who">
        <div class="row"><span class="name">❓ Who did this?</span><span class="muted">${mine ? 'Answer sent' : 'Answer by ' + esc(fmtTime(c.deadline))}</span></div>
        ${c.note ? `<p>${esc(c.note)}</p>` : ''}
        ${c.photo_path ? `<button class="link" data-photo="${esc(c.photo_path)}">📷 See the photo</button>` : ''}
        ${mine
          ? `<p class="muted">You said: <strong>${mine.answer === 'me' ? 'It was me' : 'Not me'}</strong>. Only Mum and Dad can see this.</p>`
          : `<div class="actions"><button class="good" data-ans="me" data-c="${c.id}">It was me</button><button class="secondary" data-ans="not_me" data-c="${c.id}">Not me</button></div>
             <p class="muted">Owning up counts. Only Mum and Dad see your answer.</p>`}
      </div>`;
    }).join('')}
    ${childCard(me, { tappable: false })}
    ${streakCard(me, { own: true })}
    ${childRequestsSection()}
    <div class="actions">
      <button class="good" id="c-chore">📷 Chore done</button>
      <button id="c-room">📷 Room photo</button>
    </div>
    <p class="muted center">${esc(roomNote)}</p>
    ${myRoomSection()}
    ${sisters.length ? `<h2>Sisters this week</h2>${sisters.map((c) => childCard(c, { tappable: false, hideMoney: true })).join('')}` : ''}
    ${leaderboard()}
    ${shoutoutBoard()}
    <h2>Your history</h2>
    <div class="card feed">${mine.map((e) => eventLine(e, { showChild: false })).join('') || '<p class="muted">Nothing yet.</p>'}</div>
    <div class="center"><button class="link" id="theme">🎨 Make it yours</button> · <button class="link" id="out">Sign out</button></div>`;
  wireHeader();
  wirePhotos();
  wireNotifyCard();
  wireWhatsNew();
  wireGallery(myRoomPhotos(me.id).slice(0, 6));
  const myRoom = $('#my-room');
  if (myRoom) myRoom.onclick = () => go('myroom');
  $('#theme').onclick = () => { state.themeDraft = null; go('theme'); };
  document.querySelectorAll('[data-ans]').forEach((b) => {
    b.onclick = () => guard(b, async () => {
      const { error } = await sb.from('case_answers').insert({ case_id: Number(b.dataset.c), child_id: me.id, answer: b.dataset.ans });
      if (error) throw error;
      toast('Answer sent');
    });
  });
  wireRequests();
  $('#c-chore').onclick = () => quickCamera('chore');
  $('#c-room').onclick = () => quickCamera('room');
  $('#out').onclick = signOut;
}

function renderReview() {
  const items = pendingReviews().slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const missing = missingRoomPhotos();
  $('#app').innerHTML = `${header('To check')}
    ${missing.map((c) => `<div class="card"><div class="row"><span class="name">${esc(c.name)}</span></div>
      <p class="muted">No room photo by 3:30pm.</p>
      <div class="actions" style="grid-template-columns:1fr"><button class="bad" data-missing="${esc(c.id)}">Give a point</button></div></div>`).join('')}
    ${items.map((e) => `<div class="card review" data-id="${e.id}">
      <div class="row"><span class="name">${esc(nameOf(e.child_id))}</span><span class="muted">${esc(fmtWhen(e.created_at))}</span></div>
      <div>${e.kind === 'chore' ? esc(e.note || 'Chore done') : 'Room photo'}</div>
      <div class="ph muted">Loading photo…</div>
      <div class="chips quick-notes">${REVIEW_QUICK_NOTES.map((n) => `<button type="button" class="chip" data-qn="${esc(n)}">${esc(n)}</button>`).join('')}</div>
      <input class="review-note" maxlength="${REVIEW_NOTE_MAX}" placeholder="A short note for ${esc(nameOf(e.child_id))} (optional)">
      ${e.kind === 'chore'
        ? `<div class="actions three"><button class="secondary" data-amt="0">£0</button><button class="good" data-amt="1">£1</button><button class="good" data-amt="2">£2</button></div>
           <div class="actions" style="grid-template-columns:1fr"><button class="link" data-reject>Not approved</button></div>`
        : `<div class="actions"><button class="good" data-pass>Pass</button><button class="bad" data-fail>Fail (point)</button></div>`}
    </div>`).join('') || (missing.length ? '' : '<div class="card muted">Nothing to check.</div>')}`;
  wireHeader();

  document.querySelectorAll('[data-missing]').forEach((b) => {
    b.onclick = () => guard(b, async () => {
      await givePoint(b.dataset.missing, 'Room inspection failed', 'No room photo by Sunday 3:30pm', null);
    });
  });

  document.querySelectorAll('.review').forEach(async (card) => {
    const e = items.find((x) => String(x.id) === card.dataset.id);
    if (e.photo_path) {
      const { data } = await sb.storage.from('photos').createSignedUrl(e.photo_path, 600);
      const ph = card.querySelector('.ph');
      if (data) { const img = document.createElement('img'); img.src = data.signedUrl; img.alt = 'Photo'; ph.replaceWith(img); }
      else ph.textContent = 'Photo unavailable';
    }
    const noteBox = card.querySelector('.review-note');
    card.querySelectorAll('[data-qn]').forEach((b) => { b.onclick = () => { noteBox.value = b.dataset.qn; }; });
    // Only send review_note when there is one, so this still works before the database update is run.
    const reviewed = () => {
      const note = noteBox.value.trim();
      return { reviewed_by: state.me.id, reviewed_at: new Date().toISOString(), ...(note ? { review_note: note } : {}) };
    };
    card.querySelectorAll('[data-amt]').forEach((b) => {
      b.onclick = () => guard(b, async () => {
        await updateEvent(e.id, { status: 'approved', amount: Number(b.dataset.amt), ...reviewed() });
        toast(Number(b.dataset.amt) ? `Approved, ${money(Number(b.dataset.amt))} added` : 'Approved, thanks noted');
      });
    });
    const rej = card.querySelector('[data-reject]');
    if (rej) rej.onclick = () => guard(rej, async () => { await updateEvent(e.id, { status: 'rejected', ...reviewed() }); });
    const pass = card.querySelector('[data-pass]');
    if (pass) pass.onclick = () => guard(pass, async () => { await updateEvent(e.id, { status: 'passed', ...reviewed() }); toast('Room passed'); });
    const fail = card.querySelector('[data-fail]');
    if (fail) fail.onclick = () => guard(fail, async () => {
      await updateEvent(e.id, { status: 'failed', ...reviewed() });
      await givePoint(e.child_id, 'Room inspection failed', 'Room not up to standard', e.photo_path);
    });
  });
}

// Disable a button while saving, then reload.
async function guard(button, fn) {
  button.disabled = true;
  try {
    await fn();
    await loadAll();
  } catch (err) {
    console.error(err);
    toast('Something went wrong: ' + (err.message || err));
    button.disabled = false;
  }
}

/* ---------- notifications ---------- */

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function saveSubscription(sub) {
  const j = sub.toJSON();
  const { error } = await sb.from('push_subscriptions')
    .upsert({ user_id: state.me.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' });
  if (error) throw error;
}

// If notifications are already allowed, make sure this phone's subscription is saved (quietly).
async function refreshSubscription() {
  try {
    if (!pushSupported() || Notification.permission !== 'granted' || !state.me) return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(APP_CONFIG.vapidPublicKey) });
    await saveSubscription(sub);
  } catch (e) { console.warn('push refresh failed', e); }
}

async function enableNotifications(btn) {
  btn.disabled = true;
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications were not allowed. You can change this in iPhone Settings.'); btn.disabled = false; return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(APP_CONFIG.vapidPublicKey) });
    await saveSubscription(sub);
    toast('Notifications are on');
    render();
  } catch (err) {
    toast('Could not turn on notifications: ' + (err.message || err));
    btn.disabled = false;
  }
}

// A small card on the home screen: either the "turn on" button or a hint to install the app first.
function notifyCard() {
  if (!pushSupported() && !isStandalone()) {
    return '<div class="card muted">To get notifications: open this in Safari, tap Share, then Add to Home Screen, and open it from the new icon.</div>';
  }
  if (!pushSupported()) return '';
  if (Notification.permission === 'granted') return '';
  if (Notification.permission === 'denied') return '<div class="card muted">Notifications are blocked. To fix: iPhone Settings → Notifications → Points → Allow.</div>';
  return `<div class="card"><div class="row"><span><strong>🔔 Turn on notifications</strong><br><span class="muted">So you know straight away about points, shout-outs and photos.</span></span></div>
    <div class="actions" style="grid-template-columns:1fr"><button id="notify-on">Turn on notifications</button></div></div>`;
}

function wireNotifyCard() {
  const b = $('#notify-on');
  if (b) b.onclick = () => enableNotifications(b);
}

/* ---------- What's new ---------- */

// Mum or Dad write a short note about something new in the app. Everyone else gets a notification
// and sees it at the top of their home screen until they tap "Got it". Old notes stay under "How it works".
const NEWS_DAYS = 14;
const newsSeenKey = (a) => 'fp_news_seen_' + (state.me ? state.me.id : '') + '_' + a.id;

function latestNews() {
  const cutoff = Date.now() - NEWS_DAYS * 864e5;
  return state.announcements.find((a) => a.created_by !== state.me?.id && new Date(a.created_at).getTime() > cutoff
    && !(() => { try { return localStorage.getItem(newsSeenKey(a)); } catch (e) { return false; } })());
}

function whatsNewCard() {
  const a = latestNews();
  if (!a) return '';
  return `<div class="card news" data-news="${esc(String(a.id))}">
    <div class="row"><span class="name">✨ New in Points</span><span class="muted">From ${esc(nameOf(a.created_by))}</span></div>
    <p><strong>${esc(a.title)}</strong></p>
    ${a.body ? `<p>${esc(a.body)}</p>` : ''}
    <div class="actions" style="grid-template-columns:1fr"><button class="secondary" id="news-ok">Got it</button></div></div>`;
}

function wireWhatsNew() {
  const b = $('#news-ok');
  if (!b) return;
  b.onclick = () => {
    const a = latestNews();
    try { if (a) localStorage.setItem(newsSeenKey(a), '1'); } catch (e) { /* storage unavailable */ }
    render();
  };
}

function whatsNewForm() {
  openModal(`<h3>Tell everyone what's new</h3>
    <p class="muted">Everyone else in the family gets a notification, and it shows at the top of their home screen until they tap Got it.</p>
    <form id="f">
      <label for="news-title">What's new? (short)</label>
      <input id="news-title" maxlength="80" required placeholder="e.g. Shout-outs leaderboard">
      <label for="news-body">What it does and where to find it</label>
      <textarea id="news-body" maxlength="600" placeholder="e.g. Scroll down on your home screen to see who has had the most shout-outs this week and overall."></textarea>
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="good" id="save">Send to everyone</button></div>
    </form>`);
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('#save');
    btn.disabled = true;
    try {
      const { error } = await sb.from('announcements').insert({ title: $('#news-title').value.trim(), body: $('#news-body').value.trim() });
      if (error) throw error;
      closeModal();
      await loadAll();
      toast('Sent to everyone');
    } catch (err) {
      const missing = /announcements/.test(err.message || '') && /(exist|schema cache)/.test(err.message || '');
      toast(missing ? 'Run update 5 in Supabase first' : 'Could not send: ' + err.message);
      btn.disabled = false;
    }
  };
}

/* ---------- Who did this? ---------- */

const fmtTime = (iso) => {
  const d = new Date(iso);
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' + t;
};

function caseAnswers(c) {
  return children().map((k) => {
    const a = state.answers.find((x) => String(x.case_id) === String(c.id) && x.child_id === k.id);
    return { child: k, answer: a ? a.answer : null };
  });
}

function caseCard(c) {
  const closed = new Date(c.deadline) <= new Date();
  const summary = caseAnswers(c).map(({ child, answer }) =>
    `<span>${esc(child.name)}: ${answer === 'me' ? '<strong>It was me</strong>' : answer === 'not_me' ? 'Not me' : 'no answer'}</span>`).join('');
  return `<div class="card tap" data-case="${c.id}">
    <div class="row"><span class="name">${esc(c.note || 'Who did this?')}</span><span class="muted">${closed ? 'Time up' : 'Until ' + esc(fmtTime(c.deadline))}</span></div>
    <div class="meta">${summary}</div></div>`;
}

function caseForm() {
  openModal(`<h3>Who did this?</h3>
    <p class="muted">Sends the photo to all three girls. Only you and Mum/Dad see their answers.</p>
    <form id="f">
      <label for="note">What's the problem?</label>
      <input id="note" required placeholder="e.g. Crisp packets on the sofa">
      <label>Photo</label>
      ${photoPicker('ph', 'Tap to take a photo')}
      <label>Time to answer</label>
      <div class="chips">${[[30, '30 mins'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']].map(([m, l], i) =>
        `<button type="button" class="chip ${i === 2 ? 'on' : ''}" data-mins="${m}">${l}</button>`).join('')}</div>
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" id="save">Send to all</button></div>
    </form>`);
  let mins = 120;
  document.querySelectorAll('[data-mins]').forEach((b) => {
    b.onclick = () => { document.querySelectorAll('[data-mins]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); mins = Number(b.dataset.mins); };
  });
  const getFile = wirePicker('ph');
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('#save');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const file = getFile();
      const path = file ? await uploadPhoto(file) : null;
      const { error } = await sb.from('cases').insert({
        note: $('#note').value.trim(), photo_path: path, deadline: new Date(Date.now() + mins * 60000).toISOString(),
      });
      if (error) throw error;
      closeModal();
      await loadAll();
      toast('Sent to all three');
    } catch (err) { toast('Could not send: ' + err.message); btn.disabled = false; btn.textContent = 'Send to all'; }
  };
}

function renderCase() {
  const c = state.cases.find((x) => String(x.id) === String(state.caseId));
  if (!c) { state.view = 'home'; return render(); }
  const closed = new Date(c.deadline) <= new Date();
  const answers = caseAnswers(c);
  const ownedUp = answers.filter((a) => a.answer === 'me');
  const resolved = c.status === 'resolved';
  $('#app').innerHTML = `${header('Who did this?')}
    <div class="card">
      <div class="name">${esc(c.note || 'Who did this?')}</div>
      <p class="muted">Sent ${esc(fmtWhen(c.created_at))} · ${closed ? 'time is up' : 'answers until ' + esc(fmtTime(c.deadline))}</p>
      <div class="ph muted">${c.photo_path ? 'Loading photo…' : 'No photo'}</div>
      <table class="board">${answers.map(({ child, answer }) => `<tr><td>${esc(child.name)}</td><td class="num">${answer === 'me' ? 'It was me' : answer === 'not_me' ? 'Not me' : closed ? 'No answer (counts as not me)' : 'Waiting…'}</td></tr>`).join('')}</table>
    </div>
    ${resolved ? `<div class="banner good">Closed: ${esc(c.resolution || '')}</div>` : `
    <h2>Decide</h2>
    <div class="card">
      ${ownedUp.length ? `<p>${esc(ownedUp.map((a) => a.child.name).join(' and '))} owned up. Owning up earns leniency, but it's your call.</p>` : closed ? '<p>Nobody owned up in time.</p>' : '<p class="muted">You can decide now or wait until the time is up.</p>'}
      ${answers.map(({ child }) => `<div class="row" style="margin:8px 0"><span>${esc(child.name)}</span>
        <span><button class="secondary" data-letoff="${esc(child.id)}">Let off</button> <button class="bad" data-pt="${esc(child.id)}">Point</button></span></div>`).join('')}
      <div class="actions" style="grid-template-columns:1fr">
        <button class="bad" id="all3">All three get a point</button>
        <button class="secondary" id="close-no">Close with no points</button>
      </div>
    </div>`}`;
  wireHeader();
  if (c.photo_path) {
    sb.storage.from('photos').createSignedUrl(c.photo_path, 600).then(({ data }) => {
      const ph = document.querySelector('.ph');
      if (data && ph) { const img = document.createElement('img'); img.src = data.signedUrl; img.className = 'full'; img.alt = 'Photo'; ph.replaceWith(img); }
    });
  }
  if (resolved) return;
  const label = 'Who did this: ' + (c.note || 'mess');
  const resolve = async (resolution) => {
    const { error } = await sb.from('cases').update({ status: 'resolved', resolution, resolved_by: state.me.id, resolved_at: new Date().toISOString() }).eq('id', c.id);
    if (error) throw error;
  };
  document.querySelectorAll('[data-pt]').forEach((b) => {
    b.onclick = () => guard(b, async () => {
      await givePoint(b.dataset.pt, 'Who did this?', label, c.photo_path);
      await resolve(`Point to ${nameOf(b.dataset.pt)}`);
      toast('Point given');
    });
  });
  document.querySelectorAll('[data-letoff]').forEach((b) => {
    b.onclick = () => guard(b, async () => {
      await addEvent({ kind: 'shoutout', child_id: b.dataset.letoff, note: OWNED_UP + (c.note || 'mess') });
      await resolve(`${nameOf(b.dataset.letoff)} let off for owning up`);
      toast('Let off, honesty noted');
    });
  });
  $('#all3').onclick = () => guard($('#all3'), async () => {
    for (const k of children()) await givePoint(k.id, 'Who did this?', label + ' (nobody owned up)', c.photo_path);
    await resolve('Nobody owned up: all three got a point');
    toast('All three got a point');
  });
  $('#close-no').onclick = () => guard($('#close-no'), async () => { await resolve('Closed with no points'); toast('Closed'); });
}

/* ---------- Photo captions (text drawn on a photo, Snapchat-style) ---------- */

// Default look. Her own font and colour come from "Make it yours" (the same choices as her date stamp, personal.js).
const CAPTION_STYLE = { font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif', weight: 700,
  color: '#ffffff', band: 'rgba(0, 0, 0, 0.5)', position: 0.68 /* how far down the photo, 0 to 1 */ };
const captionStyleFor = (profile) => {
  const s = myStamp(profile?.id);
  const font = STAMP_FONTS.find((f) => f.key === s.stamp_font) || STAMP_FONTS[0];
  return {
    ...CAPTION_STYLE,
    font: font.css,
    weight: font.key === 'system' ? 700 : 600,
    band: s.stamp === 'label' ? hexToRgba(s.color, 0.82) : CAPTION_STYLE.band,
    color: s.stamp === 'film' ? '#ff8c1a' : '#ffffff',
  };
};

function drawCaption(ctx, w, h, text, style = CAPTION_STYLE) {
  text = String(text || '').trim();
  if (!text) return;
  ctx.save(); // so the alignment set here doesn't leak into the date stamp drawn afterwards
  const size = Math.round(w * 0.06);
  ctx.font = `${style.weight} ${size}px ${style.font}`;
  const maxW = w * 0.9;
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const test = line ? line + ' ' + word : word;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
  }
  if (line) lines.push(line);
  const lh = size * 1.3;
  const bandH = lines.length * lh + size * 0.6;
  const top = Math.min(h - bandH, Math.max(0, h * style.position - bandH / 2));
  ctx.fillStyle = style.band;
  ctx.fillRect(0, top, w, bandH);
  ctx.fillStyle = style.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, w / 2, top + size * 0.3 + lh * (i + 0.5)));
  ctx.restore();
}

/* ---------- Requests (girls ask Mum and Dad for things) ---------- */

const requestOptions = () => {
  const custom = state.family?.settings?.requestOptions;
  return Array.isArray(custom) && custom.length ? custom : DEFAULT_REQUEST_OPTIONS;
};
const parents = () => state.profiles.filter((p) => p.role === 'parent').sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
const activeRequests = () => state.requests.filter((r) => r.status === 'open' || r.status === 'on_it');
const RECENT_DAYS = 7;
const isRecent = (r) => new Date(r.updated_at || r.created_at) > new Date(Date.now() - RECENT_DAYS * DAY);

const isTalk = (r) => r.kind === 'talk';

function requestStatus(r) {
  const who = r.handled_by ? nameOf(r.handled_by) : 'Mum or Dad';
  switch (r.status) {
    case 'open': return '<span class="tag pending">Sent</span>';
    case 'on_it': return `<span class="tag neutral">${esc(who)} ${isTalk(r) ? 'will come and find you' : 'is dealing with it'}</span>`;
    case 'done': return '<span class="tag good">Done</span>';
    case 'declined': return '<span class="tag neutral">Not this time</span>';
    case 'cancelled': return '<span class="tag neutral">Cancelled</span>';
  }
  return '';
}

function requestLine(r, { forParent }) {
  const who = forParent ? `<strong>${esc(nameOf(r.child_id))}</strong> · ` : '';
  const urgent = r.urgency === 'today' && (r.status === 'open' || r.status === 'on_it');
  const reply = r.reply ? `<div class="reply">${esc(r.handled_by ? nameOf(r.handled_by) : 'Mum or Dad')}: ${esc(r.reply)}</div>` : '';
  let buttons = '';
  if (forParent && r.status === 'open' && isTalk(r)) {
    // A request to talk is never turned down: answer with a time, or go and find her.
    buttons = `<div class="req-actions"><button class="good" data-req="${r.id}" data-to="on_it">I'll come and find you</button>
      <button class="secondary" data-req="${r.id}" data-to="note">Suggest a time</button></div>`;
  } else if (forParent && r.status === 'on_it' && isTalk(r)) {
    buttons = `<div class="req-actions"><button class="good" data-req="${r.id}" data-to="done">We've talked</button></div>`;
  } else if (forParent && r.status === 'open') {
    buttons = `<div class="req-actions"><button class="secondary" data-req="${r.id}" data-to="on_it">I'll do it</button>
      <button class="good" data-req="${r.id}" data-to="done">Done</button>
      <button class="secondary" data-req="${r.id}" data-to="declined">Not now</button></div>`;
  } else if (forParent && r.status === 'on_it') {
    buttons = `<div class="req-actions"><button class="good" data-req="${r.id}" data-to="done">Done</button>
      <button class="secondary" data-req="${r.id}" data-to="note">Add a note</button></div>`;
  } else if (!forParent && r.status === 'open') {
    buttons = `<div class="when"><button class="link" data-cancel-req="${r.id}">Cancel this request</button></div>`;
  }
  return `<div class="item req ${urgent ? 'urgent' : ''}">
    ${who}<span class="req-item">${esc(r.emoji || '')} ${esc(r.item)}</span>${r.to_parent ? ` <span class="muted">· for ${esc(forParent && r.to_parent === state.me.id ? 'you' : nameOf(r.to_parent))}</span>` : ''}
    ${r.note ? `<div>${esc(r.note)}</div>` : ''}
    ${r.photo_path ? `<button class="link" data-req-photo="${esc(r.photo_path)}">📷 See photo</button>` : ''}
    <div class="when">${requestStatus(r)}${esc(REQUEST_URGENCY[r.urgency] || '')} · ${esc(fmtWhen(r.created_at))}</div>
    ${reply}${buttons}
  </div>`;
}

function childRequestsSection() {
  const mine = state.requests.filter((r) => r.child_id === state.me.id && r.status !== 'cancelled'
    && (r.status === 'open' || r.status === 'on_it' || isRecent(r)));
  return `<div class="card ask">
      <div class="row"><span><strong>Need something from Mum or Dad?</strong><br>
        <span class="muted">Clean sheets, washing, something you've run out of. Ask here and they'll get a notification.</span></span></div>
      <div class="actions" style="grid-template-columns:1fr"><button id="ask">Make a request</button></div>
      ${mine.length ? `<div class="feed">${mine.map((r) => requestLine(r, { forParent: false })).join('')}</div>` : ''}
      ${state.requests.some((r) => r.child_id === state.me.id) ? '<div class="center"><button class="link" id="all-req">All my requests</button></div>' : ''}
    </div>`;
}

function parentRequestsSection() {
  const list = activeRequests().slice().sort((a, b) =>
    (a.urgency === 'today' ? 0 : 1) - (b.urgency === 'today' ? 0 : 1) || new Date(a.created_at) - new Date(b.created_at));
  if (!list.length && !state.requests.length) return '';
  return `<h2>Requests${list.length ? ` (${list.length})` : ''}</h2>
    <div class="card feed">${list.map((r) => requestLine(r, { forParent: true })).join('') || '<p class="muted">Nothing waiting.</p>'}
      <div class="center"><button class="link" id="all-req">All requests</button></div></div>`;
}

function renderRequests() {
  const parent = isParent();
  const list = state.requests.filter((r) => parent || r.child_id === state.me.id);
  const active = list.filter((r) => r.status === 'open' || r.status === 'on_it');
  const past = list.filter((r) => !(r.status === 'open' || r.status === 'on_it'));
  $('#app').innerHTML = `${header(parent ? 'Requests' : 'My requests')}
    ${parent ? '' : '<div class="actions" style="grid-template-columns:1fr"><button id="ask">Make a request</button></div>'}
    <h2>Waiting</h2>
    <div class="card feed">${active.map((r) => requestLine(r, { forParent: parent })).join('') || '<p class="muted">Nothing waiting.</p>'}</div>
    <h2>Finished</h2>
    <div class="card feed">${past.map((r) => requestLine(r, { forParent: parent })).join('') || '<p class="muted">Nothing yet.</p>'}</div>
    <p class="muted center">Finished requests are cleared after 90 days.</p>`;
  wireHeader();
  wireRequests();
}

function wireRequests() {
  const ask = $('#ask');
  if (ask) ask.onclick = requestForm;
  const all = $('#all-req');
  if (all) all.onclick = () => go('requests');
  document.querySelectorAll('[data-req-photo]').forEach((b) => { b.onclick = () => showPhoto(b.dataset.reqPhoto, 'request-photos'); });
  document.querySelectorAll('[data-cancel-req]').forEach((b) => {
    b.onclick = () => guard(b, async () => {
      const { error } = await sb.rpc('cancel_my_request', { request_id: Number(b.dataset.cancelReq) });
      if (error) throw error;
      toast('Request cancelled');
    });
  });
  document.querySelectorAll('[data-req]').forEach((b) => {
    b.onclick = () => {
      const r = state.requests.find((x) => String(x.id) === b.dataset.req);
      const to = b.dataset.to;
      if (to === 'declined' || to === 'note') return requestReplyForm(r, to);
      guard(b, async () => {
        const { error } = await sb.from('requests').update({ status: to, handled_by: state.me.id }).eq('id', r.id);
        if (error) throw error;
        toast(to === 'done' ? `Marked done. ${nameOf(r.child_id)} will be told.` : `${nameOf(r.child_id)} will be told`);
      });
    };
  });
}

function requestForm() {
  const opts = requestOptions();
  openModal(`<h3>Make a request</h3>
    <p class="muted">Mum and Dad will get a notification. Please only ask for things you really need.</p>
    <form id="f">
      <label>What do you need?</label>
      <div class="req-grid">${opts.map((o, i) => `<button type="button" class="req-opt" data-opt="${i}"><span class="ic">${esc(o.icon || '')}</span>${esc(o.label)}</button>`).join('')}</div>
      <div id="who" class="hidden">
        <label>Who would you like to talk to?</label>
        <div class="chips">${parents().map((p) => `<button type="button" class="chip" data-to-parent="${esc(p.id)}">${esc(p.name)}</button>`).join('')}
          <button type="button" class="chip on" data-to-parent="">${esc(parents().map((p) => p.name).join(' or '))}</button></div>
        <p class="reassure" id="reassure"></p>
      </div>
      <div id="snap" class="hidden">
        <label>Add a photo (optional)</label>
        <label class="photo-pick" for="req-ph"><span id="req-ph-txt">Tap to take a photo</span>
          <input type="file" id="req-ph" accept="image/*" capture="environment"></label>
        <canvas id="req-preview" class="snap-preview hidden"></canvas>
        <div id="cap-wrap" class="hidden">
          <label for="cap">Words on the photo</label>
          <input id="cap" maxlength="80">
          <button type="button" class="link" id="ph-remove">Remove photo</button>
        </div>
      </div>
      <div id="detail" class="hidden">
        <label for="note" id="note-label">Anything to add? (optional)</label>
        <textarea id="note" maxlength="${REQUEST_NOTE_MAX}"></textarea>
      </div>
      <label>When do you need it?</label>
      <div class="chips">${Object.entries(REQUEST_URGENCY).map(([k, l]) => `<button type="button" class="chip ${k === 'soon' ? 'on' : ''}" data-urg="${k}">${esc(l)}</button>`).join('')}</div>
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" id="save" disabled>Send request</button></div>
    </form>`);
  let chosen = null;
  let urgency = 'soon';
  let toParent = '';
  let photo = null;
  const style = captionStyleFor(state.me);
  // Live preview: draw the photo and caption into the form's canvas.
  let previewImg = null;
  const preview = () => {
    const c = $('#req-preview');
    if (!previewImg) { c.classList.add('hidden'); return; }
    const scale = Math.min(1, 900 / Math.max(previewImg.naturalWidth, previewImg.naturalHeight));
    c.width = Math.round(previewImg.naturalWidth * scale);
    c.height = Math.round(previewImg.naturalHeight * scale);
    const ctx = c.getContext('2d');
    ctx.drawImage(previewImg, 0, 0, c.width, c.height);
    drawCaption(ctx, c.width, c.height, $('#cap').value, style);
    drawStamp(ctx, c.width, c.height, new Date(), myStamp());
    c.classList.remove('hidden');
  };
  $('#req-ph').onchange = () => {
    photo = $('#req-ph').files[0] || null;
    if (!photo) return;
    const img = new Image();
    img.onload = () => { previewImg = img; preview(); };
    img.src = URL.createObjectURL(photo);
    if (!$('#cap').value && chosen) $('#cap').value = chosen.caption || chosen.label;
    $('#cap-wrap').classList.remove('hidden');
    $('#req-ph-txt').textContent = 'Retake photo';
  };
  $('#cap').oninput = preview;
  $('#ph-remove').onclick = () => {
    photo = null; previewImg = null; $('#req-ph').value = ''; $('#cap').value = '';
    $('#cap-wrap').classList.add('hidden'); $('#req-ph-txt').textContent = 'Tap to take a photo'; preview();
  };
  document.querySelectorAll('[data-to-parent]').forEach((b) => {
    b.onclick = () => { document.querySelectorAll('[data-to-parent]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); toParent = b.dataset.toParent; };
  });
  document.querySelectorAll('[data-opt]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-opt]').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      chosen = opts[Number(b.dataset.opt)];
      $('#detail').classList.remove('hidden');
      $('#who').classList.toggle('hidden', !chosen.chooseParent);
      $('#snap').classList.remove('hidden');
      if (photo && !$('#cap').value) { $('#cap').value = chosen.caption || chosen.label; preview(); }
      $('#reassure').textContent = chosen.reassure || '';
      $('#note-label').textContent = chosen.ask || 'Anything to add? (optional)';
      $('#note').placeholder = chosen.placeholder || '';
      $('#note').required = !!chosen.required;
      $('#save').disabled = false;
      if (chosen.ask) $('#note').focus();
    };
  });
  document.querySelectorAll('[data-urg]').forEach((b) => {
    b.onclick = () => { document.querySelectorAll('[data-urg]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); urgency = b.dataset.urg; };
  });
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    if (!chosen) return toast('Choose what you need first');
    const note = $('#note').value.trim();
    if (chosen.required && !note) return toast('Please add a few words so Mum and Dad know what you need');
    const btn = $('#save');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const to = chosen.chooseParent && toParent ? toParent : null;
      let photoPath = null;
      if (photo) {
        const caption = $('#cap').value;
        const blob = await shrinkPhoto(photo, { decorate: (ctx, w, h) => drawCaption(ctx, w, h, caption, style), stamp: true });
        photoPath = `${state.me.family_id}/${state.me.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const up = await sb.storage.from('request-photos').upload(photoPath, blob, { contentType: 'image/jpeg' });
        if (up.error) throw up.error;
      }
      const { error } = await sb.from('requests').insert({ kind: chosen.key || null, item: chosen.label, emoji: chosen.icon || null, note: note || null, urgency, to_parent: to, photo_path: photoPath });
      if (error) {
        if (photoPath) await sb.storage.from('request-photos').remove([photoPath]); // don't leave an unused photo behind
        throw error;
      }
      closeModal();
      await loadAll();
      toast(to ? `Sent to ${nameOf(to)}` : 'Sent to Mum and Dad');
    } catch (err) { toast('Could not send: ' + err.message); btn.disabled = false; btn.textContent = 'Send request'; }
  };
}

function requestReplyForm(r, mode) {
  const decline = mode === 'declined';
  const title = decline ? 'Not now' : isTalk(r) ? 'Suggest a time' : 'Add a note';
  openModal(`<h3>${title}: ${esc(r.item)}</h3>
    <p class="muted">${esc(nameOf(r.child_id))} will get a notification with your note.</p>
    <form id="f">
      <label for="note">${decline ? 'Why not, or when instead? (optional)' : 'Note'}</label>
      <textarea id="note" maxlength="${REQUEST_NOTE_MAX}" ${decline ? '' : 'required'} placeholder="${decline ? 'e.g. We will go shopping on Saturday' : isTalk(r) ? 'e.g. After dinner tonight, just us two' : 'e.g. Will do it after dinner'}">${esc(r.reply || '')}</textarea>
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" id="save">${decline ? 'Send' : 'Save note'}</button></div>
    </form>`);
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    $('#save').disabled = true;
    const patch = { reply: $('#note').value.trim() || null, handled_by: state.me.id };
    if (decline) patch.status = 'declined';
    const { error } = await sb.from('requests').update(patch).eq('id', r.id);
    closeModal();
    if (error) return toast('Could not save: ' + error.message);
    await loadAll();
    toast('Sent');
  };
}

/* ---------- Records ---------- */

function weeksBetween(from, to) {
  const out = [];
  const w = weekStart(from);
  while (w <= to) { out.push(new Date(w)); w.setDate(w.getDate() + 7); }
  return out.reverse();
}

function renderRecords() {
  const sel = state.recordsChild;
  const kids = children();
  const inScope = (e) => sel === 'all' || e.child_id === sel;
  const evs = state.events.filter(inScope);
  const firstDate = kids.length ? new Date(Math.min(...kids.map((k) => new Date(k.created_at).getTime()))) : new Date();
  const weeks = weeksBetween(firstDate, new Date());
  const inWeek = (e, w) => { const t = new Date(e.created_at); const end = new Date(w); end.setDate(end.getDate() + 7); return t >= w && t < end; };
  const pts = (e) => e.kind === 'point' && live(e);
  const wk = (w) => w.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  let table;
  if (sel === 'all') {
    table = `<table class="board"><tr><td><strong>Week of</strong></td>${kids.map((k) => `<td class="num">${esc(k.name)}</td>`).join('')}</tr>
      ${weeks.map((w) => `<tr><td>${wk(w)}</td>${kids.map((k) => `<td class="num">${state.events.filter((e) => e.child_id === k.id && pts(e) && inWeek(e, w)).length}</td>`).join('')}</tr>`).join('')}</table>
      <p class="muted">Points per week (cancelled points not counted).</p>`;
  } else {
    table = `<table class="board"><tr><td><strong>Week of</strong></td><td class="num">Points</td><td class="num">Room</td><td class="num">Chores</td><td class="num">Earned</td></tr>
      ${weeks.map((w) => {
        const we = evs.filter((e) => inWeek(e, w));
        const room = we.filter((e) => e.kind === 'room' && live(e)).sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
        const chores = we.filter((e) => e.kind === 'chore' && e.status === 'approved');
        const earned = chores.reduce((s, e) => s + Number(e.amount || 0), 0);
        return `<tr><td>${wk(w)}</td><td class="num">${we.filter(pts).length}</td><td class="num">${room ? { passed: '✓', failed: '✗', pending: '…' }[room.status] || '' : '–'}</td><td class="num">${chores.length}</td><td class="num">${money(earned)}</td></tr>`;
      }).join('')}</table>`;
  }

  const fourWeeksAgo = new Date(weekStart().getTime() - 3 * 7 * DAY);
  const reasons = {};
  evs.filter(pts).forEach((e) => {
    const r = e.category || 'Other (typed reason)';
    reasons[r] = reasons[r] || { all: 0, recent: 0 };
    reasons[r].all += 1;
    if (new Date(e.created_at) >= fourWeeksAgo) reasons[r].recent += 1;
  });
  const reasonRows = Object.entries(reasons).sort((a, b) => b[1].all - a[1].all)
    .map(([r, n]) => `<tr><td>${esc(r)}</td><td class="num">${n.recent}</td><td class="num">${n.all}</td></tr>`).join('');

  const photos = evs.filter((e) => e.photo_path).slice(0, state.photoLimit || 24);

  $('#app').innerHTML = `${header('Records')}
    <div class="chips">${[['all', 'Everyone'], ...kids.map((k) => [k.id, k.name])].map(([id, n]) =>
      `<button class="chip ${sel === id ? 'on' : ''}" data-sel="${esc(id)}">${esc(n)}</button>`).join('')}</div>
    <h2>Week by week</h2><div class="card">${table}</div>
    <h2>Points by reason</h2>
    <div class="card">${reasonRows ? `<table class="board"><tr><td></td><td class="num">Last 4 wks</td><td class="num">All time</td></tr>${reasonRows}</table>` : '<p class="muted">No points yet.</p>'}</div>
    <h2>Photos</h2>
    <div class="card"><div class="gallery">${photos.map((e) => `<figure data-full="${esc(e.photo_path)}"><div class="thumb" data-thumb="${esc(e.photo_path)}"></div>
      <figcaption>${esc(nameOf(e.child_id))} · ${esc({ point: 'Point', shoutout: 'Shout-out', chore: 'Chore', room: 'Room' }[e.kind] || e.kind)}${e.status === 'cancelled' ? ' (cancelled)' : ''}<br>${esc(fmtWhen(e.created_at))}</figcaption></figure>`).join('') || '<p class="muted">No photos yet.</p>'}</div>
      ${evs.filter((e) => e.photo_path).length > photos.length ? '<div class="center"><button class="link" id="more">Show more</button></div>' : ''}</div>
    <h2>Export</h2>
    <div class="card"><p class="muted">Everything, including cancelled items and "Who did this?" outcomes, as a spreadsheet file you can open in Excel.</p>
      <div class="actions" style="grid-template-columns:1fr"><button id="csv">Download spreadsheet (CSV)</button></div></div>`;
  wireHeader();
  document.querySelectorAll('[data-sel]').forEach((b) => { b.onclick = () => { state.recordsChild = b.dataset.sel; state.photoLimit = 24; render(); }; });
  document.querySelectorAll('[data-full]').forEach((f) => { f.onclick = () => showPhoto(f.dataset.full); });
  const more = $('#more');
  if (more) more.onclick = () => { state.photoLimit = (state.photoLimit || 24) + 24; render(); };
  $('#csv').onclick = downloadCsv;
  const paths = photos.map((e) => e.photo_path);
  if (paths.length) {
    sb.storage.from('photos').createSignedUrls(paths, 600).then(({ data }) => {
      (data || []).forEach((d) => {
        if (!d.signedUrl) return;
        document.querySelectorAll(`[data-thumb="${CSS.escape(d.path)}"]`).forEach((el) => { el.style.backgroundImage = `url("${d.signedUrl}")`; });
      });
    });
  }
}

function downloadCsv() {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Date', 'Time', 'Week starting', 'Girl', 'Type', 'Status', 'Reason / note', 'Category', 'Amount (£)', 'Given by', 'Reviewed by', 'Note from Mum or Dad', 'Has photo']];
  state.events.slice().sort((a, b) => new Date(a.created_at) - new Date(b.created_at)).forEach((e) => {
    const d = new Date(e.created_at);
    rows.push([d.toLocaleDateString('en-GB'), d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), weekStart(d).toLocaleDateString('en-GB'),
      nameOf(e.child_id), e.kind, e.status, e.note || '', e.category || '', Number(e.amount || 0).toFixed(2),
      nameOf(e.created_by), e.reviewed_by ? nameOf(e.reviewed_by) : '', e.review_note || '', e.photo_path ? 'Yes' : 'No']);
  });
  rows.push([]);
  rows.push(['Who did this? cases']);
  rows.push(['Date', 'Problem', ...children().map((k) => k.name + ' answered'), 'Outcome']);
  state.cases.slice().reverse().forEach((c) => {
    rows.push([new Date(c.created_at).toLocaleDateString('en-GB'), c.note || '',
      ...caseAnswers(c).map((a) => (a.answer === 'me' ? 'It was me' : a.answer === 'not_me' ? 'Not me' : 'No answer')), c.resolution || (c.status === 'open' ? 'Open' : '')]);
  });
  const csv = '\ufeff' + rows.map((r) => r.map(q).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `family-points-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/* ---------- forms ---------- */

function photoPicker(id, label) {
  // capture="environment" opens the camera directly on iPhone, so old photos can't be reused.
  return `<label class="photo-pick" for="${id}"><span id="${id}-txt">${esc(label)}</span>
    <input type="file" id="${id}" accept="image/*" capture="environment"></label>`;
}

function wirePicker(id, presetFile = null) {
  const input = $('#' + id);
  let current = presetFile;
  const show = (f) => {
    const holder = $('#' + id + '-txt');
    holder.innerHTML = '';
    const img = document.createElement('img');
    img.src = URL.createObjectURL(f);
    holder.appendChild(img);
  };
  if (presetFile) show(presetFile);
  input.onchange = () => {
    const f = input.files[0];
    if (!f) return;
    current = f;
    show(f);
  };
  return () => current;
}

async function givePoint(childId, category, note, photoPath) {
  const before = pointsThisWeek(childId).length;
  await addEvent({ kind: 'point', child_id: childId, category, note, photo_path: photoPath });
  if (before + 1 === POINT_LIMIT) {
    const child = state.profiles.find((p) => p.id === childId);
    const end = new Date(Date.now() + LOCKDOWN_DAYS * DAY);
    await loadAll();
    openModal(`<h3>${esc(child.name)} has hit ${POINT_LIMIT} points</h3>
      <p>Phone lockdown runs until <strong>${esc(fmtDay(end))}</strong>.</p>
      <p>On your iPhone: <strong>Settings → Screen Time → ${esc(child.name)} → Downtime</strong> and switch Downtime on.
      Check <strong>Communication Limits</strong> allows Mum and Dad during Downtime.</p>
      <p class="muted">The app will remind you when it's time to switch it off.</p>
      <div class="foot"><button id="ok">Done</button></div>`);
    $('#ok').onclick = closeModal;
  }
}

function pointForm(child) {
  openModal(`<h3>Point for ${esc(child.name)}</h3>
    <form id="f">
      <label>Quick reasons</label>
      <div class="chips">${CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <label for="note">Reason</label>
      <textarea id="note" required placeholder="What happened?"></textarea>
      <label>Photo (optional)</label>
      ${photoPicker('ph', 'Tap to take a photo')}
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="bad" id="save">Give point</button></div>
    </form>`);
  let category = null;
  document.querySelectorAll('[data-cat]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-cat]').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      category = b.dataset.cat;
      if (!$('#note').value.trim()) $('#note').value = category;
    };
  });
  const getFile = wirePicker('ph');
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('#save');
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const file = getFile();
      const path = file ? await uploadPhoto(file) : null;
      closeModal();
      await givePoint(child.id, category, $('#note')?.value?.trim() || category, path);
      await loadAll();
      toast('Point given');
    } catch (err) {
      toast('Could not save: ' + err.message);
      btn.disabled = false;
      btn.textContent = 'Give point';
    }
  };
}

function shoutForm(child) {
  openModal(`<h3>Shout-out for ${esc(child.name)}</h3>
    <form id="f">
      <label for="note">What did she do well?</label>
      <textarea id="note" required></textarea>
      <label>Photo (optional)</label>
      ${photoPicker('ph', 'Tap to take a photo')}
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="good" id="save">Send</button></div>
    </form>`);
  const getFile = wirePicker('ph');
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const btn = $('#save');
    btn.disabled = true;
    try {
      const file = getFile();
      const path = file ? await uploadPhoto(file) : null;
      await addEvent({ kind: 'shoutout', child_id: child.id, note: $('#note').value.trim(), photo_path: path });
      closeModal();
      await loadAll();
      toast('Shout-out sent');
    } catch (err) { toast('Could not save: ' + err.message); btn.disabled = false; }
  };
}

function moneyForm(child) {
  const bal = balanceFor(child.id);
  openModal(`<h3>Pocket money: ${esc(child.name)}</h3>
    <p class="muted">Current balance ${money(bal)}</p>
    <form id="f">
      <label for="type">What is this?</label>
      <select id="type">
        <option value="deduct">Take money off</option>
        <option value="add">Add money</option>
        <option value="paid">Paid in Rooster (clears balance)</option>
      </select>
      <label for="amt">Amount (£)</label>
      <input id="amt" type="number" inputmode="decimal" step="0.01" min="0" value="1.00">
      <label for="note">Note</label>
      <input id="note" placeholder="Optional">
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" id="save">Save</button></div>
    </form>`);
  $('#type').onchange = () => { if ($('#type').value === 'paid') $('#amt').value = Math.max(0, bal).toFixed(2); };
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const type = $('#type').value;
    const amt = Math.abs(Number($('#amt').value || 0));
    if (!amt) return toast('Enter an amount');
    const signed = type === 'add' ? amt : -amt;
    const defaultNote = { deduct: 'Money taken off', add: 'Money added', paid: 'Paid in Rooster' }[type];
    $('#save').disabled = true;
    try {
      await addEvent({ kind: 'money', child_id: child.id, amount: signed, note: $('#note').value.trim() || defaultNote, category: type });
      closeModal();
      await loadAll();
      toast('Saved');
    } catch (err) { toast('Could not save: ' + err.message); $('#save').disabled = false; }
  };
}

function choiceForm(child) {
  openModal(`<h3>${esc(child.name)} uses a choice</h3>
    <form id="f">
      <label for="note">What did she choose?</label>
      <input id="note" required placeholder="e.g. Friday takeaway: pizza">
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" id="save">Save</button></div>
    </form>`);
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    $('#save').disabled = true;
    try {
      await addEvent({ kind: 'choice_spent', child_id: child.id, note: $('#note').value.trim() });
      closeModal();
      await loadAll();
      toast('Choice used');
    } catch (err) { toast('Could not save: ' + err.message); $('#save').disabled = false; }
  };
}

// presetFile: the photo she's just taken with the camera-first buttons. She can still retake it here.
function submitPhotoForm(kind, presetFile = null) {
  const isChore = kind === 'chore';
  openModal(`<h3>${isChore ? 'Chore done' : 'Room photo'}</h3>
    <form id="f">
      ${isChore ? '<label for="note">What did you do?</label><input id="note" required placeholder="e.g. Emptied the dishwasher">' : '<p class="muted">Show the whole room: floor, bed, no dishes, clothes in the basket.</p>'}
      <label>Photo</label>
      ${photoPicker('ph', 'Tap to open the camera')}
      ${myStamp().stamp === 'off' ? '' : `<p class="muted">The date and time are added when you send it.${presetFile ? ' Tap the photo to retake it.' : ''}</p>`}
      <div class="foot"><button type="button" class="secondary" id="cancel">Cancel</button><button type="submit" class="good" id="save">Send</button></div>
    </form>`);
  const getFile = wirePicker('ph', presetFile);
  $('#cancel').onclick = closeModal;
  $('#f').onsubmit = async (ev) => {
    ev.preventDefault();
    const file = getFile();
    if (!file) return toast('Take a photo first');
    const btn = $('#save');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const path = await uploadPhoto(file, { stamp: true });
      await addEvent({
        kind,
        child_id: state.me.id,
        created_by: state.me.id,
        status: 'pending',
        note: isChore ? $('#note').value.trim() : null,
        photo_path: path,
      });
      closeModal();
      await loadAll();
      toast('Sent to Mum and Dad');
    } catch (err) { toast('Could not send: ' + err.message); btn.disabled = false; btn.textContent = 'Send'; }
  };
}

// Camera first: tap the button, take the photo, then check it and send.
// The file input lives outside #app so a refresh while the camera is open can't remove it.
function quickCamera(kind) {
  let cam = document.getElementById('quick-cam');
  if (!cam) {
    cam = document.createElement('input');
    Object.assign(cam, { type: 'file', id: 'quick-cam', accept: 'image/*', className: 'hidden' });
    cam.setAttribute('capture', 'environment');
    document.body.appendChild(cam);
  }
  cam.onchange = () => { const f = cam.files[0]; cam.value = ''; if (f) submitPhotoForm(kind, f); };
  cam.click();
}

/* ---------- start ---------- */

(async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  const cfg = window.APP_CONFIG || {};
  if (!cfg.url || cfg.url.startsWith('PASTE')) {
    $('#app').innerHTML = '<div class="card">Setup needed: add your Supabase details to config.js.</div>';
    return;
  }
  sb = window.supabase.createClient(cfg.url, cfg.key);
  // Refresh when the app comes back to the front, and every minute while open.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.me) loadAll(); });
  setInterval(() => { if (!document.hidden && state.me && $('#modal').classList.contains('hidden')) loadAll(); }, 60000);
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return renderLogin();
  await loadAll();
})();

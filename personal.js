/* Personal touches: each person's colour, picture and photo date stamp, plus gentle streaks
   and her own room-photo history. Loaded before app.js and uses its helpers ($, esc, state, sb) at run time.
   The lists below are the only choices offered; edit them here. */

// Colours that stay readable with white text on them (all pass WCAG AA contrast).
const THEME_ACCENTS = [
  { key: 'navy', name: 'Navy', color: '#1f3b4d' },
  { key: 'ocean', name: 'Ocean', color: '#1f5f99' },
  { key: 'teal', name: 'Teal', color: '#0f6b6b' },
  { key: 'sage', name: 'Sage', color: '#3f6b58' },
  { key: 'forest', name: 'Forest', color: '#2f6b3a' },
  { key: 'bronze', name: 'Bronze', color: '#8a4b14' },
  { key: 'wine', name: 'Wine', color: '#7a2f3a' },
  { key: 'berry', name: 'Berry', color: '#9c2f5a' },
  { key: 'plum', name: 'Plum', color: '#6a3d7a' },
  { key: 'indigo', name: 'Indigo', color: '#4b4f9e' },
  { key: 'slate', name: 'Slate', color: '#4a5560' },
];
const DEFAULT_ACCENT = 'navy';

// Icons for things she's into.
const THEME_ICONS = ['🌙', '☀️', '⭐', '🌿', '🌸', '🌻', '🍀', '🌊', '🏔️', '🦋', '🐾', '🐴', '🐱', '🐶',
  '🎨', '📚', '🎵', '🎹', '🎸', '🎧', '📷', '⚽', '🏊', '🤸', '🩰', '🏐', '🎾', '🚴', '🧁', '☕', '🧶', '✏️'];

// Fonts for the date stamp. All built into iPhones, so nothing is downloaded from anyone else.
// Other phones fall back to the nearest match after the comma.
const STAMP_FONTS = [
  { key: 'system', name: 'Clean', css: '-apple-system, "Segoe UI", Roboto, sans-serif' },
  { key: 'avenir', name: 'Avenir', css: '"Avenir Next", Avenir, "Segoe UI", sans-serif' },
  { key: 'futura', name: 'Futura', css: 'Futura, "Century Gothic", "Trebuchet MS", sans-serif' },
  { key: 'gill', name: 'Gill Sans', css: '"Gill Sans", "Gill Sans MT", Calibri, sans-serif' },
  { key: 'rockwell', name: 'Rockwell', css: 'Rockwell, "Roboto Slab", serif' },
  { key: 'georgia', name: 'Georgia', css: 'Georgia, serif' },
  { key: 'baskerville', name: 'Baskerville', css: 'Baskerville, "Baskerville Old Face", Georgia, serif' },
  { key: 'didot', name: 'Didot', css: 'Didot, "Bodoni 72", "Times New Roman", serif' },
  { key: 'typewriter', name: 'Typewriter', css: '"American Typewriter", "Courier New", monospace' },
  { key: 'courier', name: 'Courier', css: '"Courier New", Courier, monospace' },
  { key: 'digital', name: 'Digital', css: 'Menlo, Consolas, "Roboto Mono", monospace' },
  { key: 'noteworthy', name: 'Noteworthy', css: 'Noteworthy, "Segoe Print", cursive' },
  { key: 'bradley', name: 'Handwritten', css: '"Bradley Hand", "Segoe Script", cursive' },
  { key: 'script', name: 'Script', css: '"Snell Roundhand", "Brush Script MT", cursive' },
];
const STAMP_STYLES = { label: 'On a colour label', plain: 'White text', film: 'Old camera', off: 'No stamp' };
const STAMP_FORMATS = { short: 'Sun 13 Dec · 15:12', long: 'Sunday 13 December, 3:12pm', digits: '13.12.26  15:12' };
const STAMP_CORNERS = { top_left: '↖ Top left', top_right: '↗ Top right', bottom_left: '↙ Bottom left', bottom_right: '↘ Bottom right' };

// Quick notes Mum or Dad can add when they check a photo.
const REVIEW_QUICK_NOTES = ['Looks great', 'Thank you', 'Much better', 'Really proud of you', 'Nearly there'];
const REVIEW_NOTE_MAX = 140;
const AVATAR_URL_TTL = 3600; // seconds a signed profile-photo link lasts

/* ---------- plain functions (no screen code), safe to reuse in tests or a native app ---------- */

function accentByKey(key) {
  return THEME_ACCENTS.find((a) => a.key === key) || THEME_ACCENTS.find((a) => a.key === DEFAULT_ACCENT);
}

// Mix a colour with white: amount 0 = colour, 1 = white.
function tint(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(mix).map((c) => c.toString(16).padStart(2, '0')).join('');
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function stampText(date, format) {
  const d = new Date(date);
  if (format === 'long') {
    const day = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const h = d.getHours();
    const time = `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
    return `${day}, ${time}`;
  }
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (format === 'digits') {
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}  ${time}`;
  }
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} · ${time}`;
}

// Days since the last point (or since joining), and the longest such run ever.
// pointTimes: millisecond times of live points. A missed day just starts a new run; the best is kept.
function cleanDayStreak(pointTimes, joinedAt, now = Date.now()) {
  const day = 24 * 60 * 60 * 1000;
  const marks = [new Date(joinedAt).getTime(), ...pointTimes].filter((t) => t <= now).sort((a, b) => a - b);
  let best = 0;
  for (let i = 1; i < marks.length; i++) best = Math.max(best, Math.floor((marks[i] - marks[i - 1]) / day));
  const current = Math.floor((now - marks[marks.length - 1]) / day);
  return { current, best: Math.max(best, current) };
}

// Sundays in a row with the room photo sent on time and not failed.
// rooms: [{ created_at, status }] (live room photos only). This week only counts once it's sent,
// so before the deadline an unsent photo doesn't break anything.
function roomPhotoStreak(rooms, joinedAt, deadline, now = new Date()) {
  const weekOf = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d; };
  const okWeeks = new Set();
  rooms.forEach((r) => {
    if (r.status === 'failed') return;
    const w = weekOf(r.created_at);
    const due = new Date(w);
    due.setHours(deadline.hour, deadline.minute, 0, 0);
    if (new Date(r.created_at) <= due) okWeeks.add(w.getTime());
  });
  const weeks = [];
  const w = weekOf(joinedAt);
  const thisWeek = weekOf(now);
  while (w <= thisWeek) { weeks.push(new Date(w)); w.setDate(w.getDate() + 7); }
  const dueNow = new Date(thisWeek);
  dueNow.setHours(deadline.hour, deadline.minute, 0, 0);
  let run = 0;
  let best = 0;
  let current = 0;
  weeks.forEach((wk, i) => {
    const last = i === weeks.length - 1;
    if (okWeeks.has(wk.getTime())) run += 1;
    else if (!(last && now < dueNow)) run = 0; // this week isn't over yet: don't break the run
    best = Math.max(best, run);
    if (last) current = run;
  });
  return { current, best };
}

/* ---------- data ---------- */

const themeOf = (id) => (state.themes || []).find((t) => t.profile_id === id) || {};
const accentOf = (id) => accentByKey(themeOf(id).accent);

async function loadThemes() {
  const t = await sb.from('personal_themes').select('*');
  state.themes = t.error ? [] : t.data; // tolerate the table not existing yet (before update 4)
  state.avatarUrls = state.avatarUrls || {};
  const now = Date.now();
  const need = state.themes
    .filter((x) => x.avatar === 'photo' && x.photo_path)
    .map((x) => x.photo_path)
    .filter((p) => !state.avatarUrls[p] || state.avatarUrls[p].expires < now + 60000);
  if (need.length) {
    const { data } = await sb.storage.from('photos').createSignedUrls(need, AVATAR_URL_TTL);
    (data || []).forEach((d) => { if (d.signedUrl) state.avatarUrls[d.path] = { url: d.signedUrl, expires: now + AVATAR_URL_TTL * 1000 }; });
  }
}

async function saveTheme(patch) {
  const { error } = await sb.from('personal_themes').upsert({ profile_id: state.me.id, ...patch }, { onConflict: 'profile_id' });
  if (error) throw error;
}

/* ---------- small pieces of screen ---------- */

function avatarHtml(profile, size = 'md') {
  if (!profile) return '';
  const t = themeOf(profile.id);
  const a = accentOf(profile.id);
  const photo = t.avatar === 'photo' && t.photo_path && state.avatarUrls?.[t.photo_path]?.url;
  const inner = photo
    ? `<img src="${esc(photo)}" alt="">`
    : t.avatar === 'icon' && t.icon ? `<span class="av-ic">${esc(t.icon)}</span>` : esc((profile.name || '?').slice(0, 1).toUpperCase());
  return `<span class="avatar ${size}" style="--accent:${a.color};--accent-soft:${tint(a.color, 0.85)}" aria-hidden="true">${inner}</span>`;
}

// Her colour becomes the app's main colour on her phone.
function applyMyTheme() {
  if (!state.me) return;
  const a = accentOf(state.me.id);
  const root = document.documentElement.style;
  root.setProperty('--brand', a.color);
  root.setProperty('--brand-soft', tint(a.color, 0.88));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', a.color);
}

function streaksFor(child) {
  const pts = state.events.filter((e) => e.kind === 'point' && e.child_id === child.id && live(e)).map((e) => new Date(e.created_at).getTime());
  const rooms = state.events.filter((e) => e.kind === 'room' && e.child_id === child.id && live(e));
  return { clean: cleanDayStreak(pts, child.created_at), room: roomPhotoStreak(rooms, child.created_at, ROOM_DEADLINE) };
}

// Gentle wording: a broken run is a fresh start, and the best run is always remembered.
function streakCard(child, { own }) {
  const { clean, room } = streaksFor(child);
  const you = own ? 'you' : child.name;
  const cleanTxt = clean.current > 0
    ? `<strong>${clean.current} day${clean.current === 1 ? '' : 's'}</strong> without a point`
    : 'Fresh start today';
  const cleanBest = clean.best > clean.current ? `Best run: ${clean.best} days` : clean.current > 1 ? (own ? 'Your best run yet' : 'Best run yet') : '';
  const roomTxt = room.current > 0
    ? `<strong>${room.current} Sunday${room.current === 1 ? '' : 's'}</strong> in a row, room photo on time`
    : own ? 'Room photo run starts this Sunday' : 'No room photo run at the moment';
  const roomBest = room.best > room.current ? `Best: ${room.best} in a row` : '';
  return `<div class="card streaks">
    <div class="streak"><span class="s-ic">🌱</span><span>${cleanTxt}${cleanBest ? `<br><span class="muted">${esc(cleanBest)}</span>` : ''}</span></div>
    <div class="streak"><span class="s-ic">📷</span><span>${roomTxt}${roomBest ? `<br><span class="muted">${esc(roomBest)}</span>` : ''}</span></div>
    ${own ? '' : `<p class="muted">Worth a mention to ${esc(you)} when a run is going well.</p>`}
  </div>`;
}

function myRoomPhotos(childId) {
  return state.events.filter((e) => e.kind === 'room' && e.child_id === childId && e.photo_path && live(e));
}

function roomGallery(list) {
  const mark = { passed: '✓ Passed', failed: 'Failed', pending: 'Waiting' };
  return `<div class="gallery">${list.map((e) => `<figure data-full="${esc(e.photo_path)}"><div class="thumb" data-thumb="${esc(e.photo_path)}"></div>
    <figcaption>${esc(new Date(e.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))} · ${esc(mark[e.status] || '')}</figcaption></figure>`).join('')}</div>`;
}

function wireGallery(list) {
  document.querySelectorAll('[data-full]').forEach((f) => { f.onclick = () => showPhoto(f.dataset.full); });
  const paths = list.map((e) => e.photo_path);
  if (!paths.length) return;
  sb.storage.from('photos').createSignedUrls(paths, 600).then(({ data }) => {
    (data || []).forEach((d) => {
      if (!d.signedUrl) return;
      document.querySelectorAll(`[data-thumb="${CSS.escape(d.path)}"]`).forEach((el) => { el.style.backgroundImage = `url("${d.signedUrl}")`; });
    });
  });
}

function myRoomSection() {
  const list = myRoomPhotos(state.me.id);
  if (!list.length) return '';
  return `<h2>My room over time</h2><div class="card">${roomGallery(list.slice(0, 6))}
    ${list.length > 6 ? `<div class="center"><button class="link" id="my-room">See all ${list.length}</button></div>` : ''}</div>`;
}

function renderMyRoom() {
  const list = myRoomPhotos(state.me.id);
  $('#app').innerHTML = `${header('My room over time')}
    <p class="muted">Every room photo you've sent, newest first. They stay private to the family.</p>
    <div class="card">${list.length ? roomGallery(list) : '<p class="muted">No room photos yet.</p>'}</div>`;
  wireHeader();
  wireGallery(list);
}

/* ---------- the "Make it yours" screen ---------- */

function renderTheme() {
  const me = state.me;
  const t = themeOf(me.id);
  const draft = state.themeDraft || (state.themeDraft = {
    accent: t.accent || DEFAULT_ACCENT, icon: t.icon || null, avatar: t.avatar || 'initial', photo_path: t.photo_path || null,
    stamp: t.stamp || 'label', stamp_font: t.stamp_font || 'system', stamp_format: t.stamp_format || 'short', stamp_corner: t.stamp_corner || 'bottom_left',
  });
  const a = accentByKey(draft.accent);
  // Preview uses the draft, not what's saved.
  const saved = state.themes;
  state.themes = [...(saved || []).filter((x) => x.profile_id !== me.id), { ...t, ...draft, profile_id: me.id }];
  const preview = avatarHtml(me, 'lg');
  state.themes = saved;
  const chips = (name, opts, cur) => Object.entries(opts).map(([k, l]) =>
    `<button type="button" class="chip ${cur === k ? 'on' : ''}" data-${name}="${esc(k)}">${esc(l)}</button>`).join('');

  $('#app').innerHTML = `${header('Make it yours')}
    <div class="card theme-preview" style="--accent:${a.color}">
      ${preview}<div><div class="name">${esc(me.name)}</div><div class="muted">${esc(a.name)}</div></div>
    </div>

    <h2>Your colour</h2>
    <div class="card"><div class="swatches">${THEME_ACCENTS.map((x) =>
      `<button type="button" class="swatch ${draft.accent === x.key ? 'on' : ''}" data-accent="${x.key}" style="background:${x.color}" aria-label="${esc(x.name)}" title="${esc(x.name)}"></button>`).join('')}</div>
      <p class="muted">Buttons and your picture use this colour on your phone. Everyone sees it on your card.</p></div>

    <h2>Your picture</h2>
    <div class="card">
      <div class="chips">${chips('avatar', { initial: 'First letter', icon: 'An icon', photo: 'A photo' }, draft.avatar)}</div>
      ${draft.avatar === 'icon' ? `<div class="icon-grid">${THEME_ICONS.map((ic) =>
        `<button type="button" class="icon-opt ${draft.icon === ic ? 'on' : ''}" data-icon="${esc(ic)}">${esc(ic)}</button>`).join('')}</div>` : ''}
      ${draft.avatar === 'photo' ? `<label class="photo-pick" for="av-file"><span>${draft.photo_path ? 'Choose a different photo' : 'Choose or take a photo'}</span>
        <input type="file" id="av-file" accept="image/*"></label>
        <p class="muted">Only your family can see it. It's cropped to a square, and location details are removed.</p>` : ''}
    </div>

    <h2>Date stamp on your photos</h2>
    <div class="card">
      <canvas id="stamp-preview" class="stamp-preview" width="360" height="480"></canvas>
      <label>Style</label><div class="chips">${chips('stamp', STAMP_STYLES, draft.stamp)}</div>
      ${draft.stamp === 'off' ? '' : `
      <label>Font</label>
      <div class="font-grid">${STAMP_FONTS.map((f) =>
        `<button type="button" class="font-opt ${draft.stamp_font === f.key ? 'on' : ''}" data-font="${f.key}" style="font-family:${esc(f.css)}">${esc(f.name)}</button>`).join('')}</div>
      <label>Date</label><div class="chips">${chips('format', STAMP_FORMATS, draft.stamp_format)}</div>
      <label>Corner</label><div class="chips">${chips('corner', STAMP_CORNERS, draft.stamp_corner)}</div>`}
      <p class="muted">The date and time are always when you actually sent the photo. You choose how it looks.</p>
    </div>

    <div class="actions"><button class="secondary" id="t-cancel">Cancel</button><button id="t-save">Save</button></div>`;
  wireHeader();
  drawStampPreview(draft);
  const set = (k, v) => { draft[k] = v; renderTheme(); };
  document.querySelectorAll('[data-accent]').forEach((b) => { b.onclick = () => set('accent', b.dataset.accent); });
  document.querySelectorAll('[data-avatar]').forEach((b) => { b.onclick = () => set('avatar', b.dataset.avatar); });
  document.querySelectorAll('[data-icon]').forEach((b) => { b.onclick = () => set('icon', b.dataset.icon); });
  document.querySelectorAll('[data-stamp]').forEach((b) => { b.onclick = () => set('stamp', b.dataset.stamp); });
  document.querySelectorAll('[data-font]').forEach((b) => { b.onclick = () => set('stamp_font', b.dataset.font); });
  document.querySelectorAll('[data-format]').forEach((b) => { b.onclick = () => set('stamp_format', b.dataset.format); });
  document.querySelectorAll('[data-corner]').forEach((b) => { b.onclick = () => set('stamp_corner', b.dataset.corner); });
  const file = $('#av-file');
  if (file) file.onchange = () => { if (file.files[0]) { draft.newPhoto = file.files[0]; draft.previewUrl = URL.createObjectURL(file.files[0]); showNewAvatar(draft); } };
  if (draft.previewUrl) showNewAvatar(draft);
  $('#t-cancel').onclick = () => { state.themeDraft = null; go('home'); };
  $('#t-save').onclick = () => saveThemeDraft(draft);
}

function showNewAvatar(draft) {
  const av = document.querySelector('.theme-preview .avatar');
  if (av) av.innerHTML = `<img src="${esc(draft.previewUrl)}" alt="">`;
}

async function saveThemeDraft(draft) {
  const btn = $('#t-save');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    if (draft.avatar === 'icon' && !draft.icon) throw new Error('Pick an icon first');
    const old = themeOf(state.me.id).photo_path;
    let photoPath = draft.photo_path;
    if (draft.avatar === 'photo' && draft.newPhoto) photoPath = await uploadAvatar(draft.newPhoto);
    if (draft.avatar === 'photo' && !photoPath) throw new Error('Choose a photo first');
    if (draft.avatar !== 'photo') photoPath = null; // switching away removes the photo
    await saveTheme({
      accent: draft.accent, icon: draft.icon, avatar: draft.avatar, photo_path: photoPath,
      stamp: draft.stamp, stamp_font: draft.stamp_font, stamp_format: draft.stamp_format, stamp_corner: draft.stamp_corner,
    });
    if (old && old !== photoPath) await sb.storage.from('photos').remove([old]); // don't keep old profile photos
    if (draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
    state.themeDraft = null;
    await loadAll();
    go('home');
    toast('Saved');
  } catch (err) {
    toast(err.message || 'Could not save');
    btn.disabled = false;
    btn.textContent = 'Save';
  }
}

// Square, small, re-encoded (which drops location and other hidden details), into the private bucket.
async function uploadAvatar(file) {
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 400;
  canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 400, 400);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  const familyId = state.me.family_id;
  if (!familyId) throw new Error('Run database update 4 first');
  const path = `${familyId}/${state.me.id}/avatar/${Date.now()}.jpg`;
  const { error } = await sb.storage.from('photos').upload(path, blob, { contentType: 'image/jpeg' });
  if (error) throw error;
  return path;
}

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/* ---------- date stamp ---------- */

// Someone's stamp and caption style (the signed-in person by default), with defaults before they've chosen.
function myStamp(profileId = state.me?.id) {
  const t = themeOf(profileId);
  return {
    stamp: t.stamp || 'label', stamp_font: t.stamp_font || 'system', stamp_format: t.stamp_format || 'short',
    stamp_corner: t.stamp_corner || 'bottom_left', color: accentOf(profileId).color,
  };
}

// Draw the date stamp onto a canvas holding the photo. The date passed in is the real time; it can't be typed.
function drawStamp(ctx, w, h, date, opts) {
  if (!opts || opts.stamp === 'off') return;
  drawOverlay(ctx, w, h, stampText(date, opts.stamp_format), opts);
}

// Text in a small label in one corner of a photo, in her style choices (used for the date stamp):
// opts = { stamp: 'label'|'plain'|'film', stamp_font, stamp_corner, color, scale (optional, default 1) }.
// myStamp() gives the signed-in person's choices.
function drawOverlay(ctx, w, h, text, opts) {
  if (!text) return;
  const font = STAMP_FONTS.find((f) => f.key === opts.stamp_font) || STAMP_FONTS[0];
  const size = Math.max(14, Math.round(Math.min(w, h) * 0.045 * (opts.scale || 1)));
  const pad = Math.round(size * 0.9);
  ctx.save();
  ctx.font = `${opts.stamp === 'film' ? '700' : '600'} ${size}px ${font.css}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  const boxW = tw + size * 1.2;
  const boxH = size * 1.8;
  const right = opts.stamp_corner.endsWith('right');
  const top = opts.stamp_corner.startsWith('top');
  const x = right ? w - pad - boxW : pad;
  const y = top ? pad : h - pad - boxH;
  if (opts.stamp === 'label') {
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = opts.color || '#1f3b4d';
    const r = boxH / 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + boxW, y, x + boxW, y + boxH, r);
    ctx.arcTo(x + boxW, y + boxH, x, y + boxH, r);
    ctx.arcTo(x, y + boxH, x, y, r);
    ctx.arcTo(x, y, x + boxW, y, r);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
  } else if (opts.stamp === 'film') {
    // Old-camera orange. A soft dark edge keeps it readable on light walls and bedding.
    ctx.fillStyle = '#ff8c1a';
    ctx.shadowColor = 'rgba(70, 25, 0, 0.75)';
    ctx.shadowBlur = size * 0.25;
    ctx.shadowOffsetY = size * 0.04;
  } else {
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = size * 0.3;
    ctx.shadowOffsetY = size * 0.06;
  }
  ctx.fillText(text, x + size * 0.6, y + boxH / 2);
  ctx.restore();
}

function drawStampPreview(draft) {
  const c = $('#stamp-preview');
  if (!c) return;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, '#b9c6cf');
  g.addColorStop(1, '#7d8f9b');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.font = '600 20px -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Your photo', c.width / 2, c.height / 2);
  ctx.textAlign = 'start';
  drawStamp(ctx, c.width, c.height, new Date(), { ...draft, color: accentByKey(draft.accent).color });
}

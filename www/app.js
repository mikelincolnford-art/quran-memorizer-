{
'use strict';
const Updater = window.Capacitor?.isNativePlatform?.() && window.Capacitor.registerPlugin ? window.Capacitor.registerPlugin('CapacitorUpdater') : null;
if (Updater) Updater.notifyAppReady().catch(() => {}); // without this the app rolls back to the previous version
const BG = Updater ? window.Capacitor.registerPlugin('BackgroundPlayback') : null; // keeps playing with the screen off (Android)
const API = 'https://api.qurancdn.com/api/qdc/audio/reciters';
const Q = window.QURAN;
const $ = s => document.querySelector(s);
const DEFAULT_COLORS = ['#148a84', '#277cbb', '#8258ba', '#b9852f']; // same reading colours as Quran Video Studio
const DEFAULT_BASE = '#7d8a86';
const PRESETS = {
  'Studio': [...DEFAULT_COLORS],
  'Ocean': ['#0f7fa8', '#1f9e74', '#4b5fd1', '#0b5c7a'],
  'Warm': ['#c0392b', '#d07a12', '#9a3d8f', '#2f7d4f'],
  'Strong': ['#d81b60', '#1e88e5', '#43a047', '#f4511e'],
};

/* ---------- saved settings ---------- */
const DEFAULTS = {reciter: 7, surah: 1, lang: 'en', speed: 1, repeatOn: false, repeatCount: 3, repeatSize: 1, gap: 2, // repeatCount 0 = nonstop; repeatSize 1, 2, 5 or 'surah'
  colors: [...DEFAULT_COLORS], base: DEFAULT_BASE, uline: null, fs: null, page: 'day', hideAhead: false, autoscroll: true, autonext: false};
let S = {...DEFAULTS};
try { Object.assign(S, JSON.parse(localStorage.getItem('qm-settings') || '{}')); } catch (e) {}
const save = () => { try { localStorage.setItem('qm-settings', JSON.stringify(S)); } catch (e) {} };

/* ---------- helpers ---------- */
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const arNum = n => String(n).replace(/\d/g, d => AR_DIGITS[d]);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmt = ms => { if (!isFinite(ms) || ms < 0) ms = 0; const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 4500); }

const BASMALA = Q.text[0][0]; // 1:1 from Tanzil
function ayahWords(s, a) { // s, a are 1-based. The Tanzil text puts the basmala before ayah 1; show it as a heading instead.
  let t = Q.text[s - 1][a - 1];
  if (a === 1 && s !== 1 && s !== 9 && t.startsWith(BASMALA + ' ')) t = t.slice(BASMALA.length + 1);
  return t.split(' ').filter(Boolean);
}

/* ---------- search keys ---------- */
const stripAr = s => s.replace(/[ؐ-ًؚ-ٰٟۖ-ۭـ]/g, '').replace(/[ٱأإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const latin = s => s.toLowerCase().replace(/[^a-z]/g, '').replace(/ee|ii/g, 'i').replace(/oo|ou/g, 'u').replace(/e/g, 'i').replace(/(.)\1+/g, '$1');
const skeleton = s => { const l = latin(s); return l[0] + l.slice(1).replace(/[aiuyw]/g, ''); };
const dropAl = s => s.replace(/^a[lnrstdzh]{1,3}(?=[a-z]{3})/, '');
const SEARCH = Q.surahs.map(([ar, tn, en], i) => ({n: i + 1, ar: stripAr(ar), tn: latin(tn), tn2: dropAl(latin(tn)), sk: skeleton(dropAl(latin(tn))), en: en.toLowerCase()}));
function searchSurahs(q) {
  q = q.trim(); if (!q) return [];
  const out = [];
  if (/^\d+$/.test(q)) { const n = +q; if (n >= 1 && n <= 114) out.push([0, n]); }
  const arq = stripAr(q).replace(/^سوره\s*/, '').trim(), lq = latin(q), lq2 = dropAl(lq), sk = lq.length > 2 ? skeleton(lq2) : '', eq = q.toLowerCase();
  for (const r of SEARCH) {
    let score = 99;
    if (/[؀-ۿ]/.test(q)) { if (r.ar.startsWith(arq) || r.ar.replace(/^ال/, '').startsWith(arq)) score = 1; else if (r.ar.includes(arq)) score = 3; }
    else if (lq) {
      if (r.tn.startsWith(lq) || r.tn2.startsWith(lq2)) score = 1;
      else if (r.tn.includes(lq2)) score = 2;
      else if (r.en.includes(eq)) score = 3;
      else if (sk.length > 1 && r.sk.startsWith(sk)) score = 4;
    }
    if (score < 99 && !out.some(o => o[1] === r.n)) out.push([score, r.n]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 12).map(o => o[1]);
}

/* ---------- state ---------- */
function makeAudio() {
  const a = new Audio();
  a.preload = 'auto';
  a.preservesPitch = true;
  a.addEventListener('ended', () => { if (a === audio && st.active) { if (S.repeatOn) ayahEnded(); else surahEnded(); } });
  return a;
}
let audio = makeAudio();
const st = {surah: 0, ayahs: [], dur: 0, cur: 0, rep: 0, active: false, held: false, gapLeft: 0, gapTotal: 0,
  token: 0, ready: false, lastCur: -1, lastRep: -1, userScrollAt: 0, autoScrollAt: 0, lastKeep: 0, ended: false,
  target: null, targetTries: 0, targetAt: 0, endTimer: null, blockStart: 0, fadeFrom: 0, forceKeep: false};
let reciters = [];
let wordEls = [], ayahEls = [];

/* ---------- reciters ---------- */
function setReciters(list) {
  reciters = list.map(r => ({id: r.id, rid: r.reciter_id, name: r.translated_name?.name || r.name, style: r.style?.name || r.style || 'Murattal'}));
  const groups = new Map();
  for (const r of reciters) { if (!groups.has(r.rid)) groups.set(r.rid, []); groups.get(r.rid).push(r); }
  const sel = $('#reciter');
  const sorted = [...groups.values()].sort((a, b) => a[0].name.localeCompare(b[0].name));
  sel.innerHTML = sorted.map(g => `<option value="${g[0].rid}">${esc(g[0].name)}</option>`).join('');
  st.groups = groups;
  const current = reciters.find(r => r.id === S.reciter) || reciters.find(r => r.id === 7) || reciters[0];
  sel.value = current.rid;
  fillStyles(current.rid, current.id);
}
function fillStyles(rid, chosen) {
  const g = st.groups.get(+rid) || [];
  const seen = {};
  $('#style').innerHTML = g.map(r => { seen[r.style] = (seen[r.style] || 0) + 1; return `<option value="${r.id}">${esc(r.style)}${seen[r.style] > 1 ? ' ' + seen[r.style] : ''}</option>`; }).join('');
  $('#style').value = g.some(r => r.id === chosen) ? chosen : g[0]?.id;
  $('#style').disabled = g.length < 2;
}
const reciterName = () => reciters.find(r => r.id === S.reciter)?.name || '';

/* ---------- surah list ---------- */
function fillSurahs() {
  const ar = S.lang === 'ar';
  $('#surah').innerHTML = Q.surahs.map(([a, tn, en], i) => `<option value="${i + 1}">${ar ? `${arNum(i + 1)} - سورة ${esc(a)}` : `${i + 1}. ${esc(tn)} — ${esc(en)}`}</option>`).join('');
  $('#surah').dir = ar ? 'rtl' : 'ltr';
  $('#surah').value = st.surah || S.surah;
  $('#lang-ar').setAttribute('aria-pressed', ar); $('#lang-en').setAttribute('aria-pressed', !ar);
}

/* ---------- render page ---------- */
function renderSurah(s) {
  const [ar, tn, en, type, count] = Q.surahs[s - 1];
  let html = `<article class="page"><div class="surah-head"><div class="surah-name">سورة ${esc(ar)}</div><div class="surah-meta">${s}. ${esc(tn)} · ${esc(en)} · ${count} ayat · ${esc(type)}</div></div>`;
  if (s !== 1 && s !== 9) html += `<div class="basmala" id="basmala">${esc(BASMALA)}</div>`;
  html += '<div class="text" lang="ar">';
  for (let a = 1; a <= count; a++) {
    html += `<span class="ayah" data-i="${a - 1}">` + ayahWords(s, a).map(w => `<span class="w">${esc(w)}</span>`).join(' ') + ` <span class="num">﴿${arNum(a)}﴾</span></span> `;
  }
  html += '</div></article>';
  $('#reader').innerHTML = html;
  $('#reader').scrollTop = 0;
  ayahEls = [...document.querySelectorAll('.ayah')];
  wordEls = ayahEls.map(el => [...el.querySelectorAll('.w')]);
  $('#reader').classList.toggle('hide-ahead', S.hideAhead);
}

/* ---------- timings ---------- */
const timingCache = new Map();
async function getTimings(rid, s) {
  const key = rid + ':' + s;
  if (timingCache.has(key)) return timingCache.get(key);
  const res = await fetch(`${API}/${rid}/audio_files?chapter=${s}&segments=true`);
  if (!res.ok) throw Error('HTTP ' + res.status);
  const j = await res.json();
  const f = j.audio_files?.[0];
  if (!f) throw Error('No audio for this surah');
  timingCache.set(key, f);
  return f;
}
function buildAyahs(s, file) {
  const byKey = new Map((file.verse_timings || []).map(v => [v.verse_key, v]));
  const count = Q.surahs[s - 1][4];
  const out = [];
  for (let a = 1; a <= count; a++) {
    const v = byKey.get(s + ':' + a) || {};
    const n = wordEls[a - 1].length;
    const segs = (v.segments || []).filter(g => Array.isArray(g) && g.length >= 3);
    const max = segs.reduce((m, g) => Math.max(m, g[0]), 0);
    const words = Array.from({length: n}, () => ({s: Infinity, e: -Infinity}));
    for (const [pos, ws, we] of segs) { // map reciter word positions onto Tanzil words (same count nearly always)
      const k = max === n ? pos - 1 : clamp(Math.round((pos - 1) * n / max), 0, n - 1);
      if (!words[k]) continue;
      if (words[k].s === Infinity) words[k].s = ws; // first time the word is said
      words[k].e = Math.max(words[k].e, we);
    }
    const from = v.timestamp_from ?? (out[a - 2]?.to ?? 0), to = v.timestamp_to ?? from;
    let last = from; // fill gaps so every word has a time
    for (const w of words) { if (w.s === Infinity) { w.s = last; w.e = last; } last = w.e; }
    out.push({from, to, words, lastE: words.reduce((m, w) => Math.max(m, w.e), from)});
  }
  // Exact play window of each ayah, based on the words: start just before the first word, stop shortly
  // after the last word and always before the next ayah's first sound (the ayah markers in the data can
  // be a little late, which made a repeat catch the first letter of the next ayah).
  out.forEach((a, i) => {
    const s0 = Math.min(a.from, a.words[0]?.s ?? a.from);
    if (i === 0) a.start = Math.max(0, s0);
    else { const lo = out[i - 1].lastE; a.start = Math.max(0, lo <= s0 ? Math.max(lo, s0 - 80) : s0 - 30); }
  });
  out.forEach((a, i) => {
    a.end = i < out.length - 1 ? Math.min(a.lastE + 300, out[i + 1].start - 15) : Math.max(a.to, a.lastE + 300);
    a.end = Math.max(a.end, a.start + 300);
  });
  return out;
}

/* ---------- load ---------- */
async function loadSurah(s, {play = false, keepAyah = false} = {}) {
  const token = ++st.token;
  const wasAyah = keepAyah ? st.cur : 0;
  audio.pause(); st.ready = false; st.gapLeft = 0; st.ended = false; st.target = null;
  if (st.surah !== s) { renderSurah(s); st.surah = s; }
  S.surah = s; save();
  $('#surah').value = s;
  st.cur = wasAyah; st.blockStart = wasAyah; st.rep = 0; st.lastCur = -1; st.lastRep = -1;
  updateTitles();
  setStatus('Loading audio…');
  try {
    const file = await getTimings(S.reciter, s);
    if (token !== st.token) return;
    st.ayahs = buildAyahs(s, file);
    st.dur = file.duration || st.ayahs.at(-1).to;
    for (let attempt = 0; ; attempt++) {
      const old = audio; old.pause(); old.removeAttribute('src'); try { old.load(); } catch (e) {}
      audio = makeAudio();
      audio.src = file.audio_url;
      audio.playbackRate = audio.defaultPlaybackRate = S.speed;
      try { await waitForAudio(audio, 25000); break; }
      catch (e) { if (token !== st.token) return; if (attempt >= 1) throw e; }
    }
    if (token !== st.token) return;
    audio.playbackRate = audio.defaultPlaybackRate = S.speed;
    st.dur = audio.duration * 1000 || st.dur;
    st.ready = true;
    seekTo(st.ayahs[st.cur]?.start || 0);
    $('#hold').disabled = !st.active;
    setStatus('');
    paint(true);
    if (play || st.active) start();
  } catch (e) {
    if (token !== st.token) return;
    console.error(e);
    st.active = false; syncPlayBtn();
    setStatus('Audio could not load');
    toast('Could not load the recitation. Check your internet connection and try again.');
  }
}

/* ---------- reliable seeking ---------- */
// Phones sometimes ignore a jump while the recording is still loading. We remember where we wanted
// to be and keep asking until the player is really there; meanwhile ayah logic waits.
function seekTo(ms) {
  clearTimeout(st.endTimer); st.endTimer = null;
  st.target = Math.max(0, ms); st.targetTries = 0; st.targetAt = performance.now(); st.fadeFrom = -1;
  try { audio.currentTime = st.target / 1000; } catch (e) {}
}
function settleSeek(now) {
  if (st.target === null) return true;
  const t = audio.currentTime * 1000;
  if (Math.abs(t - st.target) < 2500) { st.target = null; return true; }
  if (!audio.seeking && now - st.targetAt > 900) {
    if (++st.targetTries > 5) { st.target = null; st.cur = ayahAt(t); return true; } // give up: follow the audio
    st.targetAt = now;
    try { audio.currentTime = st.target / 1000; } catch (e) {}
  }
  return false;
}
function waitForAudio(a, ms) {
  return new Promise((ok, bad) => {
    if (a.readyState >= 1) return ok();
    const done = f => () => { clearTimeout(timer); a.removeEventListener('loadedmetadata', yes); a.removeEventListener('error', no); f(); };
    const yes = done(ok), no = done(() => bad(a.error || Error('audio error')));
    const timer = setTimeout(done(() => bad(Error('audio timeout'))), ms);
    a.addEventListener('loadedmetadata', yes); a.addEventListener('error', no);
  });
}

/* ---------- playback control ---------- */
function start() {
  if (!st.ready) { st.active = true; syncPlayBtn(); return; }
  st.active = true;
  if (st.ended) { st.ended = false; goAyah(0, false); }
  if (st.gapLeft <= 0 && !st.held) audio.play().catch(err => { st.active = false; syncPlayBtn(); if (err.name !== 'AbortError') toast('Press play to start the audio.'); });
  syncPlayBtn();
}
function stop() { st.active = false; audio.pause(); releaseHold(true); syncPlayBtn(); }
function togglePlay() { st.active ? stop() : start(); }
function syncPlayBtn() {
  $('#play').classList.toggle('playing', st.active);
  $('#play').setAttribute('aria-label', st.active ? 'Pause' : 'Play');
  $('#hold').disabled = !st.active || !st.ready;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = st.active ? 'playing' : 'paused';
  syncWake();
  syncBackground();
}
function goAyah(i, autoplay = true) {
  if (!st.ayahs.length) return;
  st.cur = clamp(i, 0, st.ayahs.length - 1); st.rep = 0; st.gapLeft = 0; st.ended = false; st.blockStart = st.cur;
  seekTo(st.ayahs[st.cur].start);
  st.userScrollAt = 0;
  if (autoplay && !st.active) start();
  else if (st.active && !st.held) audio.play().catch(() => {});
  paint(true);
}
function ayahAt(t) {
  const A = st.ayahs; let i = clamp(st.cur, 0, A.length - 1);
  if (t >= A[i].start && (i + 1 >= A.length || t < A[i + 1].start)) return i;
  let lo = 0, hi = A.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (A[m].start <= t) lo = m; else hi = m - 1; }
  return lo;
}
/* What a repeat covers: 1, 2 or 5 ayat starting where you began, or the whole surah. */
const nonstop = () => S.repeatCount === 0;
const blockFirst = () => S.repeatSize === 'surah' ? 0 : st.blockStart;
const blockLast = () => S.repeatSize === 'surah' ? st.ayahs.length - 1 : Math.min(st.blockStart + (+S.repeatSize || 1) - 1, st.ayahs.length - 1);
function ayahEnded() {
  clearTimeout(st.endTimer); st.endTimer = null;
  if (S.repeatOn && (nonstop() || st.rep + 1 < S.repeatCount)) {
    st.rep++;
    st.cur = blockFirst(); // back to the first ayah of the repeated part
    audio.volume = 0; // silent while jumping back, fades in again
    if (S.gap > 0) { audio.pause(); st.gapLeft = st.gapTotal = S.gap * 1000; seekTo(st.ayahs[st.cur].start); }
    else { seekTo(st.ayahs[st.cur].start); if (audio.paused && !st.held) audio.play().catch(() => {}); }
    paint(true);
    return;
  }
  st.rep = 0;
  audio.volume = 1; // moving on: full volume again after the short fade-out
  if (S.repeatOn && S.repeatSize !== 'surah' && blockLast() + 1 < st.ayahs.length) st.blockStart = blockLast() + 1; // next group of ayat
  if (st.cur + 1 < st.ayahs.length) {
    st.cur++;
    if (audio.ended || audio.paused) { seekTo(st.ayahs[st.cur].start); if (!st.held) audio.play().catch(() => {}); }
    paint(true);
  } else surahEnded();
}
function surahEnded() {
  if (S.autonext && st.surah < 114) { loadSurah(st.surah + 1, {play: true}); return; }
  st.active = false; st.ended = true; audio.pause(); syncPlayBtn(); paint(true);
  setStatus('Surah finished');
}

/* ---------- hold-to-pause ---------- */
const holdBtn = $('#hold');
function pressHold(e) {
  if (holdBtn.disabled || st.held) return;
  e?.preventDefault();
  st.held = true; holdBtn.classList.add('held'); $('#hold-text').textContent = 'Paused';
  audio.pause();
  if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
}
function releaseHold(silent) {
  if (!st.held) return;
  st.held = false; holdBtn.classList.remove('held'); $('#hold-text').textContent = 'Hold';
  if (!silent && st.active && st.gapLeft <= 0) audio.play().catch(() => {});
}
holdBtn.addEventListener('pointerdown', e => { if (Plan.locked()) { e.preventDefault(); openLock(); return; } try { holdBtn.setPointerCapture(e.pointerId); } catch (_) {} pressHold(e); });
['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => holdBtn.addEventListener(ev, () => releaseHold(false)));
holdBtn.addEventListener('contextmenu', e => e.preventDefault());
holdBtn.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { if (Plan.locked()) { e.stopPropagation(); e.preventDefault(); openLock(); return; } e.stopPropagation(); pressHold(e); } });
holdBtn.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') { e.stopPropagation(); e.preventDefault(); releaseHold(false); } });
window.addEventListener('blur', () => releaseHold(false));

/* ---------- main loop: repeats, gaps and word colours ---------- */
let lastFrame = performance.now();
let lastCtl = performance.now();
function control(now) {
  const dt = Math.min(now - lastCtl, 1500); lastCtl = now;
  if (st.ready && st.active && !st.held) {
    if (st.gapLeft > 0) {
      st.gapLeft -= dt;
      if (st.gapLeft <= 0) { st.gapLeft = 0; if (st.target === null) seekTo(st.ayahs[st.cur].start); audio.play().catch(() => {}); }
    } else if (settleSeek(now) && !audio.paused && !audio.seeking) {
      const t = audio.currentTime * 1000;
      if (st.fadeFrom === -1) st.fadeFrom = now; // seek finished: fade in
      if (S.repeatOn && st.cur > blockLast()) st.blockStart = st.cur; // e.g. group size made smaller
      if (S.repeatOn && st.cur < blockLast()) st.cur = Math.max(blockFirst(), Math.min(ayahAt(t), blockLast())); // inside the group: just follow
      else if (S.repeatOn) {
        const left = st.ayahs[st.cur].end - t;
        if (left <= 0) ayahEnded();
        else {
          if (left < 70) audio.volume = Math.max(0, left / 70); // short fade-out, no clipped letters
          if (left < 400 && !st.endTimer) { // exact stop even between screen refreshes
            const key = st.cur + ':' + st.rep;
            st.endTimer = setTimeout(() => {
              st.endTimer = null;
              if (st.cur + ':' + st.rep !== key || !st.active || st.held || st.gapLeft > 0 || st.target !== null || !S.repeatOn) return;
              if (audio.currentTime * 1000 >= st.ayahs[st.cur].end - 30) ayahEnded();
            }, Math.max(0, left / (audio.playbackRate || 1) - 5));
          }
        }
      } else st.cur = ayahAt(t);
    }
  }
  if (st.target !== null && !(st.ready && st.active && !st.held && st.gapLeft <= 0)) settleSeek(now);
  if (st.fadeFrom > 0) { const v = Math.min(1, (now - st.fadeFrom) / 120); if (!(S.repeatOn && st.ayahs[st.cur] && st.ayahs[st.cur].end - audio.currentTime * 1000 < 70)) audio.volume = v; if (v >= 1) st.fadeFrom = 0; }
  else if (!S.repeatOn && st.fadeFrom === 0 && audio.volume < 1) audio.volume = 1;
}
function frame(now) {
  control(now);
  paint(false);
  if (st.ready && (st.active || st.forceKeep)) keepInView(now);
  requestAnimationFrame(frame);
}
// With the screen off the browser stops drawing frames, so run the repeat logic on a timer too.
setInterval(() => { if (document.hidden) control(performance.now()); }, 50);

function paint(force) {
  if (!st.ayahs.length || !ayahEls.length) return;
  const t = audio.currentTime * 1000, i = st.cur, a = st.ayahs[i];
  if (force || i !== st.lastCur) {
    ayahEls.forEach((el, k) => { el.classList.toggle('done', k < i); el.classList.toggle('cur', k === i); });
    if (wordEls[st.lastCur] && st.lastCur !== i) wordEls[st.lastCur].forEach(w => w.classList.remove('now', 'sp'));
    if (i !== st.lastCur) { st.lastKeep = 0; st.forceKeep = true; }
    st.lastCur = i; st.lastRep = -1;
  }
  if (st.rep !== st.lastRep) {
    const el = ayahEls[i], C = S.colors;
    el.style.setProperty('--now', C[st.rep % C.length]);
    el.style.setProperty('--prev', st.rep > 0 ? C[(st.rep - 1) % C.length] : 'var(--base)');
    st.lastRep = st.rep;
  }
  const inGap = st.gapLeft > 0, words = wordEls[i];
  let nowK = -1;
  for (let k = 0; k < words.length; k++) {
    const w = a.words[k], spoken = !inGap && !st.ended && t >= w.s && t >= a.start - 50;
    if (spoken) nowK = k;
    words[k].classList.toggle('sp', spoken || st.ended);
  }
  for (let k = 0; k < words.length; k++) words[k].classList.toggle('now', k === nowK && st.active && !inGap);
  const bas = document.getElementById('basmala');
  if (bas) bas.classList.toggle('lit', i === 0 && !inGap && t > 50 && t < (a.words[0]?.s ?? 0) && st.active);
  // player readouts
  if (!seeking) $('#seek').value = st.dur ? Math.round(t / st.dur * 1000) : 0;
  $('#t-cur').textContent = fmt(t); $('#t-dur').textContent = fmt(st.dur);
  $('#ayah-label').textContent = `Ayah ${i + 1} of ${st.ayahs.length}`;
  let repText = '';
  if (S.repeatOn) {
    const f = blockFirst(), l = blockLast();
    const scope = S.repeatSize === 'surah' ? 'Surah' : f === l ? `Ayah ${f + 1}` : `Ayat ${f + 1}–${l + 1}`;
    repText = `${scope} · reading ${st.rep + 1}` + (nonstop() ? ' · nonstop' : ` of ${S.repeatCount}`) + (inGap ? ` · next in ${Math.ceil(st.gapLeft / 1000)} s` : '');
  }
  $('#rep-label').textContent = repText;
  $('#gap-ring').style.strokeDashoffset = inGap ? 100 - (100 * st.gapLeft / st.gapTotal) : 100;
}
function keepInView(now) {
  if (!S.autoscroll || now - st.lastKeep < 300) return;
  st.lastKeep = now; st.forceKeep = false;
  if (now - st.userScrollAt < 5000 || now - st.autoScrollAt < 600) return; // the user is reading elsewhere, or we are already scrolling
  const box = $('#reader'), word = ayahEls[st.cur]?.querySelector('.w.now'), el = word || ayahEls[st.cur]?.querySelector('.w');
  if (!el) return;
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(), top = r.top - b.top;
  const delta = top - b.height * 0.32; // keep the reading line about a third of the way down
  if (Math.abs(delta) < r.height * 0.75) return; // already on that line
  const goal = clamp(box.scrollTop + delta, 0, box.scrollHeight - box.clientHeight);
  if (Math.abs(goal - box.scrollTop) < 4) return; // top or bottom of the page
  st.autoScrollAt = now;
  box.scrollTo({top: goal, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
}
['wheel', 'touchmove'].forEach(ev => $('#reader').addEventListener(ev, () => st.userScrollAt = performance.now(), {passive: true}));
$('#reader').addEventListener('keydown', e => { if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) st.userScrollAt = performance.now(); });

/* ---------- free month & one-time unlock (off in the free test version) ---------- */
const CFG = Object.assign({version: '', paidMode: false, trialDays: 30, price: '$5'}, window.APP_CONFIG || {});
const PREVIEW = location.hash === '#paid-preview'; // lets you see the locked screen while testing
const DAY = 86400000;
const store = {get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }};
if (!store.get('qm-first-open')) store.set('qm-first-open', String(Date.now()));
const Plan = {
  paid: () => CFG.paidMode || PREVIEW,
  unlocked: () => store.get(PREVIEW ? 'qm-preview-unlocked' : 'qm-unlocked') === 'yes',
  daysLeft() { if (PREVIEW) return 0; return Math.max(0, Math.ceil(CFG.trialDays - (Date.now() - +store.get('qm-first-open')) / DAY)); },
  locked() { return this.paid() && !this.unlocked() && this.daysLeft() <= 0; },
  async buy() { // store version: replaced by the Google Play / App Store purchase
    if (window.StorePurchase) return window.StorePurchase.buy();
    if (PREVIEW) { store.set('qm-preview-unlocked', 'yes'); return true; }
    toast('Purchases arrive with the store version.'); return false;
  },
  async restore() {
    if (window.StorePurchase) return window.StorePurchase.restore();
    toast(PREVIEW ? 'Preview: nothing to restore.' : 'Purchases arrive with the store version.'); return false;
  }
};
function guard() { // true = allowed; otherwise shows the unlock screen
  if (!Plan.locked()) return true;
  openLock(); return false;
}
function openLock() {
  $('#buy').textContent = `Unlock for ${CFG.price} — one time`;
  $('#lock').hidden = false; $('#buy').focus();
}
function closeLock() { $('#lock').hidden = true; }
function syncPlan() {
  const locked = Plan.locked();
  document.body.classList.toggle('locked', locked);
  if (locked && S.repeatOn) { S.repeatOn = false; st.rep = 0; st.gapLeft = 0; save(); syncRepeat(); }
  let line = `Version ${CFG.version}` + (CFG.webVersion ? ` · build ${CFG.webVersion}` : '') + (PREVIEW ? ' · paid-mode preview' : '');
  if (Plan.paid()) line += Plan.unlocked() ? ' · Full version unlocked' : locked ? ' · Free month ended' : ` · Free trial: ${Plan.daysLeft()} day${Plan.daysLeft() === 1 ? '' : 's'} left`;
  else line += ' · All features free';
  $('#plan-line').textContent = line;
}
$('#buy').addEventListener('click', async () => { if (await Plan.buy()) { closeLock(); syncPlan(); toast('Thank you! Repeat & Hold are unlocked.'); } });
$('#restore').addEventListener('click', async () => { if (await Plan.restore()) { closeLock(); syncPlan(); toast('Purchase restored.'); } });
$('#lock-close').addEventListener('click', closeLock);
$('#lock').addEventListener('click', e => { if (e.target.id === 'lock') closeLock(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#lock').hidden) closeLock(); });

/* ---------- keep playing with the screen off (Android app) ---------- */
let bgOn = false;
function bgInfo() { const s = st.surah || S.surah; return {title: `Surah ${Q.surahs[s - 1][1]}`, text: reciterName() || 'Quran Memorizer'}; }
function syncBackground(refresh) {
  if (!BG) return;
  if (st.active && (!bgOn || refresh)) { bgOn = true; BG.start(bgInfo()).catch(() => {}); }
  else if (!st.active && bgOn) { bgOn = false; BG.stop().catch(() => {}); }
}

/* ---------- keep the screen on while playing ---------- */
let wakeLock = null;
async function syncWake() {
  try {
    if (st.active && S.wakelock !== false && 'wakeLock' in navigator) { if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { wakeLock = null; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncWake(); });

/* ---------- UI wiring ---------- */
function setStatus(msg) { if (msg) $('#now-title').textContent = msg; else updateTitles(); }
function updateTitles() {
  const s = st.surah || S.surah, [ar, tn] = Q.surahs[s - 1];
  const title = `${s}. ${tn} · سورة ${ar}`;
  $('#now-title').textContent = `${title} — ${reciterName()}`;
  document.title = `${tn} · Quran Memorizer`;
  if (bgOn) syncBackground(true);
  if ('mediaSession' in navigator && window.MediaMetadata) navigator.mediaSession.metadata = new MediaMetadata({title: `Surah ${tn}`, artist: reciterName(), album: 'Quran Memorizer'});
}

$('#reciter').addEventListener('change', e => {
  const g = st.groups.get(+e.target.value); fillStyles(e.target.value, g[0].id);
  S.reciter = +$('#style').value; save(); loadSurah(st.surah || S.surah, {keepAyah: true});
});
$('#style').addEventListener('change', e => { S.reciter = +e.target.value; save(); loadSurah(st.surah || S.surah, {keepAyah: true}); });
$('#surah').addEventListener('change', e => loadSurah(+e.target.value, {play: st.active}));
$('#lang-ar').addEventListener('click', () => { S.lang = 'ar'; save(); fillSurahs(); });
$('#lang-en').addEventListener('click', () => { S.lang = 'en'; save(); fillSurahs(); });

// search
const sInput = $('#search'), results = $('#results');
let hits = [], hi = 0;
function showResults() {
  hits = searchSurahs(sInput.value); hi = 0;
  if (!sInput.value.trim()) { results.hidden = true; return; }
  results.innerHTML = hits.length ? hits.map((n, k) => { const [ar, tn, en] = Q.surahs[n - 1]; return `<li role="option" data-n="${n}" aria-selected="${k === 0}"><span class="num">${n}</span><span class="en">${esc(tn)}<small>${esc(en)}</small></span><span class="ar">${esc(ar)}</span></li>`; }).join('') : '<li class="none">No surah found</li>';
  results.hidden = false;
}
function pick(n) { sInput.value = ''; results.hidden = true; sInput.blur(); loadSurah(n, {play: true}); }
sInput.addEventListener('input', showResults);
sInput.addEventListener('focus', showResults);
sInput.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!hits.length) return; hi = (hi + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; [...results.children].forEach((li, k) => li.setAttribute('aria-selected', k === hi)); results.children[hi].scrollIntoView({block: 'nearest'}); }
  else if (e.key === 'Enter' && hits.length) { e.preventDefault(); pick(hits[hi]); }
  else if (e.key === 'Escape') { results.hidden = true; }
});
results.addEventListener('pointerdown', e => { const li = e.target.closest('li[data-n]'); if (li) { e.preventDefault(); pick(+li.dataset.n); } });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.search')) results.hidden = true; });

// reader taps
$('#reader').addEventListener('click', e => { const el = e.target.closest('.ayah'); if (el && st.ready) goAyah(+el.dataset.i, true); });

// transport
$('#play').addEventListener('click', togglePlay);
$('#prev').addEventListener('click', () => { const t = audio.currentTime * 1000, a = st.ayahs[st.cur]; goAyah(a && t - a.from > 1500 * S.speed && st.rep === 0 && !S.repeatOn ? st.cur : st.cur - 1, false); });
$('#next').addEventListener('click', () => goAyah(st.cur + 1, false));
let seeking = false;
$('#seek').addEventListener('input', e => { seeking = true; const t = e.target.value / 1000 * st.dur; $('#t-cur').textContent = fmt(t); });
$('#seek').addEventListener('change', e => {
  seeking = false; if (!st.ready) return;
  const t = e.target.value / 1000 * st.dur; seekTo(t);
  st.cur = ayahAt(t); st.rep = 0; st.gapLeft = 0; st.ended = false; st.blockStart = st.cur; st.userScrollAt = 0; paint(true);
});

// repeat layer
function syncRepeat() {
  $('#rep-toggle').setAttribute('aria-pressed', S.repeatOn);
  $('.repeat-layer').classList.toggle('off', !S.repeatOn);
  $('#rep-count').textContent = nonstop() ? '∞' : S.repeatCount + '×';
  document.querySelectorAll('#rep-size button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size) === String(S.repeatSize)));
  $('#gap').value = S.gap; $('#gap-val').textContent = S.gap + ' s';
  $('#rep-minus').disabled = S.repeatCount === 1; $('#rep-plus').disabled = nonstop();
}
$('#rep-toggle').addEventListener('click', () => { if (!guard()) return; S.repeatOn = !S.repeatOn; st.blockStart = st.cur; st.rep = 0; if (!S.repeatOn) { st.rep = 0; st.gapLeft = 0; if (st.active && !st.held && audio.paused) audio.play().catch(() => {}); } save(); syncRepeat(); paint(true); });
$('#rep-minus').addEventListener('click', () => { if (!guard()) return; S.repeatCount = nonstop() ? 10 : clamp(S.repeatCount - 1, 1, 10); st.rep = Math.min(st.rep, S.repeatCount - 1); save(); syncRepeat(); });
$('#rep-plus').addEventListener('click', () => { if (!guard()) return; S.repeatCount = S.repeatCount >= 10 ? 0 : S.repeatCount + 1; save(); syncRepeat(); }); // after 10 comes ∞ (nonstop)
$('#rep-size').addEventListener('click', e => {
  const b = e.target.closest('button[data-size]'); if (!b || !guard()) return;
  S.repeatSize = b.dataset.size === 'surah' ? 'surah' : +b.dataset.size;
  if (!S.repeatOn) S.repeatOn = true; // choosing what to repeat switches repeat on
  st.blockStart = st.cur; st.rep = 0; save(); syncRepeat(); paint(true);
});
$('#gap').addEventListener('input', e => { if (!guard()) { e.target.value = S.gap; return; } S.gap = +e.target.value; save(); syncRepeat(); });
$('#speed').addEventListener('change', e => { S.speed = +e.target.value; audio.playbackRate = audio.defaultPlaybackRate = S.speed; save(); });

// keyboard
document.addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea') || !$('#settings').hidden || !$('#lock').hidden) return;
  if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'ArrowRight') $('#next').click();
  else if (e.key === 'ArrowLeft') $('#prev').click();
});

// media session (phone lock screen / headphones)
if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  try { ms.setActionHandler('play', start); ms.setActionHandler('pause', stop); ms.setActionHandler('previoustrack', () => $('#prev').click()); ms.setActionHandler('nexttrack', () => $('#next').click()); } catch (_) {}
}

/* ---------- settings ---------- */
function applyLook() {
  const r = document.documentElement.style;
  S.colors.forEach((c, k) => r.setProperty('--c' + k, c));
  r.setProperty('--base', S.base);
  if (S.uline) r.setProperty('--uline', S.uline); else r.removeProperty('--uline');
  if (S.fs) r.setProperty('--fs', S.fs + 'px'); else r.removeProperty('--fs');
  document.documentElement.dataset.page = S.page;
  $('#reader').classList.toggle('hide-ahead', S.hideAhead);
  st.lastRep = -1;
}
function syncSettings() {
  S.colors.forEach((c, k) => $('#c' + k).value = c);
  $('#cbase').value = S.base;
  $('#culine').value = S.uline || S.colors[0]; $('#uline-follow').checked = !S.uline;
  const fs = S.fs || parseInt(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 40;
  $('#fsize').value = fs; $('#fsize-val').textContent = fs + ' px';
  $('#theme-day').setAttribute('aria-pressed', S.page === 'day'); $('#theme-night').setAttribute('aria-pressed', S.page === 'night');
  $('#wakelock').checked = S.wakelock !== false; syncPlan();
  $('#hide-ahead').checked = S.hideAhead; $('#autoscroll').checked = S.autoscroll; $('#autonext').checked = S.autonext;
}
$('#presets').innerHTML = Object.entries(PRESETS).map(([name, cs]) => `<button type="button" data-p="${name}">${cs.map(c => `<i style="background:${c}"></i>`).join('')}&nbsp;${name}</button>`).join('');
$('#presets').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; S.colors = [...PRESETS[b.dataset.p]]; save(); applyLook(); syncSettings(); });
[0, 1, 2, 3].forEach(k => $('#c' + k).addEventListener('input', e => { S.colors[k] = e.target.value; save(); applyLook(); }));
$('#cbase').addEventListener('input', e => { S.base = e.target.value; save(); applyLook(); });
$('#culine').addEventListener('input', e => { S.uline = e.target.value; $('#uline-follow').checked = false; save(); applyLook(); });
$('#uline-follow').addEventListener('change', e => { S.uline = e.target.checked ? null : $('#culine').value; save(); applyLook(); });
$('#fsize').addEventListener('input', e => { S.fs = +e.target.value; $('#fsize-val').textContent = S.fs + ' px'; save(); applyLook(); });
$('#theme-day').addEventListener('click', () => { S.page = 'day'; S.base = S.base === '#7f8f93' ? DEFAULT_BASE : S.base; save(); applyLook(); syncSettings(); });
$('#theme-night').addEventListener('click', () => { S.page = 'night'; S.base = S.base === DEFAULT_BASE ? '#7f8f93' : S.base; save(); applyLook(); syncSettings(); });
$('#hide-ahead').addEventListener('change', e => { S.hideAhead = e.target.checked; save(); applyLook(); });
$('#autoscroll').addEventListener('change', e => { S.autoscroll = e.target.checked; save(); });
$('#autonext').addEventListener('change', e => { S.autonext = e.target.checked; save(); });
$('#wakelock').addEventListener('change', e => { S.wakelock = e.target.checked; save(); syncWake(); });
$('#reset-colors').addEventListener('click', () => { S.colors = [...DEFAULT_COLORS]; S.uline = null; S.base = S.page === 'night' ? '#7f8f93' : DEFAULT_BASE; save(); applyLook(); syncSettings(); });
const openSettings = () => { syncSettings(); $('#settings').hidden = false; $('#settings-close').focus(); };
const closeSettings = () => { $('#settings').hidden = true; $('#settings-btn').focus(); };
$('#settings-btn').addEventListener('click', openSettings);
$('#settings-close').addEventListener('click', closeSettings);
$('#settings-done').addEventListener('click', closeSettings);
$('#settings').addEventListener('click', e => { if (e.target.id === 'settings') closeSettings(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#settings').hidden) closeSettings(); });

/* ---------- over-the-air updates (phone app only) ---------- */
// New app screens are published to the GitHub release "web-latest" (www.zip). The phone app checks it,
// downloads in the background and switches to it on the next start (or right away with "Restart now").
let lastUpdateCheck = 0, readyBundle = null, checking = false;
function updStatus(msg) { const el = $('#update-status'); if (el) el.textContent = msg; }
async function checkForUpdate(manual) {
  if (!Updater || !CFG.updateRepo || checking) return;
  if (!manual && Date.now() - lastUpdateCheck < 30 * 60000) return;
  lastUpdateCheck = Date.now(); checking = true;
  try {
    if (readyBundle) { updStatus('An update is downloaded and ready.'); $('#update-bar').hidden = false; return; }
    updStatus('Checking for updates…');
    const r = await fetch(`https://api.github.com/repos/${CFG.updateRepo}/releases/tags/web-latest`, {cache: 'no-store'});
    if (!r.ok) throw Error('update server answered ' + r.status);
    const j = await r.json(), latest = parseInt(String(j.name || '').replace(/\D/g, ''), 10);
    const zip = (j.assets || []).find(a => a.name === 'www.zip');
    const sha = (String(j.body || '').match(/sha256:\s*([0-9a-f]{64})/i) || [])[1];
    if (!zip || !latest || !sha) throw Error('no update file published yet');
    if (latest <= (+CFG.webVersion || 0)) { updStatus(`You have the latest version (build ${CFG.webVersion}).`); return; }
    updStatus(`Downloading build ${latest}…`);
    // version uses the same 0.9.N form as the installed app; the checksum proves the file arrived intact
    const bundle = await Updater.download({version: `0.9.${latest}`, url: zip.browser_download_url, checksum: sha.toLowerCase()});
    await Updater.next({id: bundle.id}); // used automatically next time the app starts
    readyBundle = bundle; $('#update-bar').hidden = false;
    updStatus(`Build ${latest} is ready — restart the app to use it.`);
  } catch (e) {
    console.warn('update check failed', e);
    updStatus('Update check failed: ' + (e && e.message ? e.message : e));
    if (manual) toast('Could not check for updates. Check your internet connection.');
  } finally { checking = false; }
}
$('#update-now').addEventListener('click', () => { if (readyBundle) { stop(); Updater.set({id: readyBundle.id}).catch(() => toast('Update will be used next time you open the app.')); } });
$('#update-later').addEventListener('click', () => { $('#update-bar').hidden = true; toast('The update will be used next time you open the app.'); });
if (Updater) {
  setTimeout(() => checkForUpdate(false), 4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(false); });
  $('#update-check').hidden = false;
  $('#update-check').addEventListener('click', () => checkForUpdate(true));
}

/* ---------- start ---------- */
const NATIVE = !!window.Capacitor?.isNativePlatform?.();
if (!NATIVE && 'serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
if (matchMedia('(max-width:600px)').matches) sInput.placeholder = 'Search surah…';
applyLook();
$('#speed').value = String(S.speed);
if (!$('#speed').value) { S.speed = 1; $('#speed').value = '1'; }
syncRepeat();
syncPlan();
fillSurahs();
setReciters(window.RECITERS_FALLBACK || []);
S.reciter = +$('#style').value;
loadSurah(S.surah);
requestAnimationFrame(frame);
fetch(API + '?locale=en').then(r => r.ok ? r.json() : null).then(j => {
  if (!j?.reciters?.length) return;
  const known = JSON.stringify(reciters.map(r => r.id).sort());
  if (JSON.stringify(j.reciters.map(r => r.id).sort()) === known) return;
  setReciters(j.reciters);
  if (+$('#style').value !== S.reciter) { S.reciter = +$('#style').value; save(); loadSurah(st.surah, {keepAyah: true}); }
}).catch(() => {});
}

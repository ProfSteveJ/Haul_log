/*
  Haul log - demonstrator app
  ===========================
  You do NOT need to edit this file to change the questions.
  All questions, options and the app name live in questions.txt.

  How it works, in brief:
  - Reads questions.txt and turns it into a list of questions.
  - Saves records (and photos / voice notes) only on this phone,
    in the browser's own storage (IndexedDB). Nothing is sent anywhere.
  - "Export" bundles everything into a .zip file (spreadsheet + media)
    that the fisher can share or download.
*/
'use strict';

const APP_VERSION = '0.3'; // change this (and CACHE in sw.js) when you update the app files

const KEYS = {
  boat: 'haullog.boat',
  override: 'haullog.questionsOverride',   // questions edited on this phone
  lastGood: 'haullog.lastQuestions',       // last copy of questions.txt, for offline use
  welcomed: 'haullog.welcomed',
  pots: 'haullog.pots',                    // this boat's strings / pots
};

const COMPARE_OPTIONS = {
  amount: ['Lower than usual', 'Normal', 'Higher than usual', 'Not sure'],
  unusual: ['Normal', 'A bit unusual', 'Very unusual', 'Not sure'],
};
const NOT_FLAGGED = ['', 'Normal', 'Not sure'];

const state = {
  settings: { appName: 'Haul log', intro: '' },
  questions: [],
  questionsText: '',
  questionsSource: 'file',   // 'file' | 'edited' | 'offline'
  loadErrors: [],
  screen: 'home',
  record: null,
  qIndex: 0,
  onChange: null,
  cleanup: [],
};

/* ==============================================================
   Small helpers
   ============================================================== */
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  close: '<path d="M18 6L6 18M6 6l12 12"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
};
function icon(name) {
  const span = document.createElement('span');
  span.innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  return span.firstChild;
}

function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch (e) {
    return value === undefined ? null : false; // reading gives null; a failed save gives false
  }
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'x'; }
function pad(n) { return String(n).padStart(2, '0'); }
function isoDate(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function hhmm(d) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function niceDate(iso) {
  const d = new Date(iso);
  const today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  let day;
  if (isoDate(d) === isoDate(today)) day = 'Today';
  else if (isoDate(d) === isoDate(y)) day = 'Yesterday';
  else day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}, ${hhmm(d)}`;
}

let toastTimer = null;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

/* Confirmation box (used instead of the browser's own, which can misbehave
   when the app is installed on an iPhone). Returns a promise: true = confirmed. */
function ask(message, okLabel = 'Delete', danger = true) {
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    const close = result => {
      document.removeEventListener('keydown', onKey, true);
      back.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(result);
    };
    const cancel = h('button', { type: 'button', class: 'btn btn-grow', onclick: () => close(false) }, 'Cancel');
    const ok = h('button', { type: 'button', class: 'btn btn-grow ' + (danger ? 'btn-danger-solid' : 'btn-primary'), onclick: () => close(true) }, okLabel);
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
      if (e.key === 'Tab') { // keep focus inside the box
        e.preventDefault();
        (document.activeElement === cancel ? ok : cancel).focus();
      }
    };
    const back = h('div', { class: 'modal-back' },
      h('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'modal-msg' },
        h('p', { id: 'modal-msg' }, message),
        h('div', { class: 'row' }, cancel, ok)));
    back.addEventListener('click', e => { if (e.target === back) close(false); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(back);
    cancel.focus();
  });
}

/* ==============================================================
   Reading questions.txt
   ============================================================== */
const PART_KEYS = {
  'NUMBER': 'number',
  'CHOOSE ONE': 'choose',
  'TICK ANY': 'tick',
  'TICK AND COUNT': 'tickcount',
  'TICK FROM': 'tickfrom',
  'TEXT': 'text',
  'VOICE': 'voice',
  'PHOTO': 'photo',
  'POT ID': 'potid',
  'SOAK DAYS': 'soak',
};
const OPTION_TYPES = ['choose', 'tick', 'tickcount'];

function parseQuestions(text) {
  const settings = { appName: 'Haul log', intro: '' };
  const questions = [];
  const errors = [];
  let section = '';
  let q = null;

  text.replace(/\r/g, '').split('\n').forEach((raw, i) => {
    const n = i + 1;
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const m = line.match(/^([A-Za-z ]+?)\s*:\s*(.*)$/);
    if (!m) {
      errors.push(`Line ${n}: the app couldn't understand "${line}". Each line should start with a word such as QUESTION: or NUMBER:`);
      return;
    }
    const key = m[1].trim().toUpperCase().replace(/\s+/g, ' ');
    const rest = m[2].trim();

    if (key === 'APP NAME') { settings.appName = rest || settings.appName; return; }
    if (key === 'INTRO') { settings.intro = rest; return; }
    if (key === 'SECTION') { section = rest; q = null; return; }
    if (key === 'QUESTION') {
      q = { title: rest, id: '', help: '', section, parts: [], compare: 'none', onlyIf: '', hidden: false, line: n };
      questions.push(q);
      if (!rest) errors.push(`Line ${n}: QUESTION: needs some question text after it.`);
      return;
    }
    if (!q) {
      errors.push(`Line ${n}: "${key}:" must come after a QUESTION: line.`);
      return;
    }
    if (key === 'ID') { q.id = rest; return; }
    if (key === 'HELP') { q.help = rest; return; }
    if (key === 'ONLY IF') { q.onlyIf = rest; return; }
    if (key === 'HIDE') { q.hidden = /^(yes|y|true)$/i.test(rest); return; }
    if (key === 'COMPARE') {
      const v = rest.toLowerCase();
      if (v === '' || v === 'none') q.compare = 'none';
      else if (COMPARE_OPTIONS[v]) q.compare = v;
      else errors.push(`Line ${n}: COMPARE: should be followed by amount, unusual or none.`);
      return;
    }

    const type = PART_KEYS[key];
    if (!type) {
      errors.push(`Line ${n}: "${key}:" isn't a word the app knows. See the list at the top of questions.txt.`);
      return;
    }
    if (OPTION_TYPES.includes(type) || type === 'tickfrom') {
      const idx = rest.indexOf(':');
      const label = idx >= 0 ? rest.slice(0, idx).trim() : '';
      const after = idx >= 0 ? rest.slice(idx + 1).trim() : rest;
      if (type === 'tickfrom') {
        q.parts.push({ type, label, source: after });
        if (!after) errors.push(`Line ${n}: TICK FROM: needs the ID of another question, e.g. "TICK FROM: Which animals?: other_animals".`);
        return;
      }
      const options = after.split(',').map(s => s.trim()).filter(Boolean);
      if (!options.length) errors.push(`Line ${n}: ${key}: needs some options, separated by commas.`);
      q.parts.push({ type, label, options });
      return;
    }
    q.parts.push({ type, label: rest });
  });

  const ids = new Set();
  for (const qq of questions) {
    if (!qq.id) qq.id = slug(qq.title).slice(0, 30);
    if (!/^[A-Za-z0-9_]+$/.test(qq.id)) errors.push(`Line ${qq.line}: the ID "${qq.id}" should only use letters, numbers and _ (no spaces).`);
    if (ids.has(qq.id)) errors.push(`Line ${qq.line}: the ID "${qq.id}" is used by more than one question. Give each question its own ID.`);
    ids.add(qq.id);
    if (!qq.parts.length) errors.push(`Line ${qq.line}: the question "${qq.title}" has no answer boxes. Add a line such as NUMBER:, CHOOSE ONE: or TEXT: below it.`);
    qq.sig = JSON.stringify(qq.parts.map(p => [p.type, p.label, p.options || p.source]));
  }
  for (const qq of questions) {
    if (qq.onlyIf && !ids.has(qq.onlyIf)) errors.push(`Line ${qq.line}: ONLY IF: refers to "${qq.onlyIf}", but no question has that ID.`);
    for (const p of qq.parts) {
      if (p.type === 'tickfrom' && p.source && !ids.has(p.source)) errors.push(`Line ${qq.line}: TICK FROM: refers to "${p.source}", but no question has that ID.`);
    }
  }
  for (const t of ['potid', 'soak']) {
    const n = questions.reduce((s, qq) => s + qq.parts.filter(p => p.type === t).length, 0);
    if (n > 1) errors.push(`Only one ${t === 'potid' ? 'POT ID:' : 'SOAK DAYS:'} line is allowed in the whole file (found ${n}).`);
  }
  if (!questions.length) errors.push('There are no questions. Add at least one line starting with QUESTION:');
  return { settings, questions, errors };
}

async function loadQuestions() {
  let text = null;
  const override = store(KEYS.override);
  if (override) {
    text = override;
    state.questionsSource = 'edited';
  } else {
    try {
      const res = await fetch('questions.txt', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      text = await res.text();
      store(KEYS.lastGood, text);
      state.questionsSource = 'file';
    } catch (e) {
      text = store(KEYS.lastGood);
      state.questionsSource = 'offline';
    }
  }
  if (!text) {
    state.loadErrors = ["The questions file (questions.txt) couldn't be loaded. Check it is in the same folder as index.html, and that you are online the first time you open the app."];
    state.questions = [];
    return;
  }
  applyQuestions(text);
}

function questionsVersion() {
  // short fingerprint of the questions file, so each record shows which version was used
  let h1 = 5381;
  for (let i = 0; i < state.questionsText.length; i++) h1 = ((h1 * 33) ^ state.questionsText.charCodeAt(i)) >>> 0;
  return h1.toString(16).padStart(8, '0');
}

function applyQuestions(text) {
  const parsed = parseQuestions(text);
  state.questionsText = text;
  state.settings = parsed.settings;
  state.questions = parsed.questions;
  state.loadErrors = parsed.errors;
  document.title = parsed.settings.appName;
}

/* ==============================================================
   On-phone storage (IndexedDB)
   ============================================================== */
const DB = {
  db: null,
  open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('haullog', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('records')) d.createObjectStore('records', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('media')) d.createObjectStore('media', { keyPath: 'id' });
      };
      req.onsuccess = () => { DB.db = req.result; resolve(); };
      req.onerror = () => reject(req.error);
    });
  },
  run(storeName, mode, fn) {
    return new Promise((resolve, reject) => {
      const tx = DB.db.transaction(storeName, mode);
      const req = fn(tx.objectStore(storeName));
      let result;
      if (req) req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
  put(s, obj) { return DB.run(s, 'readwrite', st => st.put(obj)); },
  get(s, id) { return DB.run(s, 'readonly', st => st.get(id)); },
  all(s) { return DB.run(s, 'readonly', st => st.getAll()); },
  del(s, id) { return DB.run(s, 'readwrite', st => st.delete(id)); },
  clear(s) { return DB.run(s, 'readwrite', st => st.clear()); },
};

async function saveMedia(blob, kind, ctx) {
  const id = uid();
  await DB.put('media', { id, kind, recordId: ctx.recordId, qid: ctx.qid, blob, type: blob.type, created: new Date().toISOString() });
  return id;
}

function mediaIdsOf(rec) {
  const ids = [];
  for (const ans of Object.values(rec.answers || {})) {
    for (const p of ans.parts) if ((p.type === 'voice' || p.type === 'photo') && Array.isArray(p.value)) ids.push(...p.value);
    if (ans.whyVoice) ids.push(...ans.whyVoice);
  }
  return ids;
}

async function deleteRecord(rec) {
  for (const id of mediaIdsOf(rec)) await DB.del('media', id);
  await DB.del('records', rec.id);
}

let saveTimer = null;
function saveRecordSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveRecordNow, 400);
}
async function saveRecordNow() {
  clearTimeout(saveTimer);
  if (!state.record) return;
  state.record.updated = new Date().toISOString();
  try { await DB.put('records', state.record); }
  catch (e) { toast("Couldn't save on this phone. Is it out of storage?"); }
}

/* called whenever an answer changes */
function changed(typing) {
  if (typing) saveRecordSoon(); else saveRecordNow();
  if (state.onChange) state.onChange();
}

/* ==============================================================
   Answers
   ============================================================== */
function emptyValue(type) {
  switch (type) {
    case 'number': return null;
    case 'choose': case 'text': case 'potid': return '';
    case 'soak': return null;
    case 'tickcount': return {};
    default: return [];
  }
}
function hasValue(v) {
  if (v === null || v === undefined || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}
function partsAnswered(ans) { return !!ans && ans.parts.some(p => hasValue(p.value)); }
function isAnswered(ans) { return !!ans && (partsAnswered(ans) || !!ans.compare || !!ans.why || (ans.whyVoice || []).length > 0); }
function isFlagged(ans) { return !!ans && !NOT_FLAGGED.includes(ans.compare || ''); }

function ensureAnswer(rec, q) {
  let ans = rec.answers[q.id];
  if (!ans || ans.sig !== q.sig) {
    const old = ans;
    ans = {
      title: q.title, section: q.section, sig: q.sig, hasCompare: q.compare !== 'none',
      parts: q.parts.map(p => ({ type: p.type, label: p.label, value: emptyValue(p.type) })),
      compare: '', why: '', whyVoice: [],
    };
    if (old) { ans.compare = old.compare || ''; ans.why = old.why || ''; ans.whyVoice = old.whyVoice || []; }
    rec.answers[q.id] = ans;
  }
  ans.title = q.title;
  ans.hasCompare = q.compare !== 'none';
  return ans;
}

function visibleQuestions(rec) {
  return state.questions.filter(q => !q.hidden && (!q.onlyIf || partsAnswered(rec.answers[q.onlyIf])));
}

function tickedIn(ans) {
  if (!ans) return [];
  const out = [];
  for (const p of ans.parts) {
    if (p.type === 'tick' || p.type === 'tickfrom') out.push(...p.value);
    else if (p.type === 'tickcount') out.push(...Object.keys(p.value));
    else if (p.type === 'choose' && p.value) out.push(p.value);
  }
  return out;
}

function summarise(ans) {
  const bits = [];
  for (const p of ans.parts) {
    const v = p.value;
    if (!hasValue(v)) continue;
    const lab = p.label ? `${p.label.replace(/\?$/, '')}: ` : '';
    switch (p.type) {
      case 'number': case 'soak': case 'potid': bits.push(`${lab}${v}`); break;
      case 'choose': case 'text': bits.push(p.type === 'text' && !p.label ? `“${v}”` : `${lab}${v}`); break;
      case 'tick': case 'tickfrom': bits.push(`${lab}${v.join(', ')}`); break;
      case 'tickcount': bits.push(lab + Object.entries(v).map(([k, c]) => (c === null || c === undefined) ? k : `${k} (${c})`).join(', ')); break;
      case 'voice': bits.push(`${v.length} voice note${v.length > 1 ? 's' : ''}`); break;
      case 'photo': bits.push(`${v.length} photo${v.length > 1 ? 's' : ''}`); break;
    }
  }
  return bits;
}

/* ==============================================================
   Answer boxes
   ============================================================== */
function labelEl(text) { return text ? h('div', { class: 'part-label' }, text) : null; }

function stepper(get, set, small, label) {
  const input = h('input', {
    type: 'number', inputmode: 'numeric', min: '0', class: 'num-input', placeholder: '0',
    'aria-label': label || 'Number',
  });
  const show = () => { const v = get(); input.value = (v === null || v === undefined) ? '' : v; };
  const apply = v => { set(v); show(); changed(); };
  input.addEventListener('input', () => {
    const raw = input.value.trim();
    set(raw === '' ? null : Math.max(0, Math.round(Number(raw)) || 0));
    changed(true);
  });
  input.addEventListener('blur', show);
  show();
  return h('div', { class: 'stepper' + (small ? ' small' : '') },
    h('button', { type: 'button', class: 'step', 'aria-label': `One less${label ? ' - ' + label : ''}`, onclick: () => apply(Math.max(0, (get() || 0) - 1)) }, '−'),
    input,
    h('button', { type: 'button', class: 'step', 'aria-label': `One more${label ? ' - ' + label : ''}`, onclick: () => apply((get() || 0) + 1) }, '+'),
  );
}

function numberField(p) {
  return h('div', { class: 'part' }, labelEl(p.label),
    stepper(() => p.value, v => { p.value = v; }, false, p.label));
}

function chipGroup(options, isOn, toggle, extraClass) {
  const btns = options.map(opt => {
    const b = h('button', { type: 'button', class: 'chip' + (extraClass ? ' ' + extraClass(opt) : '') }, opt);
    b.addEventListener('click', () => { toggle(opt); refresh(); changed(); });
    return b;
  });
  function refresh() {
    btns.forEach((b, i) => {
      const on = isOn(options[i]);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  refresh();
  return h('div', { class: 'chips' }, btns);
}

function chooseField(p, options) {
  return h('div', { class: 'part', role: 'group', 'aria-label': p.label || 'Choose one' }, labelEl(p.label),
    chipGroup(options, o => p.value === o, o => { p.value = p.value === o ? '' : o; }));
}

function tickField(p, options) {
  return h('div', { class: 'part', role: 'group', 'aria-label': p.label || 'Tick any' }, labelEl(p.label),
    chipGroup(options, o => p.value.includes(o), o => {
      const i = p.value.indexOf(o);
      if (i >= 0) p.value.splice(i, 1); else p.value.push(o);
    }));
}

function tickFromField(p, source, rec) {
  const options = tickedIn(rec.answers[source]);
  p.value = p.value.filter(v => options.includes(v));
  if (!options.length) return null;
  return tickField(p, options);
}

function tickCountField(p, options) {
  const rows = options.map(opt => {
    const isOn = () => Object.prototype.hasOwnProperty.call(p.value, opt);
    const btn = h('button', { type: 'button', class: 'chip' }, opt);
    const countWrap = h('div', { class: 'tc-count' });
    const refresh = () => {
      btn.classList.toggle('on', isOn());
      btn.setAttribute('aria-pressed', isOn() ? 'true' : 'false');
      countWrap.replaceChildren();
      if (isOn()) {
        countWrap.append(
          h('span', { class: 'lbl' }, 'How many?'),
          stepper(() => p.value[opt], v => { p.value[opt] = v; }, true, `How many ${opt}`),
        );
      }
    };
    btn.addEventListener('click', () => {
      if (isOn()) delete p.value[opt]; else p.value[opt] = null;
      refresh(); changed();
    });
    refresh();
    return h('div', { class: 'tc-row' }, btn, countWrap);
  });
  return h('div', { class: 'part', role: 'group', 'aria-label': p.label || 'Tick and count' }, labelEl(p.label), h('div', {}, rows));
}

function textField(p) {
  const ta = h('textarea', { rows: '3', 'aria-label': p.label || 'Your answer', placeholder: p.label ? '' : 'Type here…' });
  ta.value = p.value || '';
  ta.addEventListener('input', () => { p.value = ta.value; changed(true); });
  return h('div', { class: 'part' }, labelEl(p.label), ta);
}

let activeRecorder = null;
function stopActiveRecorder() {
  if (activeRecorder && activeRecorder.state !== 'inactive') activeRecorder.stop();
}

function voiceField(arr, ctx, label) {
  const btn = h('button', { type: 'button', class: 'btn btn-voice btn-full' });
  const list = h('div', { class: 'media-list' });
  let recorder = null, timer = null, started = 0;

  const idle = () => {
    btn.classList.remove('recording');
    btn.replaceChildren(icon('mic'), arr.length ? 'Record another voice note' : 'Record a voice note');
  };

  btn.addEventListener('click', async () => {
    if (recorder) { recorder.stop(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast("This browser can't record sound. You can type instead.");
      return;
    }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch (e) { toast('No microphone access. Check the browser is allowed to use it.'); return; }
    const chunks = [];
    const types = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
    const mimeType = types.find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
    recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    activeRecorder = recorder;
    recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = async () => {
      clearInterval(timer);
      stream.getTracks().forEach(t => t.stop());
      const type = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
      recorder = null; activeRecorder = null;
      const blob = new Blob(chunks, { type });
      if (blob.size) {
        const id = await saveMedia(blob, 'voice', ctx);
        arr.push(id);
        changed();
        renderList();
        toast('Voice note saved');
      }
      idle();
    };
    recorder.start();
    started = Date.now();
    btn.classList.add('recording');
    const tick = () => {
      const s = Math.floor((Date.now() - started) / 1000);
      btn.replaceChildren(icon('stop'), `Recording ${Math.floor(s / 60)}:${pad(s % 60)} · tap to stop`);
      if (s >= 180 && recorder) recorder.stop();
    };
    tick();
    timer = setInterval(tick, 500);
  });

  let urls = [];
  const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };
  state.cleanup.push(freeUrls);

  async function renderList() {
    freeUrls();
    const items = [];
    for (const id of arr) {
      const m = await DB.get('media', id);
      if (!m) continue;
      const url = URL.createObjectURL(m.blob);
      urls.push(url);
      items.push(h('div', { class: 'media-item' },
        h('audio', { controls: true, src: url, preload: 'metadata' }),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Delete this voice note',
          onclick: async () => {
            if (!(await ask('Delete this voice note?'))) return;
            arr.splice(arr.indexOf(id), 1);
            await DB.del('media', id);
            changed(); renderList(); idle();
          },
        }, icon('trash'))));
    }
    list.replaceChildren(...items);
  }

  idle();
  renderList();
  return h('div', { class: 'part' }, labelEl(label), btn, list);
}

async function shrinkImage(file, max = 1600) {
  try {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await createImageBitmap(file); }
    // Always redraw the photo, even if it is small: this removes hidden
    // metadata (EXIF), such as the GPS position and phone details.
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.85));
    if (out) return out;
    throw new Error('could not convert photo');
  } catch (e) {
    return null; // couldn't process: don't keep a photo that may still contain location data
  }
}

function photoField(arr, ctx, label) {
  const input = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
  const btn = h('button', { type: 'button', class: 'btn btn-full', onclick: () => input.click() });
  const list = h('div', { class: 'thumbs' });
  const setLabel = () => btn.replaceChildren(icon('camera'), arr.length ? 'Add another photo' : 'Take or add a photo');

  input.addEventListener('change', async () => {
    const files = Array.from(input.files || []);
    input.value = '';
    let saved = 0, failed = 0;
    for (const f of files) {
      const blob = await shrinkImage(f);
      if (!blob) { failed++; continue; }
      arr.push(await saveMedia(blob, 'photo', ctx));
      saved++;
    }
    if (saved) { changed(); renderList(); }
    if (failed) toast(`${failed} photo${failed > 1 ? 's' : ''} couldn't be added. Try taking it with the camera instead.`);
    else if (saved) toast(saved > 1 ? 'Photos saved' : 'Photo saved');
  });

  let urls = [];
  const freeUrls = () => { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; };
  state.cleanup.push(freeUrls);

  async function renderList() {
    freeUrls();
    const items = [];
    for (const id of arr) {
      const m = await DB.get('media', id);
      if (!m) continue;
      const url = URL.createObjectURL(m.blob);
      urls.push(url);
      items.push(h('div', { class: 'thumb' },
        h('img', { src: url, alt: 'Photo you added' }),
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'Delete this photo',
          onclick: async () => {
            if (!(await ask('Delete this photo?'))) return;
            arr.splice(arr.indexOf(id), 1);
            await DB.del('media', id);
            changed(); renderList();
          },
        }, icon('trash'))));
    }
    list.replaceChildren(...items);
    setLabel();
  }

  setLabel();
  renderList();
  return h('div', { class: 'part' }, labelEl(label), input, btn, list);
}

function compareField(q, ans, ctx) {
  const options = COMPARE_OPTIONS[q.compare];
  if (!options) return null;
  const ta = h('textarea', { rows: '2', placeholder: 'What was different? (optional)', 'aria-label': 'Why? (optional)' });
  ta.value = ans.why || '';
  ta.addEventListener('input', () => { ans.why = ta.value; changed(true); });
  const why = h('div', { class: 'why' }, h('div', { class: 'part-label' }, 'Why? (optional)'), ta, voiceField(ans.whyVoice, ctx, ''));
  const showWhy = () => { why.hidden = !isFlagged(ans) && !ans.why && !ans.whyVoice.length; };

  const chips = chipGroup(options, o => ans.compare === o, o => {
    ans.compare = ans.compare === o ? '' : o;
    showWhy();
  }, o => (NOT_FLAGGED.includes(o) ? '' : 'flagged'));
  showWhy();

  return h('div', { class: 'compare', role: 'group', 'aria-label': 'Compared with usual' },
    h('div', { class: 'part-label' }, "Compared with what you'd usually expect here at this time of year"),
    chips, why);
}

function getPots() {
  try { const v = JSON.parse(store(KEYS.pots) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
function setPots(list) { return store(KEYS.pots, JSON.stringify(list)); }

/* Pick-list of this boat's strings / pots (set up once on the phone) */
function potIdField(p) {
  const wrap = h('div', { class: 'part' });
  const draw = () => {
    const opts = getPots();
    if (p.value && !opts.includes(p.value)) opts.push(p.value);
    const chips = opts.length
      ? chipGroup(opts, o => p.value === o, o => { p.value = p.value === o ? '' : o; })
      : h('p', { class: 'help' }, 'No strings or pots set up yet. Add one below.');
    const input = h('input', { type: 'text', placeholder: 'e.g. String 4', 'aria-label': 'New string or pot name' });
    const addRow = h('div', { class: 'add-row', hidden: true }, input,
      h('button', {
        type: 'button', class: 'btn', onclick: () => {
          const v = input.value.trim();
          if (!v) return;
          const list = getPots();
          if (!list.includes(v)) { list.push(v); setPots(list); }
          p.value = v;
          changed();
          draw();
        },
      }, icon('plus'), 'Add'));
    const show = h('button', { type: 'button', class: 'boat-btn', onclick: () => { addRow.hidden = false; show.hidden = true; input.focus(); } }, 'Add a new string or pot');
    wrap.replaceChildren(...[labelEl(p.label), chips, show, addRow].filter(Boolean));
  };
  draw();
  return wrap;
}

function partField(p, def, rec, ctx) {
  // p holds the answer; def is the matching line from questions.txt (options etc.)
  switch (p.type) {
    case 'number': return numberField(p);
    case 'choose': return chooseField(p, def.options);
    case 'tick': return tickField(p, def.options);
    case 'tickcount': return tickCountField(p, def.options);
    case 'tickfrom': return tickFromField(p, def.source, rec);
    case 'text': return textField(p);
    case 'voice': return voiceField(p.value, ctx, p.label);
    case 'photo': return photoField(p.value, ctx, p.label);
    case 'potid': return potIdField(p);
    case 'soak': return numberField(p);
    default: return null;
  }
}

/* ==============================================================
   Screens
   ============================================================== */
function go(screen) {
  stopActiveRecorder();
  state.cleanup.forEach(fn => { try { fn(); } catch (e) { /* ignore */ } });
  state.cleanup = [];
  state.onChange = null;
  state.screen = screen;
  render();
}

async function render() {
  const app = document.getElementById('app');
  let view;
  switch (state.screen) {
    case 'welcome': view = renderWelcome(); break;
    case 'question': view = renderQuestion(); break;
    case 'review': view = await renderReview(); break;
    case 'export': view = await renderExport(); break;
    case 'editor': view = renderEditor(); break;
    default: view = await renderHome();
  }
  if (!view) return;
  app.replaceChildren(...[].concat(view));
  window.scrollTo(0, 0);
}

function topbar(title, left, right) {
  return h('header', { class: 'topbar' },
    left || h('span', { class: 'spacer' }),
    h('div', { class: 'title' }, title),
    right || h('span', { class: 'spacer' }));
}
function backBtn(label, onclick) {
  return h('button', { type: 'button', class: 'btn btn-quiet', onclick }, icon('back'), label);
}

/* ---------- welcome ---------- */
function renderWelcome() {
  const input = h('input', { type: 'text', id: 'boat', autocomplete: 'off', placeholder: 'e.g. Ocean Harvest' });
  input.value = store(KEYS.boat) || '';
  const pots = h('textarea', { id: 'pots', rows: '4', placeholder: 'String 1\nString 2\nString 3' });
  pots.value = getPots().join('\n');
  const done = () => {
    const ok1 = store(KEYS.boat, input.value.trim());
    const ok2 = setPots([...new Set(pots.value.split(/[\n,]/).map(s => s.trim()).filter(Boolean))]);
    if (ok1 === false || ok2 === false) { toast("Couldn't save on this phone. Its storage may be full."); return; }
    store(KEYS.welcomed, '1');
    go('home');
  };
  return [
    topbar(state.settings.appName),
    h('section', { class: 'content' },
      h('h1', {}, 'Welcome'),
      state.settings.intro ? h('p', {}, state.settings.intro) : null,
      h('div', { class: 'banner' }, 'This is a demonstrator. Everything you record stays on this phone unless you choose to export it.'),
      h('div', { class: 'part' },
        h('label', { class: 'part-label', for: 'boat' }, 'Boat name or nickname (optional)'),
        input),
      h('div', { class: 'part' },
        h('label', { class: 'part-label', for: 'pots' }, 'Your strings or pots, one per line'),
        h('p', { class: 'help', style: 'margin:0' }, 'Use the same names as on the sensor pots, so records can be matched to sensor data. You can add more later.'),
        pots),
    ),
    h('footer', { class: 'actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-grow', onclick: done }, 'Continue')),
  ];
}

/* ---------- home ---------- */
async function renderHome() {
  const records = (await DB.all('records')).sort((a, b) => b.created.localeCompare(a.created));
  const drafts = records.filter(r => r.status === 'draft');
  const saved = records.filter(r => r.status !== 'draft');
  const boat = store(KEYS.boat) || '';

  const banners = [];
  if (state.loadErrors.length) {
    banners.push(h('div', { class: 'banner error' },
      h('strong', {}, 'There is a problem with the questions file. '),
      h('ul', { class: 'errors' }, state.loadErrors.slice(0, 5).map(e => h('li', {}, e))),
      h('button', { type: 'button', class: 'btn', onclick: () => go('editor') }, 'Open the questions')));
  }
  if (state.questionsSource === 'edited') {
    banners.push(h('div', { class: 'banner warn' }, 'This phone is using questions that were edited here, not the website copy. ',
      h('button', { type: 'button', class: 'boat-btn', onclick: () => go('editor') }, 'Change this')));
  }

  const draftCards = drafts.map(r => h('div', { class: 'card draft-card' },
    h('div', { class: 'when' }, 'Unfinished record'),
    h('div', { class: 'meta' }, `Started ${niceDate(r.created)}`),
    h('div', { class: 'row', style: 'margin-top:.7rem' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openRecord(r, true) }, 'Carry on'),
      h('button', {
        type: 'button', class: 'btn btn-danger', onclick: async () => {
          if (!(await ask('Throw away this unfinished record, with its photos and voice notes?', 'Discard'))) return;
          await deleteRecord(r); go('home');
        },
      }, 'Discard'))));

  const savedCards = saved.map(r => {
    const flags = Object.values(r.answers).filter(isFlagged).length;
    const landed = r.answers.lobsters_landed && r.answers.lobsters_landed.parts[0] ? r.answers.lobsters_landed.parts[0].value : null;
    const meta = [];
    if (landed !== null && landed !== undefined) meta.push(`${landed} landed`);
    meta.push(flags ? `${flags} unusual` : 'nothing unusual flagged');
    return h('button', { type: 'button', class: 'card record-card', onclick: () => openRecord(r, false) },
      h('div', { class: 'when' }, niceDate(r.created)),
      h('div', { class: 'meta' }, meta.join(' · ')));
  });

  return [
    h('section', { class: 'content' },
      h('div', { class: 'home-head' },
        h('h1', {}, state.settings.appName),
        h('button', { type: 'button', class: 'boat-btn', onclick: () => go('welcome') }, boat || 'Set up boat')),
      banners,
      h('button', { type: 'button', class: 'btn btn-primary btn-big', onclick: newRecord, disabled: state.questions.length ? null : true },
        icon('plus'), 'New haul record'),
      draftCards.length ? h('div', { class: 'list' }, draftCards) : null,
      h('h2', { style: 'font-size:1.05rem;margin-top:.4rem' }, 'Saved on this phone'),
      savedCards.length ? h('div', { class: 'list' }, savedCards)
        : h('p', { class: 'empty' }, 'Records you save will appear here.'),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: () => go('export') }, icon('share'), 'Export'),
        h('button', { type: 'button', class: 'btn', onclick: () => go('editor') }, icon('edit'), 'Questions')),
      isInstalled() ? null : installBanner(),
      h('p', { class: 'foot' }, `Demonstrator only (version ${APP_VERSION}). Records are kept on this phone until you export them.`),
    ),
  ];
}

function isInstalled() {
  return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}
function isApple() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function installBanner() {
  const steps = isApple()
    ? h('ol', {}, h('li', {}, 'Open this page in Safari.'), h('li', {}, 'Tap the Share button (square with an arrow).'), h('li', {}, 'Tap “Add to Home Screen”, then “Add”.'), h('li', {}, 'From now on, open the app from its icon.'))
    : h('ol', {}, h('li', {}, 'Open this page in Chrome.'), h('li', {}, 'Tap the ⋮ menu.'), h('li', {}, 'Tap “Add to Home screen” or “Install app”.'), h('li', {}, 'From now on, open the app from its icon.'));
  return h('div', { class: 'banner warn install' },
    h('strong', {}, 'Put this app on your home screen'),
    h('p', {}, isApple()
      ? 'Important on iPhone and iPad: if the app is only opened in Safari, the phone may delete your records when it hasn\'t been used for 7 days. Once it is on the Home Screen, records are kept.'
      : 'It then opens like a normal app, works offline, and your records are less likely to be cleared by the phone.'),
    steps);
}

/* ---------- starting / opening records ---------- */
async function newRecord() {
  const rec = {
    id: uid(),
    status: 'draft',
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    boat: store(KEYS.boat) || '',
    location: null,
    locationNote: 'Finding location…',
    questionsVersion: questionsVersion(),
    answers: {},
  };
  state.record = rec;
  state.qIndex = 0;
  await saveRecordNow();
  findLocation(rec);
  go('question');
}

function findLocation(rec) {
  if (!navigator.geolocation) { rec.locationNote = 'Location not available'; return; }
  navigator.geolocation.getCurrentPosition(pos => {
    rec.location = { lat: +pos.coords.latitude.toFixed(5), lon: +pos.coords.longitude.toFixed(5), acc: Math.round(pos.coords.accuracy) };
    rec.locationNote = 'Location saved';
    if (state.record && state.record.id === rec.id) { saveRecordNow(); updateLocationLine(); }
  }, () => {
    rec.locationNote = 'Location not saved';
    if (state.record && state.record.id === rec.id) { saveRecordNow(); updateLocationLine(); }
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
}
function updateLocationLine() {
  const el = document.getElementById('loc-line');
  if (el && state.record) el.replaceChildren(icon('pin'), ' ', state.record.locationNote);
}

function openRecord(rec, carryOn) {
  state.record = rec;
  if (carryOn) {
    const vis = visibleQuestions(rec);
    const firstEmpty = vis.findIndex(q => !isAnswered(rec.answers[q.id]));
    state.qIndex = firstEmpty >= 0 ? firstEmpty : vis.length;
    go(firstEmpty >= 0 ? 'question' : 'review');
  } else {
    go('review');
  }
}

/* ---------- one question ---------- */
function renderQuestion() {
  const rec = state.record;
  if (!rec) { go('home'); return null; }
  const vis = visibleQuestions(rec);
  if (state.qIndex < 0) state.qIndex = 0;
  if (state.qIndex >= vis.length) { go('review'); return null; }

  const q = vis[state.qIndex];
  const ans = ensureAnswer(rec, q);
  const ctx = { recordId: rec.id, qid: q.id };
  const isLast = state.qIndex === vis.length - 1;
  const total = vis.length;

  const fields = ans.parts.map((p, i) => partField(p, q.parts[i], rec, ctx));
  const nextBtn = h('button', { type: 'button', class: 'btn btn-primary btn-grow' });
  const updateNext = () => {
    const answered = isAnswered(ans);
    nextBtn.textContent = isLast ? (answered ? 'Check and save' : 'Skip and check') : (answered ? 'Next' : 'Skip');
  };
  state.onChange = updateNext;
  updateNext();

  nextBtn.addEventListener('click', async () => {
    await saveRecordNow();
    state.qIndex++;
    go(state.qIndex >= visibleQuestions(rec).length ? 'review' : 'question');
  });

  const goBack = async () => {
    await saveRecordNow();
    if (state.qIndex === 0) go('home');
    else { state.qIndex--; go('question'); }
  };

  const closeBtn = h('button', {
    type: 'button', class: 'btn btn-quiet', onclick: async () => {
      await saveRecordNow();
      if (rec.status === 'draft') toast('Kept as unfinished. Carry on any time.');
      go('home');
    },
  }, icon('close'), 'Close');

  return [
    topbar(rec.status === 'draft' ? 'New record' : 'Edit record', backBtn('Back', goBack), closeBtn),
    h('section', { class: 'content' },
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(state.qIndex + 1) },
        h('div', { style: `width:${Math.round(((state.qIndex + 1) / total) * 100)}%` })),
      h('div', { class: 'eyebrow' },
        h('span', {}, `${q.section ? q.section + ' · ' : ''}Question ${state.qIndex + 1} of ${total}`),
        state.qIndex === 0 ? h('span', { id: 'loc-line' }, icon('pin'), ' ', rec.locationNote || '') : null),
      h('h2', {}, q.title),
      q.help ? h('p', { class: 'help' }, q.help) : null,
      fields,
      compareField(q, ans, ctx),
    ),
    h('footer', { class: 'actions' },
      h('button', { type: 'button', class: 'btn', onclick: goBack }, 'Back'),
      nextBtn),
  ];
}

/* ---------- review ---------- */
async function renderReview() {
  const rec = state.record;
  if (!rec) { go('home'); return null; }
  const vis = visibleQuestions(rec);
  const shown = new Set();
  const blocks = [];
  let lastSection = null;

  const card = (qid, ans, title, index) => {
    const bits = ans ? summarise(ans) : [];
    const flagged = isFlagged(ans);
    const children = [
      h('div', { class: 'q' }, title),
      bits.length ? bits.map(b => h('div', { class: 'a' }, b)) : h('div', { class: 'skipped' }, 'Skipped'),
    ];
    if (ans && ans.compare) children.push(h('span', { class: 'badge' + (flagged ? ' flag' : '') }, flagged ? `⚑ ${ans.compare}` : ans.compare));
    if (ans && ans.why) children.push(h('div', { class: 'why-text' }, `Why: ${ans.why}`));
    if (ans && ans.whyVoice && ans.whyVoice.length) children.push(h('div', { class: 'why-text' }, `Why: ${ans.whyVoice.length} voice note${ans.whyVoice.length > 1 ? 's' : ''}`));
    if (index >= 0) children.push(h('span', { class: 'edit-hint' }, 'Tap to change'));
    return index >= 0
      ? h('button', { type: 'button', class: 'card review-card' + (flagged ? ' flagged' : ''), onclick: () => { state.qIndex = index; go('question'); } }, children)
      : h('div', { class: 'card review-card' }, children);
  };

  vis.forEach((q, i) => {
    if (q.section !== lastSection) { blocks.push(h('div', { class: 'section-title' }, q.section || ' ')); lastSection = q.section; }
    shown.add(q.id);
    blocks.push(card(q.id, rec.answers[q.id], q.title, i));
  });
  const extra = Object.entries(rec.answers).filter(([id, a]) => !shown.has(id) && isAnswered(a));
  if (extra.length) {
    blocks.push(h('div', { class: 'section-title' }, 'Questions no longer asked'));
    extra.forEach(([id, a]) => blocks.push(card(id, a, a.title, -1)));
  }

  const flags = Object.values(rec.answers).filter(isFlagged).length;
  const loc = rec.location ? `${rec.location.lat}, ${rec.location.lon} (±${rec.location.acc} m)` : (rec.locationNote || 'Not saved');
  const isDraft = rec.status === 'draft';

  const saveBtn = h('button', {
    type: 'button', class: 'btn btn-primary btn-grow', onclick: async () => {
      rec.status = 'saved';
      await saveRecordNow();
      toast(isDraft ? 'Record saved on this phone' : 'Changes saved');
      state.record = null;
      go('home');
    },
  }, icon('check'), isDraft ? 'Save record' : 'Done');

  return [
    topbar(isDraft ? 'Check' : 'Record', backBtn(isDraft ? 'Back' : 'Home', () => {
      if (isDraft) { state.qIndex = Math.max(0, vis.length - 1); go('question'); } else { state.record = null; go('home'); }
    })),
    h('section', { class: 'content' },
      h('dl', { class: 'meta-grid card' },
        h('dt', {}, 'When'), h('dd', {}, niceDate(rec.created)),
        h('dt', {}, 'Where'), h('dd', {}, loc),
        h('dt', {}, 'Boat'), h('dd', {}, rec.boat || '-'),
        h('dt', {}, 'Unusual'), h('dd', {}, flags ? `${flags} flagged` : 'Nothing flagged')),
      blocks,
      isDraft ? null : h('button', {
        type: 'button', class: 'btn btn-danger btn-full', onclick: async () => {
          if (!(await ask('Delete this record, with its photos and voice notes? This cannot be undone.'))) return;
          await deleteRecord(rec); state.record = null; toast('Record deleted'); go('home');
        },
      }, icon('trash'), 'Delete this record'),
    ),
    h('footer', { class: 'actions' }, saveBtn),
  ];
}

/* ---------- export ---------- */
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // Stop Excel treating typed text as a formula (e.g. "=..." or "+..."). Real numbers are left alone.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function extFor(type) {
  const t = (type || '').toLowerCase();
  if (t.includes('jpeg') || t.includes('jpg')) return 'jpg';
  if (t.includes('png')) return 'png';
  if (t.includes('heic')) return 'heic';
  if (t.includes('webp')) return 'webp';
  if (t.includes('mp4') || t.includes('aac') || t.includes('m4a')) return 'm4a';
  if (t.includes('webm')) return 'webm';
  if (t.includes('ogg')) return 'ogg';
  if (t.includes('wav')) return 'wav';
  return 'bin';
}

/*
  EXPORT FORMAT
  - records.csv          one row per haul, fixed columns (built from questions.txt), ready for
                         statistics / Bayesian networks and joining to sensor data
  - notes.csv            one row per typed note, voice note or photo, ready for qualitative coding
  - data_dictionary.csv  what every column in records.csv means and how it is coded
  Missing values are written as NA:
    - question skipped, or not asked (see the <question>__status column)
  0 means "answered, and this option was not ticked".
*/
const NA = 'NA';
const COMPARE_SCORES = {
  amount: { 'Lower than usual': -1, 'Normal': 0, 'Higher than usual': 1 },
  unusual: { 'Normal': 0, 'A bit unusual': 1, 'Very unusual': 2 },
};
const TYPE_NAMES = { number: 'number', soak: 'soak_days', potid: 'pot_id', choose: 'choice', tick: 'ticked', tickfrom: 'ticked', tickcount: 'ticked', text: 'text', voice: 'voice', photo: 'photo' };

function isoUTC(d) { return d.toISOString().replace(/\.\d{3}Z$/, 'Z'); }
function isoLocal(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

/* find the answer to a given answer box, even if questions were reordered since */
function answerPart(rec, q, def, i) {
  const ans = rec.answers[q.id];
  if (!ans) return null;
  return ans.parts.find(p => p.type === def.type && p.label === def.label)
    || (ans.parts[i] && ans.parts[i].type === def.type ? ans.parts[i] : null);
}
function questionStatus(rec, q) {
  if (q.hidden || (q.onlyIf && !partsAnswered(rec.answers[q.onlyIf]))) return 'not_asked';
  return isAnswered(rec.answers[q.id]) ? 'answered' : 'skipped';
}
function specialValue(rec, type) {
  for (const q of state.questions) {
    const i = q.parts.findIndex(p => p.type === type);
    if (i >= 0) {
      const p = answerPart(rec, q, q.parts[i], i);
      if (p && hasValue(p.value)) return p.value;
    }
  }
  // fall back to any answer of that type (e.g. from an older questions file)
  for (const ans of Object.values(rec.answers)) {
    const p = ans.parts.find(x => x.type === type && hasValue(x.value));
    if (p) return p.value;
  }
  return null;
}
function optionsOf(def) {
  if (def.options) return def.options;
  if (def.type === 'tickfrom') {
    const src = state.questions.find(q => q.id === def.source);
    if (!src) return [];
    const out = [];
    src.parts.forEach(p => { if (p.options) out.push(...p.options); });
    return out;
  }
  return [];
}

/* Builds the list of columns for records.csv from the questions file. */
function buildColumns() {
  const cols = [];
  const col = (name, spec) => cols.push(Object.assign({ name, qid: '', section: '', question: '', allowed: '' }, spec));
  const hasPot = state.questions.some(q => q.parts.some(p => p.type === 'potid'));
  const hasSoak = state.questions.some(q => q.parts.some(p => p.type === 'soak'));

  col('record_id', { type: 'id', meaning: 'Unique ID of this record. Links to notes.csv and to media file names.', get: r => r.id });
  col('boat', { type: 'text', meaning: 'Boat name entered on the phone.', get: r => r.boat || NA });
  col('pot_id', { type: 'category', meaning: hasPot ? 'String or pot hauled (from the pick-list on the phone). Use to match sensor data.' : 'No POT ID: line in the questions file.', get: r => specialValue(r, 'potid') || NA });
  col('haul_time_local', { type: 'datetime', meaning: 'When the record was started (≈ haul time), local time with UTC offset (ISO 8601).', get: r => isoLocal(new Date(r.created)) });
  col('haul_time_utc', { type: 'datetime', meaning: 'Same as haul_time_local, in UTC.', get: r => isoUTC(new Date(r.created)) });
  col('soak_days', { type: 'number', meaning: hasSoak ? 'Days since the pots were last hauled.' : 'No SOAK DAYS: line in the questions file.', get: r => { const v = specialValue(r, 'soak'); return v === null ? NA : v; } });
  col('haul_window_start_utc', { type: 'datetime', meaning: 'Start of the period the pots were in the water (haul time minus soak_days), UTC. Use with haul_window_end_utc to summarise sensor data.', get: r => { const v = specialValue(r, 'soak'); return v === null ? NA : isoUTC(new Date(new Date(r.created).getTime() - v * 86400000)); } });
  col('haul_window_end_utc', { type: 'datetime', meaning: 'End of the soak period (= haul_time_utc).', get: r => isoUTC(new Date(r.created)) });
  col('latitude', { type: 'number', meaning: 'Phone GPS latitude when the record was started (decimal degrees, WGS84).', get: r => r.location ? r.location.lat : NA });
  col('longitude', { type: 'number', meaning: 'Phone GPS longitude (decimal degrees, WGS84).', get: r => r.location ? r.location.lon : NA });
  col('location_accuracy_m', { type: 'number', meaning: 'GPS accuracy reported by the phone, in metres.', get: r => r.location ? r.location.acc : NA });
  col('last_edited_utc', { type: 'datetime', meaning: 'When the record was last changed, UTC.', get: r => isoUTC(new Date(r.updated || r.created)) });
  col('questions_version', { type: 'id', meaning: 'Fingerprint of the questions file in use when the record was made. Changes whenever questions.txt changes.', get: r => r.questionsVersion || NA });
  col('n_unusual_flags', { type: 'count', meaning: 'Number of questions where the answer to "compared with usual" was not Normal or Not sure.', get: r => Object.values(r.answers).filter(isFlagged).length });

  for (const q of state.questions) {
    const base = { qid: q.id, section: q.section, question: q.title };
    const answered = r => questionStatus(r, q) === 'answered';
    col(`${q.id}__status`, Object.assign({}, base, {
      type: 'category', allowed: 'answered; skipped; not_asked',
      meaning: 'answered = at least one answer given; skipped = shown but left blank; not_asked = hidden, or ONLY IF condition not met. When not answered, this question\'s other columns are NA.',
      get: r => questionStatus(r, q),
    }));

    const names = q.parts.map(p => p.label ? slug(p.label) : TYPE_NAMES[p.type]);
    q.parts.forEach((def, i) => {
      if (def.type === 'potid' || def.type === 'soak') return; // already in the key columns
      let name = q.id;
      if (q.parts.length > 1 && names[i] !== q.id) name += '__' + names[i] + (names.filter(n => n === names[i]).length > 1 ? i + 1 : '');
      const label = def.label || '';
      const val = r => (answered(r) ? answerPart(r, q, def, i) : null);

      switch (def.type) {
        case 'number':
          col(name, Object.assign({}, base, { type: 'number', meaning: label || 'Number entered.', get: r => { const p = val(r); return p && p.value !== null ? p.value : NA; } }));
          break;
        case 'choose':
          col(name, Object.assign({}, base, { type: 'category', allowed: def.options.join('; '), meaning: (label ? label + ' - ' : '') + 'one option chosen. NA if none chosen.', get: r => { const p = val(r); return p && p.value ? p.value : NA; } }));
          break;
        case 'text':
          col(name, Object.assign({}, base, { type: 'text', meaning: (label || 'Typed answer') + '. Also listed in notes.csv for coding.', get: r => { const p = val(r); return p ? (p.value || '') : NA; } }));
          break;
        case 'tick': case 'tickfrom':
          for (const opt of optionsOf(def)) {
            col(`${name}__${slug(opt)}`, Object.assign({}, base, { type: 'binary', allowed: '1; 0', meaning: `${label ? label + ' ' : ''}"${opt}": 1 = ticked, 0 = not ticked.`, get: r => { const p = val(r); return p ? (p.value.includes(opt) ? 1 : 0) : NA; } }));
          }
          break;
        case 'tickcount':
          for (const opt of def.options) {
            const has = p => Object.prototype.hasOwnProperty.call(p.value, opt);
            col(`${name}__${slug(opt)}`, Object.assign({}, base, { type: 'binary', allowed: '1; 0', meaning: `"${opt}" present: 1 = ticked, 0 = not ticked.`, get: r => { const p = val(r); return p ? (has(p) ? 1 : 0) : NA; } }));
            col(`${name}__${slug(opt)}_count`, Object.assign({}, base, { type: 'count', meaning: `How many "${opt}". 0 if not ticked; NA if ticked but no number given.`, get: r => { const p = val(r); if (!p) return NA; if (!has(p)) return 0; const c = p.value[opt]; return c === null || c === undefined ? NA : c; } }));
          }
          break;
        case 'voice': case 'photo':
          col(`${name}_n`, Object.assign({}, base, { type: 'count', meaning: `Number of ${def.type === 'voice' ? 'voice notes' : 'photos'}. Files are listed in notes.csv.`, get: r => { const p = val(r); return p ? p.value.length : NA; } }));
          break;
      }
    });

    if (q.compare !== 'none') {
      const scores = COMPARE_SCORES[q.compare];
      col(`${q.id}__vs_usual`, Object.assign({}, base, { type: 'category', allowed: COMPARE_OPTIONS[q.compare].join('; '), meaning: 'Fisher\'s answer to "compared with what you\'d usually expect here at this time of year". NA if not answered.', get: r => (answered(r) && r.answers[q.id].compare) ? r.answers[q.id].compare : NA }));
      col(`${q.id}__vs_usual_score`, Object.assign({}, base, {
        type: 'ordinal', allowed: Object.values(scores).join('; '),
        meaning: 'Same answer as a number: ' + Object.entries(scores).map(([k, v]) => `${v} = ${k}`).join(', ') + '. "Not sure" and unanswered are NA.',
        get: r => { const c = answered(r) ? r.answers[q.id].compare : ''; return Object.prototype.hasOwnProperty.call(scores, c) ? scores[c] : NA; },
      }));
      col(`${q.id}__why_notes_n`, Object.assign({}, base, { type: 'count', meaning: 'Number of "why?" notes (typed or voice) for this question. The notes themselves are in notes.csv.', get: r => { if (!answered(r)) return NA; const a = r.answers[q.id]; return (a.why ? 1 : 0) + (a.whyVoice || []).length; } }));
    }
  }
  return cols;
}

function contextOf(ans) {
  const bits = summarise(Object.assign({}, ans, { parts: ans.parts.filter(p => !['text', 'voice', 'photo'].includes(p.type)) }));
  if (ans.compare) bits.push(`Compared with usual: ${ans.compare}`);
  return bits.join(' | ');
}

async function buildExport(records) {
  const enc = new TextEncoder();
  const files = [];
  const csvText = rows => '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

  /* --- records.csv --- */
  const cols = buildColumns();
  const recordRows = [cols.map(c => c.name), ...records.map(r => cols.map(c => { const v = c.get(r); return v === undefined || v === null ? NA : v; }))];

  /* --- media files + notes.csv --- */
  const noteCols = ['note_id', 'record_id', 'boat', 'pot_id', 'haul_time_utc', 'latitude', 'longitude', 'section', 'question_id', 'question', 'note_kind', 'answer_context', 'text', 'media_file', 'transcript'];
  const noteRows = [noteCols];
  for (const rec of records) {
    const d = new Date(rec.created);
    const potId = specialValue(rec, 'potid') || NA;
    let n = 0;
    let mediaN = 0; // one counter per record, so every media file name is unique
    const order = [...state.questions.map(q => q.id), ...Object.keys(rec.answers).filter(id => !state.questions.some(q => q.id === id))];
    const add = (qid, ans, kind, text, file) => {
      n++;
      noteRows.push([`${rec.id}-${n}`, rec.id, rec.boat || NA, potId, isoUTC(d),
        rec.location ? rec.location.lat : NA, rec.location ? rec.location.lon : NA,
        ans.section || '', qid, ans.title || '', kind, contextOf(ans), text || '', file || '', '']);
    };
    const saveMediaFile = async (id, qid, kind, k) => {
      const m = await DB.get('media', id);
      if (!m) return '';
      const name = `media/${isoDate(d)}_${rec.id}_${qid}_${kind}${k}.${extFor(m.type)}`;
      files.push({ name, data: new Uint8Array(await m.blob.arrayBuffer()) });
      return name;
    };
    for (const qid of order) {
      const ans = rec.answers[qid];
      if (!ans || !isAnswered(ans)) continue;
      for (const p of ans.parts) {
        if (p.type === 'text' && p.value && p.value.trim()) add(qid, ans, 'typed_answer', p.value.trim(), '');
        if (p.type === 'voice') for (const id of p.value) add(qid, ans, 'voice_answer', '', await saveMediaFile(id, qid, 'voice', ++mediaN));
        if (p.type === 'photo') for (const id of p.value) add(qid, ans, 'photo', '', await saveMediaFile(id, qid, 'photo', ++mediaN));
      }
      if (ans.why && ans.why.trim()) add(qid, ans, 'typed_why', ans.why.trim(), '');
      for (const id of (ans.whyVoice || [])) add(qid, ans, 'voice_why', '', await saveMediaFile(id, qid, 'why_voice', ++mediaN));
    }
  }

  /* --- data_dictionary.csv --- */
  const dict = [['column', 'question_id', 'section', 'question', 'type', 'allowed_values', 'meaning']];
  cols.forEach(c => dict.push([c.name, c.qid, c.section, c.question, c.type, c.allowed, c.meaning]));
  dict.push(['', '', '', '', '', '', '']);
  dict.push(['notes.csv columns', '', '', '', '', '', '']);
  [
    ['note_id', 'id', 'Unique ID of the note: <record_id>-<number>. Use as the unit for qualitative coding.'],
    ['record_id', 'id', 'Links the note to its row in records.csv.'],
    ['boat / pot_id / haul_time_utc / latitude / longitude', '', 'Copied from the record, so notes can be filtered by place and time.'],
    ['section / question_id / question', '', 'Which question the note belongs to.'],
    ['note_kind', 'typed_answer; voice_answer; typed_why; voice_why; photo', 'typed_answer / voice_answer = answer to a free-text question; typed_why / voice_why = explanation given after flagging something as unusual; photo = picture.'],
    ['answer_context', 'text', 'The fisher\'s other answers to the same question, e.g. "Lobsters landed: 8 | Compared with usual: Lower than usual". Gives the coder context.'],
    ['text', 'text', 'Typed text. Empty for voice notes and photos.'],
    ['media_file', 'text', 'Path of the voice note or photo inside this export.'],
    ['transcript', 'text', 'Empty on export. Fill in with the transcript of voice notes before coding.'],
  ].forEach(([c, a, m]) => dict.push([c, '', '', '', '', a, m]));

  const readme = [
    `${state.settings.appName} - data export`,
    `Exported: ${isoLocal(new Date())}`,
    `Records: ${records.length}`,
    '',
    'FILES',
    'records.csv          One row per haul. Fixed columns, built from the questions file.',
    '                     Ready for statistics, Bayesian networks, and joining to sensor data',
    '                     (match on pot_id and haul_window_start_utc .. haul_window_end_utc).',
    'notes.csv            One row per typed note, voice note or photo, with context.',
    '                     The unit for qualitative (open / axial) coding. Fill in the',
    '                     transcript column for voice notes.',
    'data_dictionary.csv  What every column means and how it is coded.',
    'records.json         Everything, in full detail, exactly as stored on the phone.',
    'questions.txt        The questions file in use when this export was made.',
    'media/               Photos and voice notes. File names start with date and record_id.',
    '',
    'CODING CONVENTIONS',
    'NA      = no answer (question skipped or not asked - see <question>__status).',
    '0 / 1   = option not ticked / ticked (only when the question was answered).',
    '__vs_usual_score: amount questions -1 lower, 0 normal, +1 higher;',
    '                  unusual questions 0 normal, 1 a bit unusual, 2 very unusual;',
    '                  "Not sure" = NA.',
    'Times   = ISO 8601. *_utc columns are UTC; haul_time_local includes the UTC offset.',
    'Text files are UTF-8 with a byte-order mark, so Excel opens them correctly.',
  ].join('\r\n');

  const recordsCsv = csvText(recordRows);
  files.unshift(
    { name: 'records.csv', data: enc.encode(recordsCsv) },
    { name: 'notes.csv', data: enc.encode(csvText(noteRows)) },
    { name: 'data_dictionary.csv', data: enc.encode(csvText(dict)) },
    { name: 'records.json', data: enc.encode(JSON.stringify(records, null, 2)) },
    { name: 'questions.txt', data: enc.encode(state.questionsText) },
    { name: 'README.txt', data: enc.encode(readme) },
  );
  return { zip: makeZip(files), csv: recordsCsv };
}

/* Minimal .zip writer (no compression) - avoids needing any outside code. */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, b) => s + b.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function renderExport() {
  const all = await DB.all('records');
  const records = all.filter(r => r.status !== 'draft').sort((a, b) => a.created.localeCompare(b.created));
  const drafts = all.length - records.length;
  const fname = `${slug(state.settings.appName)}_export_${isoDate(new Date())}`;
  const canShareFiles = !!(navigator.canShare && navigator.share);

  const status = h('p', { class: 'foot' });
  const busy = async (fn) => {
    status.textContent = 'Preparing…';
    try { await fn(); status.textContent = ''; }
    catch (e) { status.textContent = e && e.name === 'AbortError' ? '' : "Couldn't export. Try “Download” instead."; }
  };

  const shareBtn = h('button', {
    type: 'button', class: 'btn btn-primary btn-full', onclick: () => busy(async () => {
      const { zip } = await buildExport(records);
      const file = new File([zip], `${fname}.zip`, { type: 'application/zip' });
      if (navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: `${state.settings.appName} export` });
      else { downloadBlob(zip, `${fname}.zip`); toast('Downloaded'); }
    }),
  }, icon('share'), 'Share (email, WhatsApp…)');

  const dlBtn = h('button', {
    type: 'button', class: 'btn btn-full', onclick: () => busy(async () => {
      const { zip } = await buildExport(records);
      downloadBlob(zip, `${fname}.zip`);
      toast('Downloaded');
    }),
  }, icon('download'), 'Download everything (.zip)');

  const csvBtn = h('button', {
    type: 'button', class: 'btn btn-full', onclick: () => busy(async () => {
      const { csv } = await buildExport(records);
      downloadBlob(new Blob([csv], { type: 'text/csv' }), `${fname}_records.csv`);
      toast('Downloaded');
    }),
  }, icon('download'), 'Download records table only (.csv)');

  return [
    topbar('Export', backBtn('Home', () => go('home'))),
    h('section', { class: 'content' },
      h('h2', {}, `${records.length} saved record${records.length === 1 ? '' : 's'}`),
      drafts ? h('p', { class: 'foot' }, `${drafts} unfinished record${drafts > 1 ? 's are' : ' is'} not included until saved.`) : null,
      h('p', {}, 'The export is one .zip file containing: a table of all records (one row per haul), a table of every note, voice note and photo, a guide to the columns, and the photo and voice files.'),
      records.length ? [canShareFiles ? shareBtn : null, dlBtn, csvBtn, status]
        : h('p', { class: 'empty' }, 'There is nothing to export yet.'),
      h('hr', { style: 'border:0;border-top:1px solid var(--line);width:100%' }),
      h('button', {
        type: 'button', class: 'btn btn-danger btn-full', onclick: async () => {
          if (!all.length) { toast('There are no records to delete'); return; }
          if (!(await ask(`Delete all ${all.length} records, photos and voice notes from this phone? Export first if you want to keep them. This cannot be undone.`, 'Delete all'))) return;
          await DB.clear('records'); await DB.clear('media');
          toast('All records deleted'); go('home');
        },
      }, icon('trash'), 'Delete all records from this phone'),
    ),
  ];
}

/* ---------- question editor ---------- */
function renderEditor() {
  const ta = h('textarea', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', 'aria-label': 'Questions file' });
  ta.value = state.questionsText;
  // Skip past the instructions at the top so the questions are visible first.
  setTimeout(() => {
    const idx = ta.value.search(/^(APP NAME|SECTION|QUESTION)\s*:/m);
    if (idx > 0) ta.scrollTop = ta.value.slice(0, idx).split('\n').length * parseFloat(getComputedStyle(ta).lineHeight || '20') - 8;
  }, 0);
  const result = h('div', { class: 'part' });

  const check = () => {
    const p = parseQuestions(ta.value);
    result.replaceChildren(p.errors.length
      ? h('div', { class: 'banner error' }, h('strong', {}, `${p.errors.length} problem${p.errors.length > 1 ? 's' : ''} to fix:`), h('ul', { class: 'errors' }, p.errors.map(e => h('li', {}, e))))
      : h('div', { class: 'banner' }, `Looks good: ${p.questions.filter(q => !q.hidden).length} questions will be asked.`));
    return p;
  };

  const sourceNote = {
    file: 'Showing the questions file from the website.',
    offline: 'Showing the last copy of the questions file this phone downloaded (you seem to be offline).',
    edited: 'Showing questions that were edited on this phone.',
  }[state.questionsSource];

  return [
    topbar('Questions', backBtn('Home', () => go('home'))),
    h('section', { class: 'content editor' },
      h('p', {}, sourceNote),
      h('details', { class: 'foot' },
        h('summary', {}, 'How to edit'),
        h('p', {}, 'Change the wording, add or remove options, or copy a whole question block to make a new one. The notes at the top of the file explain each line. Tap “Use on this phone” to try your changes straight away.'),
        h('p', {}, 'Changes made here only affect this phone. To change the questions for everyone, tap “Download” or “Copy”, then paste the text into questions.txt on GitHub.')),
      ta,
      result,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn', onclick: check }, 'Check'),
        h('button', {
          type: 'button', class: 'btn btn-primary', onclick: () => {
            const p = check();
            if (p.errors.length) { toast('Fix the problems first'); return; }
            if (!store(KEYS.override, ta.value)) { toast("Couldn't save on this phone. Its storage may be full."); return; }
            state.questionsSource = 'edited';
            applyQuestions(ta.value);
            toast('Now using these questions on this phone');
            go('home');
          },
        }, 'Use on this phone')),
      h('div', { class: 'row' },
        h('button', {
          type: 'button', class: 'btn', onclick: async () => {
            try { await navigator.clipboard.writeText(ta.value); toast('Copied'); }
            catch (e) { ta.select(); toast('Select all and copy'); }
          },
        }, 'Copy'),
        h('button', { type: 'button', class: 'btn', onclick: () => downloadBlob(new Blob([ta.value], { type: 'text/plain' }), 'questions.txt') }, icon('download'), 'Download')),
      state.questionsSource === 'edited' ? h('button', {
        type: 'button', class: 'btn btn-danger btn-full', onclick: async () => {
          if (!(await ask('Go back to the questions file from the website? Your edits on this phone will be lost.', 'Go back'))) return;
          store(KEYS.override, null);
          await loadQuestions();
          toast('Back to the website questions');
          go('home');
        },
      }, 'Go back to the website questions') : null,
    ),
  ];
}

/* ==============================================================
   Start up
   ============================================================== */
async function start() {
  try {
    await DB.open();
  } catch (e) {
    document.getElementById('app').replaceChildren(h('p', { class: 'loading' }, "This browser won't let the app store records. Try Safari or Chrome, and not a private/incognito window."));
    return;
  }
  // Ask the phone not to clear the app's storage when space runs low.
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then(p => p || navigator.storage.persist()).catch(() => {});
  }
  await loadQuestions();
  go(store(KEYS.welcomed) ? 'home' : 'welcome');

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support not available here */ });
  }
}

document.addEventListener('visibilitychange', () => { if (document.hidden) saveRecordNow(); });
start();

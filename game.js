/* ==========================================================
   CHAOS CHICKEN – game.js
   Menü, Charakterauswahl, Runden-Loop (Party-Box → Bauen →
   Rennen → Wertung), Daily Challenge, Rendering der Tiere.
   Ziel: 5 Punkte.
   ========================================================== */
(() => {
  'use strict';

  /* ───────────── Abhängigkeiten prüfen ───────────── */

  // Fehlt eine der Dateien (oder ist sie abgestürzt), zeigen wir einen
  // verständlichen Hinweis statt einer toten Seite.
  const missingFiles = [];
  try { if (typeof Blocks === 'undefined') missingFiles.push('blocks.js'); } catch (e) { missingFiles.push('blocks.js'); }
  try { if (typeof Physics === 'undefined') missingFiles.push('physics.js'); } catch (e) { missingFiles.push('physics.js'); }
  if (missingFiles.length) {
    const msg = `Diese Datei(en) fehlen oder sind kaputt: ${missingFiles.join(', ')}`;
    if (typeof window.chaosFatal === 'function') window.chaosFatal(msg);
    else if (window.console) console.error(msg);
    return;
  }

  /* ───────────── Konstanten ───────────── */

  const $ = (id) => document.getElementById(id);
  const T = Blocks.TILE;
  const COLS = 32;
  const ROWS = 18;
  const W = COLS * T;   // 1280
  const H = ROWS * T;   // 720
  const STEP = 1 / 120;
  const INK = '#2B1A4A';

  const WIN_POINTS = 5;
  const PTS = { goal: 1, first: 0.5, solo: 0.5, trap: 0.25, coin: 0.25 };
  const SEG_CLASS = { goal: 'seg-goal', first: 'seg-first', solo: 'seg-solo', trap: 'seg-trap', coin: 'seg-comeback' };
  const SEG_LABEL = { goal: 'Ziel erreicht', first: 'Erster im Ziel', solo: 'Solo-Bonus', trap: 'Falle hat Gegner erwischt', coin: 'Münze' };
  const TIMES = { party: 15, build: 10, run: 30 };

  const CHARS = {
    chicken: { name: 'Huhn',     emoji: '🐔', color: '#FFD23F' },
    horse:   { name: 'Pferd',    emoji: '🐴', color: '#D9894A' },
    sheep:   { name: 'Schaf',    emoji: '🐑', color: '#F3EEFF' },
    raccoon: { name: 'Waschbär', emoji: '🦝', color: '#9C97B8' },
  };
  const PCOLORS = ['#FF3B5C', '#3DA5FF', '#16C79A', '#FF8A1F'];

  const sfx = (name) => {
    try { if (window.Sound) window.Sound.play(name); } catch (e) { /* egal */ }
  };

  /* ───────────── Kleine Helfer ───────────── */

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const pad = (n) => String(n).padStart(2, '0');

  function fmtPts(x) {
    return String(Math.round(x * 100) / 100).replace('.', ',');
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function dateKey(d = new Date()) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const r = clamp((n >> 16) + amt, 0, 255);
    const g = clamp(((n >> 8) & 255) + amt, 0, 255);
    const b = clamp((n & 255) + amt, 0, 255);
    return `rgb(${r},${g},${b})`;
  }

  /* ───────────── Canvas ───────────── */

  const canvas = $('gameCanvas');
  const ctx = canvas.getContext('2d');
  const RS = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
  canvas.width = Math.round(W * RS);
  canvas.height = Math.round(H * RS);

  function makeLayer() {
    const c = document.createElement('canvas');
    c.width = Math.round(W * RS);
    c.height = Math.round(H * RS);
    return c;
  }
  const bgLayer = makeLayer();
  const terrainLayer = makeLayer();

  /* ───────────── Spielzustand ───────────── */

  const G = {
    screen: 'menu',      // menu | select | game
    mode: 'solo',        // solo | duo | daily
    phase: 'idle',       // idle | party | build | countdown | run | runEnd | score | win
    paused: false,
    time: 0,
    timers: [],
    uiToken: 0,

    rng: Math.random,    // Bots & Kleinkram
    boxRng: Math.random, // Party-Boxen
    seedKey: null,

    level: null,
    world: null,
    nav: null,
    occ: null,
    blocks: [],
    players: [],
    round: 0,

    left: 0,
    dur: 0,
    lastSec: null,
    acc: 0,
    runTime: 0,
    finishOrder: [],
    buildEnding: false,
    scoreShownAt: 0,

    box: [],
    partyEls: [],
    particles: [],
    shake: 0,
    ev: [],
    menuIndex: -1,
  };

  const sel = { humans: 1, cursor: [0, 1], ready: [false, false], choice: [null, null] };

  const cards = Array.from(document.querySelectorAll('.char-card'));
  const CARD_CHARS = cards.map((c) => c.dataset.char);
  const menuBtns = Array.from(document.querySelectorAll('.menu-buttons [data-mode]'));

  /* ───────────── Zeitplaner (läuft mit Spielzeit, pausierbar) ───────────── */

  function later(sec, fn) {
    G.timers.push({ at: G.time + sec, fn });
  }

  function runTimers() {
    if (!G.timers.length) return;
    const due = G.timers.filter((t) => t.at <= G.time);
    if (!due.length) return;
    G.timers = G.timers.filter((t) => t.at > G.time);
    due.forEach((t) => t.fn());
  }

  /* ───────────── UI-Helfer ───────────── */

  function showScreen(id) {
    ['screen-menu', 'screen-select', 'screen-game'].forEach((s) => $(s).classList.toggle('active', s === id));
    G.screen = id === 'screen-menu' ? 'menu' : id === 'screen-select' ? 'select' : 'game';
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  }

  function setOverlay(id) {
    ['screen-party', 'screen-score', 'screen-win'].forEach((s) => $(s).classList.toggle('active', s === id));
  }

  let toastTimer = null;
  function showToast(msg, kind = '', ms = 1700) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  }

  function showBanner(text, cls) {
    const el = $('phaseBanner');
    el.textContent = text;
    el.className = 'phase-banner ' + (cls || '');
    void el.offsetWidth;
    el.classList.add('show');
  }

  function showCount(text, go) {
    const el = $('countdown');
    el.textContent = text;
    el.className = 'countdown' + (go ? ' go' : '');
    void el.offsetWidth;
    el.classList.add('pop');
  }

  function setPhaseLabel(text, cls) {
    const el = $('hudPhase');
    el.textContent = text;
    el.className = 'hud-pill hud-phase' + (cls && cls !== 'build' ? ' ' + cls : '');
  }

  function label(p) {
    return `${CHARS[p.char].name} (${p.name})`;
  }

  /* ───────────── Daily-Anzeige ───────────── */

  function dailyResult(key) {
    try { return localStorage.getItem('chaoschicken.daily.' + key); } catch (e) { return null; }
  }

  function setDailyResult(key, value) {
    try {
      if (value === 'win' || !dailyResult(key)) localStorage.setItem('chaoschicken.daily.' + key, value);
    } catch (e) { /* egal */ }
  }

  function updateDailyLabel() {
    const d = new Date();
    const r = dailyResult(dateKey(d));
    let txt = `Level vom ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
    if (r === 'win') txt += ' · 🏆 geschafft!';
    else if (r === 'lose') txt += ' · nochmal versuchen?';
    $('dailyDate').textContent = txt;
  }

  /* ───────────── Tastatur ───────────── */

  const keys = new Set();
  const HANDLED = new Set([
    'Space', 'Enter', 'NumpadEnter', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyR', 'KeyE', 'ShiftRight', 'Period', 'KeyL', 'Escape',
  ]);
  const KEY_MAP = {
    ' ': 'Space', Spacebar: 'Space', Enter: 'Enter', Escape: 'Escape', Esc: 'Escape',
    ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', ArrowUp: 'ArrowUp', ArrowDown: 'ArrowDown',
    Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown',
    UIKeyInputLeftArrow: 'ArrowLeft', UIKeyInputRightArrow: 'ArrowRight',
    UIKeyInputUpArrow: 'ArrowUp', UIKeyInputDownArrow: 'ArrowDown', UIKeyInputEscape: 'Escape',
    Shift: 'ShiftRight', '.': 'Period',
  };

  function keyId(e) {
    if (e.code && e.code !== 'Unidentified') return e.code;
    if (KEY_MAP[e.key]) return KEY_MAP[e.key];
    if (e.key && e.key.length === 1 && /[a-z]/i.test(e.key)) return 'Key' + e.key.toUpperCase();
    return null;
  }

  const anyKey = (list) => list.some((k) => keys.has(k));
  const isConfirmAny = (k) => k === 'Space' || k === 'Enter' || k === 'NumpadEnter';

  function controlsFor(p) {
    if (G.mode !== 'duo') {
      return {
        left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
        up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'],
        jump: ['KeyW', 'ArrowUp', 'Space'],
        rotate: ['KeyR', 'KeyQ'],
        confirm: ['Space', 'Enter', 'NumpadEnter', 'KeyE'],
      };
    }
    if (p.hid === 0) {
      return {
        left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'],
        jump: ['KeyW', 'Space'],
        rotate: ['KeyR', 'KeyQ'],
        confirm: ['Space', 'KeyE'],
      };
    }
    return {
      left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'],
      jump: ['ArrowUp', 'Enter', 'NumpadEnter'],
      rotate: ['ShiftRight', 'Period', 'KeyL'],
      confirm: ['Enter', 'NumpadEnter'],
    };
  }

  function selControls(h) {
    if (sel.humans === 1) {
      return { left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], confirm: ['Space', 'Enter', 'NumpadEnter', 'KeyW', 'ArrowUp'] };
    }
    return h === 0
      ? { left: ['KeyA'], right: ['KeyD'], confirm: ['Space', 'KeyW', 'KeyE'] }
      : { left: ['ArrowLeft'], right: ['ArrowRight'], confirm: ['Enter', 'NumpadEnter', 'ArrowUp'] };
  }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = keyId(e);
    if (!k) return;
    if (HANDLED.has(k)) e.preventDefault();
    const fresh = !keys.has(k);
    keys.add(k);
    onKey(k, e.repeat || !fresh);
  });

  window.addEventListener('keyup', (e) => {
    const k = keyId(e);
    if (k) keys.delete(k);
  });

  window.addEventListener('blur', () => keys.clear());

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      keys.clear();
      if (canPause()) setPaused(true);
    }
  });

  function onKey(k, repeat) {
    if (G.screen === 'menu') { menuKey(k, repeat); return; }
    if (G.screen === 'select') { selectKey(k, repeat); return; }
    if (G.screen !== 'game') return;

    if (G.paused) {
      if (!repeat && (k === 'Escape' || isConfirmAny(k))) setPaused(false);
      return;
    }

    if (k === 'Escape' && !repeat) {
      if (canPause()) { setPaused(true); return; }
      if (G.phase === 'win' || G.phase === 'score') { quitToMenu(); return; }
    }

    switch (G.phase) {
      case 'party': partyKey(k, repeat); break;
      case 'build': buildKey(k, repeat); break;
      case 'score':
        if (!repeat && isConfirmAny(k) && G.time - G.scoreShownAt > 1.2) nextRound();
        break;
      case 'win':
        if (!repeat && isConfirmAny(k) && G.time - G.scoreShownAt > 1.2) { sfx('click'); startMatch(); }
        break;
      default: break;
    }
  }

  /* ───────────── Menü ───────────── */

  function setMenuFocus(i) {
    G.menuIndex = i;
    menuBtns.forEach((b, j) => b.classList.toggle('kb-focus', j === i));
    sfx('select');
  }

  function menuKey(k, repeat) {
    if (k === 'ArrowDown' || k === 'KeyS') setMenuFocus(G.menuIndex < 0 ? 0 : (G.menuIndex + 1) % menuBtns.length);
    else if (k === 'ArrowUp' || k === 'KeyW') setMenuFocus(G.menuIndex < 0 ? 0 : (G.menuIndex + menuBtns.length - 1) % menuBtns.length);
    else if (!repeat && isConfirmAny(k)) {
      if (G.menuIndex < 0) setMenuFocus(0);
      else menuBtns[G.menuIndex].click();
    }
  }

  /* ───────────── Charakterauswahl ───────────── */

  function openSelect(mode) {
    G.mode = mode;
    sel.humans = mode === 'duo' ? 2 : 1;
    sel.cursor = [0, 1];
    sel.ready = [false, false];
    sel.choice = [null, null];

    $('slotP2').classList.toggle('hidden', sel.humans < 2);
    $('slotBots').querySelector('.slot-name').textContent = `${4 - sel.humans} Bots`;
    $('slotP1').querySelector('.slot-keys').innerHTML = sel.humans === 1
      ? '<kbd>←</kbd><kbd>→</kbd> wählen · <kbd>Enter</kbd> bereit'
      : '<kbd>A</kbd><kbd>D</kbd> wählen · <kbd>Leertaste</kbd> bereit';

    $('selectHint').textContent =
      mode === 'duo' ? 'P1: A/D + Leertaste · P2: ←/→ + Enter – oder einfach antippen.'
      : mode === 'daily' ? 'Daily Challenge: Heutiges Level mit festen Fallen – für alle gleich. Wähle dein Tier!'
      : 'Wähle mit ←/→ und bestätige mit Enter oder Leertaste – oder tippe einfach auf ein Tier.';

    showScreen('screen-select');
    updateSelectUI();
  }

  const allReady = () => sel.ready.slice(0, sel.humans).every(Boolean);

  function updateSelectUI() {
    cards.forEach((c) => c.classList.remove('sel-p1', 'sel-p2', 'locked'));
    for (let h = 0; h < sel.humans; h++) {
      const card = cards[sel.cursor[h]];
      card.classList.add('sel-p' + (h + 1));
      if (sel.ready[h]) card.classList.add('locked');

      const slot = $(h === 0 ? 'slotP1' : 'slotP2');
      const ch = CHARS[CARD_CHARS[sel.cursor[h]]];
      slot.querySelector('.slot-avatar').textContent = ch.emoji;
      slot.querySelector('.slot-name').textContent = sel.ready[h] ? ch.name.toUpperCase() : `${ch.name}?`;
      slot.classList.toggle('ready', sel.ready[h]);
    }
    $('btnStartGame').disabled = !allReady();
  }

  function selMove(h, d) {
    if (sel.ready[h]) return;
    sel.cursor[h] = (sel.cursor[h] + d + cards.length) % cards.length;
    sfx('select');
    updateSelectUI();
  }

  function selConfirm(h) {
    if (allReady()) { startFromSelect(); return; }
    if (sel.ready[h]) {
      sel.ready[h] = false;
      sel.choice[h] = null;
      sfx('click');
      updateSelectUI();
      return;
    }
    const c = CARD_CHARS[sel.cursor[h]];
    const taken = sel.choice.some((x, i) => i !== h && sel.ready[i] && x === c);
    if (taken) { sfx('deny'); return; }
    sel.ready[h] = true;
    sel.choice[h] = c;
    sfx('pick');
    updateSelectUI();
  }

  function selectKey(k, repeat) {
    if (k === 'Escape' && !repeat) { sfx('click'); quitToMenu(); return; }
    for (let h = 0; h < sel.humans; h++) {
      const c = selControls(h);
      if (c.left.includes(k)) selMove(h, -1);
      else if (c.right.includes(k)) selMove(h, 1);
      else if (!repeat && c.confirm.includes(k)) { selConfirm(h); return; }
    }
  }

  function onCardClick(i) {
    let h = -1;
    for (let j = 0; j < sel.humans; j++) {
      if (!sel.ready[j]) { h = j; break; }
    }
    if (h < 0) return;
    sel.cursor[h] = i;
    selConfirm(h);
  }

  function startFromSelect() {
    if (!allReady()) return;
    sfx('go');
    startMatch();
  }

  /* ───────────── Level ───────────── */

  function generateLevel(rng) {
    const grid = new Uint8Array(COLS * ROWS);
    const fillCol = (x, top) => {
      for (let y = top; y < ROWS; y++) grid[y * COLS + x] = Blocks.TILE_TERRAIN;
    };

    const startTop = 13;
    for (let x = 0; x <= 4; x++) fillCol(x, startTop);

    let x = 5;
    let top = startTop;
    let lastSolid = 4;
    while (x < 26) {
      let gap = rng() < 0.6 ? 2 + Math.floor(rng() * 2) : 0;
      if (x === 5 && gap === 0) gap = 2;
      if (x + gap >= 26) break;
      x += gap;
      let rise = Math.floor(rng() * 5) - 2;          // -2..2 (positiv = höher)
      if (gap >= 3 && rise > 1) rise = 1;
      const nt = clamp(top - rise, 10, 15);
      const len = 2 + Math.floor(rng() * 4);
      for (let i = 0; i < len && x < 26; i++, x++) fillCol(x, nt);
      lastSolid = x - 1;
      top = nt;
    }
    // Lücke zum Ziel nie größer als 3
    while (27 - lastSolid - 1 > 3) {
      lastSolid++;
      fillCol(lastSolid, top);
    }

    const goalTop = clamp(top - (Math.floor(rng() * 3) - 1), 10, 14);
    for (let gx = 27; gx < COLS; gx++) fillCol(gx, goalTop);

    // Schwebende Plattformen
    const groundTop = (gx) => {
      for (let y = 0; y < ROWS; y++) if (grid[y * COLS + gx]) return y;
      return ROWS;
    };
    const floats = 1 + Math.floor(rng() * 2);
    for (let f = 0; f < floats; f++) {
      const len = 2 + Math.floor(rng() * 2);
      const gx0 = 8 + Math.floor(rng() * (22 - len - 8));
      let minTop = ROWS;
      for (let i = 0; i < len; i++) minTop = Math.min(minTop, groundTop(gx0 + i));
      const row = Math.min(minTop, 15) - 4 - Math.floor(rng() * 2);
      if (row < 5) continue;
      let clear = true;
      for (let i = -1; i <= len; i++) {
        for (let y = row - 2; y <= row + 2; y++) {
          const cx = gx0 + i;
          if (cx >= 0 && cx < COLS && y >= 0 && y < ROWS && grid[y * COLS + cx]) clear = false;
        }
      }
      if (!clear) continue;
      for (let i = 0; i < len; i++) grid[row * COLS + gx0 + i] = Blocks.TILE_TERRAIN;
    }

    const zones = [
      { gx: 0, gy: startTop - 4, w: 4, h: 4 },
      { gx: 27, gy: goalTop - 4, w: 5, h: 4 },
    ];
    const spawns = [0, 1, 2, 3].map((i) => ({ x: 12 + i * 32, y: startTop * T - Physics.C.BODY_H }));

    return {
      grid, startTop, goalTop, zones, spawns,
      startCell: { gx: 2, gy: startTop - 1 },
      goalRect: { x: 29 * T, y: (goalTop - 2) * T, w: 2 * T, h: 2 * T },
      goalCells: [
        { gx: 29, gy: goalTop - 1 }, { gx: 30, gy: goalTop - 1 },
        { gx: 29, gy: goalTop - 2 }, { gx: 30, gy: goalTop - 2 },
      ],
    };
  }

  function inZone(gx, gy) {
    return G.level.zones.some((z) => gx >= z.gx && gx < z.gx + z.w && gy >= z.gy && gy < z.gy + z.h);
  }

  function isCellFree(gx, gy) {
    if (gx < 0 || gy < 0 || gx >= COLS || gy >= ROWS) return false;
    const i = gy * COLS + gx;
    return G.level.grid[i] === 0 && G.occ[i] === 0 && !inZone(gx, gy);
  }

  function canPlaceFor(type, gx, gy, rot) {
    return Blocks.canPlace(type, gx, gy, rot, isCellFree, COLS, ROWS);
  }

  function buildWorldFrom(blocks) {
    const world = {
      cols: COLS, rows: ROWS,
      grid: new Uint8Array(G.level.grid),
      hazardCell: new Uint8Array(COLS * ROWS),
      hazards: [], springs: [], winds: [], coins: [],
      goal: G.level.goalRect,
      goalCells: G.level.goalCells,
    };
    for (const b of blocks) Blocks.applySolid(b, world);
    for (const b of blocks) Blocks.applyEffects(b, world);
    return world;
  }

  function rebuildWorld() {
    G.world = buildWorldFrom(G.blocks);
    G.occ = new Int32Array(COLS * ROWS);
    for (const b of G.blocks) {
      for (const c of Blocks.cells(b)) {
        if (c.gx >= 0 && c.gy >= 0 && c.gx < COLS && c.gy < ROWS) G.occ[c.gy * COLS + c.gx] = b.uid;
      }
    }
  }

  function reachable(blocks) {
    const nav = Physics.buildNav(buildWorldFrom(blocks));
    const s = G.level.startCell;
    return Number.isFinite(nav.field[s.gy * COLS + s.gx]);
  }

  function routeCells(nav) {
    const out = [];
    let { gx, gy } = G.level.startCell;
    let v = nav.field[gy * COLS + gx];
    if (!Number.isFinite(v)) return out;
    let guard = 400;
    while (v > 0 && guard-- > 0) {
      out.push({ gx, gy });
      let best = null;
      let bv = v;
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = gx + ox, ny = gy + oy;
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) continue;
        const f = nav.field[ny * COLS + nx];
        if (f < bv) { bv = f; best = [nx, ny]; }
      }
      if (!best) break;
      [gx, gy] = best;
      v = bv;
    }
    return out;
  }

  /* ───────────── Bot-Bauentscheidungen ───────────── */

  function chooseDirRot(type, anchor, grid, rng) {
    const solid = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && grid[y * COLS + x] !== 0;
    if (type === 'spikes') {
      if (solid(anchor.gx, anchor.gy + 1)) return 0;
      if (solid(anchor.gx, anchor.gy - 1)) return 2;
      if (solid(anchor.gx - 1, anchor.gy)) return 1;
      if (solid(anchor.gx + 1, anchor.gy)) return 3;
      return Math.floor(rng() * 4);
    }
    if (type === 'spring') return rng() < 0.75 ? 0 : (rng() < 0.5 ? 1 : 3);
    if (type === 'fan') return rng() < 0.6 ? 0 : (rng() < 0.5 ? 1 : 3);
    return 0;
  }

  function botChoosePlacement(type, ownerIdx, rng = G.rng) {
    const d = Blocks.defs[type];
    if (!d) return null;

    const baseWorld = buildWorldFrom(G.blocks);
    const nav = Physics.buildNav(baseWorld);
    const route = routeCells(nav);
    const onRoute = new Set(route.map((c) => c.gy * COLS + c.gx));
    const solidAt = (x, y) => x >= 0 && y >= 0 && x < COLS && y < ROWS && baseWorld.grid[y * COLS + x] !== 0;

    // Bombe: dort zünden, wo die meisten fremden Teile liegen
    if (d.kind === 'bomb') {
      let best = null, bestScore = -Infinity;
      for (const b of G.blocks) {
        const c = Blocks.cells(b)[0];
        const bomb = Blocks.create('bomb', c.gx, c.gy, 0, ownerIdx);
        const targets = Blocks.bombTargets(bomb, G.blocks);
        let score = rng() * 0.5;
        for (const tb of targets) {
          if (tb.owner === ownerIdx) score -= 2;
          else score += Blocks.defs[tb.type].kind === 'hazard' ? 2 : 1;
        }
        if (score > bestScore) { bestScore = score; best = { gx: c.gx, gy: c.gy, rot: 0 }; }
      }
      if (!best && route.length) {
        const c = route[Math.floor(rng() * route.length)];
        best = { gx: c.gx, gy: c.gy, rot: 0 };
      }
      return best;
    }

    const lo = Math.floor(route.length * 0.15);
    const hi = Math.max(lo + 1, Math.floor(route.length * 0.9));
    let best = null, bestScore = -Infinity;

    for (let i = 0; i < 70; i++) {
      let anchor;
      if (route.length && rng() < 0.8) anchor = route[Math.min(route.length - 1, lo + Math.floor(rng() * (hi - lo)))];
      else anchor = { gx: 5 + Math.floor(rng() * 21), gy: 3 + Math.floor(rng() * 12) };

      let rot = 0;
      if (d.rotatable === 'swap') rot = rng() < 0.6 ? 0 : 1;
      else if (d.rotatable === 'dir') rot = chooseDirRot(type, anchor, baseWorld.grid, rng);

      const fp = Blocks.footprint(type, rot);
      const gx = anchor.gx - Math.floor(rng() * fp.w) + (rng() < 0.3 ? (rng() < 0.5 ? -1 : 1) : 0);
      const gy = anchor.gy - Math.floor(rng() * fp.h);
      if (!canPlaceFor(type, gx, gy, rot)) continue;

      const cand = Blocks.create(type, gx, gy, rot, ownerIdx);
      const cc = Blocks.cells(cand);
      const covers = cc.some((c) => onRoute.has(c.gy * COLS + c.gx));
      let score = rng() * 2;

      if (d.kind === 'hazard') {
        if (covers) score += 6;
        if (cc.some((c) => solidAt(c.gx, c.gy + 1))) score += 2;
      } else if (d.kind === 'coin') {
        if (covers) score -= 1;
        const near = route.some((r) => Math.abs(r.gx - gx) + Math.abs(r.gy - gy) <= 2);
        if (near && !covers) score += 3;
      } else {
        const overPit = cc.some((c) => c.gy > 6 && !solidAt(c.gx, c.gy + 1) && !solidAt(c.gx, c.gy + 2) && !solidAt(c.gx, c.gy + 3));
        if (overPit) score += 3;
        if (covers) score += 1;
      }

      if (score <= bestScore) continue;
      if (!reachable([...G.blocks, cand])) continue; // Level soll schaffbar bleiben
      best = { gx, gy, rot };
      bestScore = score;
    }
    return best;
  }

  function botChoosePartyItem(p) {
    const free = [];
    G.box.forEach((it, i) => { if (it.pickedBy === null) free.push(i); });
    if (!free.length) return null;
    const othersBlocks = G.blocks.some((b) => b.owner !== p.idx);
    const weightOf = (type) => {
      const kind = Blocks.defs[type].kind;
      if (kind === 'hazard') return 3;
      if (kind === 'bomb') return othersBlocks ? 2 : 0.2;
      if (kind === 'solid') return 1.5;
      if (kind === 'spring') return 1.4;
      if (kind === 'fan') return 1.2;
      return 1;
    };
    const total = free.reduce((s, i) => s + weightOf(G.box[i].type), 0);
    let r = G.rng() * total;
    for (const i of free) {
      r -= weightOf(G.box[i].type);
      if (r <= 0) return i;
    }
    return free[0];
  }

  /* ───────────── Match ───────────── */

  function createPlayers() {
    const humans = sel.humans;
    const used = sel.choice.slice(0, humans);
    const rest = shuffle(Object.keys(CHARS).filter((c) => !used.includes(c)), G.rng);

    G.players = [];
    for (let i = 0; i < 4; i++) {
      const human = i < humans;
      const p = {
        idx: i,
        human,
        hid: human ? i : -1,
        char: human ? used[i] : rest[i - humans],
        name: human ? `P${i + 1}` : `CPU ${i - humans + 1}`,
        color: PCOLORS[i],
        body: Physics.createBody(0, 0),
        brain: human ? null : new Physics.BotBrain(G.rng, {
          mistake: 0.04 + G.rng() * 0.07,
          thinkEvery: 10 + Math.floor(G.rng() * 5),
        }),
        inp: { left: false, right: false, jump: false },
        score: 0,
        segs: [],
        round: null,
        pick: null,
        piece: null,
        placed: false,
        pcur: 0,
        cur: { gx: 0, gy: 0, rot: 0, px: 0, py: 0 },
        botTarget: null,
        botMoveT: 0,
        botPickAt: 0,
        botPlaceAt: 0,
        anim: { sx: 1, sy: 1, run: 0, deadT: 0 },
        hudEl: null,
        ptsEl: null,
      };
      G.players.push(p);
    }
  }

  function placeDailyTraps() {
    const rng = G.boxRng;
    const pool = ['spikes', 'saw', 'spikes', 'woodLong', 'spring', 'fan', 'honey', 'saw'];
    const n = 4 + Math.floor(rng() * 3);
    for (let i = 0; i < n; i++) {
      const type = pool[Math.floor(rng() * pool.length)];
      const t = botChoosePlacement(type, null, rng);
      if (t) {
        G.blocks.push(Blocks.create(type, t.gx, t.gy, t.rot, null));
        rebuildWorld();
      }
    }
  }

  function startMatch() {
    G.uiToken++;
    G.timers = [];
    G.paused = false;
    $('screen-pause').classList.remove('active');

    if (G.mode === 'daily') {
      G.seedKey = dateKey();
      const seed = hashStr('chaos-chicken|' + G.seedKey);
      G.boxRng = mulberry32(seed);
      G.rng = mulberry32(seed ^ 0x9E3779B9);
    } else {
      G.seedKey = null;
      G.boxRng = Math.random;
      G.rng = Math.random;
    }

    G.level = generateLevel(G.boxRng);
    renderTerrain();
    G.blocks = [];
    rebuildWorld();
    createPlayers();
    if (G.mode === 'daily') placeDailyTraps();

    G.round = 0;
    G.particles = [];
    setOverlay(null);
    showScreen('screen-game');
    document.body.classList.add('in-game');
    buildHud();
    startRound();

    if (G.mode === 'daily') showToast(`📅 Daily Challenge · ${G.seedKey.split('-').reverse().join('.')}`, 'good', 2400);
  }

  function quitToMenu() {
    G.uiToken++;
    G.timers = [];
    G.phase = 'idle';
    G.paused = false;
    $('screen-pause').classList.remove('active');
    setOverlay(null);
    showScreen('screen-menu');
    document.body.classList.remove('in-game');
    G.menuIndex = -1;
    menuBtns.forEach((b) => b.classList.remove('kb-focus'));
    updateDailyLabel();
  }

  function canPause() {
    return G.screen === 'game' && ['party', 'build', 'countdown', 'run', 'runEnd'].includes(G.phase);
  }

  function setPaused(v) {
    if (v && !canPause()) return;
    G.paused = !!v;
    $('screen-pause').classList.toggle('active', G.paused);
    keys.clear();
    sfx('click');
  }

  /* ───────────── HUD ───────────── */

  function buildHud() {
    const wrap = $('hudPlayers');
    wrap.innerHTML = '';
    const tpl = $('tplHudChip');
    G.players.forEach((p) => {
      const el = tpl.content.firstElementChild.cloneNode(true);
      el.style.setProperty('--pc', CHARS[p.char].color);
      el.style.borderColor = p.color;
      el.querySelector('.hc-avatar').textContent = CHARS[p.char].emoji;
      el.querySelector('.hc-name').textContent = p.name;
      el.querySelector('.hc-pts').textContent = fmtPts(p.score);
      p.hudEl = el;
      wrap.appendChild(el);
    });
  }

  function updateHud() {
    const timed = G.phase === 'party' || G.phase === 'build' || G.phase === 'run';
    const timer = $('timer');
    timer.classList.toggle('hidden-soft', !timed);
    if (timed) {
      const pct = G.dur ? (G.left / G.dur) * 100 : 0;
      $('timerFill').style.width = pct + '%';
      const sec = String(Math.ceil(G.left));
      const tt = $('timerText');
      if (tt.textContent !== sec) tt.textContent = sec;
      timer.classList.toggle('warn', G.left > 0 && G.left <= 3);
    } else {
      timer.classList.remove('warn');
    }

    const running = G.phase === 'run' || G.phase === 'runEnd';
    for (const p of G.players) {
      if (!p.hudEl) continue;
      p.hudEl.classList.toggle('dead', running && !p.body.alive);
      p.hudEl.classList.toggle('finished', running && p.body.finished);
      const pts = p.hudEl.querySelector('.hc-pts');
      const val = fmtPts(p.score);
      if (pts.textContent !== val) pts.textContent = val;
    }
  }

  function tickWarn() {
    const sec = Math.ceil(G.left);
    if (sec !== G.lastSec) {
      G.lastSec = sec;
      if (sec <= 3 && sec > 0) sfx('tick');
    }
  }

  /* ───────────── Runde ───────────── */

  function startRound() {
    G.round++;
    G.particles.length = 0;
    G.players.forEach((p, i) => {
      const s = G.level.spawns[i];
      Physics.resetBody(p.body, s.x, s.y);
      p.round = { finished: false, time: 0, dead: false, kills: 0, coins: 0 };
      p.pick = null;
      p.piece = null;
      p.placed = false;
      p.anim = { sx: 1, sy: 1, run: 0, deadT: 0 };
    });
    G.blocks.forEach((b) => { if (b.state.taken) b.state.taken.clear(); });
    rebuildWorld();
    $('hudRound').textContent = `RUNDE ${G.round}`;
    enterParty();
  }

  /* ── Phase 1: Party-Box ── */

  function enterParty() {
    G.phase = 'party';
    G.left = G.dur = TIMES.party;
    G.lastSec = null;
    setPhaseLabel('PARTY BOX', 'pick');

    G.box = Blocks.randomBox(G.boxRng, 5).map((type) => ({ type, pickedBy: null }));
    G.players.forEach((p) => {
      p.pcur = p.human ? (p.hid === 0 ? 0 : 4) : Math.floor(G.rng() * 5);
      p.botTarget = null;
      p.botMoveT = 0.4;
      p.botPickAt = 1.2 + G.rng() * 3;
    });

    $('partyHint').innerHTML = G.mode === 'duo'
      ? 'Schnapp dir ein Bauteil! P1: <kbd>A</kbd><kbd>D</kbd> + <kbd>Leertaste</kbd> · P2: <kbd>←</kbd><kbd>→</kbd> + <kbd>Enter</kbd>'
      : 'Schnapp dir ein Bauteil! <kbd>←</kbd><kbd>→</kbd> + <kbd>Enter</kbd> – oder antippen';

    renderParty();
    setOverlay('screen-party');
    sfx('place');
  }

  function renderParty() {
    const wrap = $('partyItems');
    wrap.innerHTML = '';
    G.partyEls = [];
    const tpl = $('tplPartyItem');
    G.box.forEach((it, i) => {
      const el = tpl.content.firstElementChild.cloneNode(true);
      el.style.setProperty('--i', i);
      const cv = document.createElement('canvas');
      cv.width = 152;
      cv.height = 152;
      Blocks.drawIcon(cv, it.type);
      el.querySelector('.pi-icon').appendChild(cv);
      el.querySelector('.pi-name').textContent = Blocks.defs[it.type].name;
      el.addEventListener('click', () => {
        if (G.phase !== 'party' || G.paused) return;
        const p = G.players.find((q) => q.human && q.pick === null);
        if (!p) return;
        p.pcur = i;
        pickItem(p, i);
      });
      wrap.appendChild(el);
      G.partyEls.push(el);
    });
    renderPartyCursors();
  }

  function renderPartyCursors() {
    G.partyEls.forEach((el, i) => {
      const c = el.querySelector('.pi-cursors');
      c.innerHTML = '';
      let humanHere = false;
      G.players.forEach((p) => {
        if (p.pick !== null || p.pcur !== i) return;
        const s = document.createElement('span');
        s.className = 'pi-cursor cur-p' + (p.idx + 1);
        s.textContent = p.human ? p.name : 'CPU';
        c.appendChild(s);
        if (p.human) humanHere = true;
      });
      el.classList.toggle('hovered', humanHere);
    });
  }

  function pickItem(p, i) {
    const it = G.box[i];
    if (!it || it.pickedBy !== null || p.pick !== null) {
      if (p.human) sfx('deny');
      return false;
    }
    it.pickedBy = p.idx;
    p.pick = i;
    p.piece = it.type;

    const el = G.partyEls[i];
    if (el) {
      el.classList.add('picked', 'just-picked');
      const ow = el.querySelector('.pi-owner');
      ow.textContent = CHARS[p.char].emoji;
      ow.style.setProperty('--oc', p.color);
    }
    sfx('pick');
    renderPartyCursors();

    if (G.players.every((q) => q.pick !== null)) later(1.0, endParty);
    return true;
  }

  function partyMove(p, d) {
    if (p.pick !== null) return;
    p.pcur = (p.pcur + d + G.box.length) % G.box.length;
    sfx('select');
    renderPartyCursors();
  }

  function partyKey(k, repeat) {
    for (const p of G.players) {
      if (!p.human || p.pick !== null) continue;
      const c = controlsFor(p);
      if (c.left.includes(k) || c.up.includes(k)) { partyMove(p, -1); return; }
      if (c.right.includes(k) || c.down.includes(k)) { partyMove(p, 1); return; }
      if (!repeat && c.confirm.includes(k)) { pickItem(p, p.pcur); return; }
    }
  }

  function updateParty(dt) {
    const elapsed = G.dur - G.left;
    let changed = false;
    for (const p of G.players) {
      if (p.human || p.pick !== null) continue;
      if (p.botTarget === null || G.box[p.botTarget].pickedBy !== null) p.botTarget = botChoosePartyItem(p);
      if (p.botTarget === null) continue;
      p.botMoveT -= dt;
      if (p.botMoveT <= 0) {
        p.botMoveT = 0.18 + G.rng() * 0.1;
        if (p.pcur !== p.botTarget) {
          p.pcur += p.pcur < p.botTarget ? 1 : -1;
          changed = true;
        } else if (elapsed >= p.botPickAt) {
          pickItem(p, p.pcur);
        }
      }
    }
    if (changed) renderPartyCursors();

    if (G.left <= 0) {
      for (const p of G.players) {
        if (p.pick !== null) continue;
        const free = [];
        G.box.forEach((it, i) => { if (it.pickedBy === null) free.push(i); });
        if (!free.length) break;
        const i = free[Math.floor(G.rng() * free.length)];
        p.pcur = i;
        pickItem(p, i);
        if (p.human) showToast(`${p.name}: Zeit um – Zufallsteil! 🎲`, '', 1400);
      }
    }
  }

  function endParty() {
    if (G.phase !== 'party') return;
    setOverlay(null);
    enterBuild();
  }

  /* ── Phase 2: Bauen ── */

  function enterBuild() {
    G.phase = 'build';
    G.left = G.dur = TIMES.build;
    G.lastSec = null;
    G.buildEnding = false;
    setPhaseLabel('BAUEN', 'build');
    showBanner('BAU-PHASE!', 'build');
    sfx('countdown');

    G.players.forEach((p, i) => {
      p.placed = !p.piece;
      const fp = p.piece ? Blocks.footprint(p.piece, 0) : { w: 1, h: 1 };
      p.cur.gx = clamp(8 + i * 4, 0, COLS - fp.w);
      p.cur.gy = 5;
      p.cur.rot = 0;
      p.cur.px = p.cur.gx * T;
      p.cur.py = p.cur.gy * T;
      p.botTarget = null;
      p.botMoveT = 0;
      p.botPlaceAt = 2.2 + G.rng() * 5;
      if (!p.human && p.piece) {
        later(0.15 + i * 0.12, () => {
          if (G.phase !== 'build' || p.placed) return;
          p.botTarget = botChoosePlacement(p.piece, p.idx);
          if (p.botTarget) p.cur.rot = p.botTarget.rot;
        });
      }
    });
  }

  function clampCursor(p) {
    const fp = Blocks.footprint(p.piece, p.cur.rot);
    p.cur.gx = clamp(p.cur.gx, 0, COLS - fp.w);
    p.cur.gy = clamp(p.cur.gy, 0, ROWS - fp.h);
  }

  function moveCursor(p, dx, dy) {
    p.cur.gx += dx;
    p.cur.gy += dy;
    clampCursor(p);
  }

  function rotateCursor(p) {
    const d = Blocks.defs[p.piece];
    if (!d || !d.rotatable) { sfx('deny'); return; }
    p.cur.rot = (p.cur.rot + 1) % 4;
    clampCursor(p);
    sfx('select');
  }

  function placePiece(p) {
    if (!p.piece || p.placed) return false;
    const { gx, gy, rot } = p.cur;
    if (!canPlaceFor(p.piece, gx, gy, rot)) {
      if (p.human) {
        sfx('deny');
        showToast('Da passt das nicht hin! 🚫', 'bad', 1000);
      }
      return false;
    }

    if (p.piece === 'bomb') {
      explodeBomb(p, gx, gy);
    } else {
      const b = Blocks.create(p.piece, gx, gy, rot, p.idx);
      G.blocks.push(b);
      rebuildWorld();
      sfx('place');
      G.shake = Math.max(G.shake, 3);
      const cx = (gx + b.w / 2) * T, cy = (gy + b.h) * T;
      for (let i = 0; i < 10; i++) {
        addParticle({ x: cx + (Math.random() - 0.5) * b.w * T, y: cy, vx: (Math.random() - 0.5) * 160, vy: -Math.random() * 120, life: 0.5, size: 5, color: '#FFFFFF', grav: 200 });
      }
    }
    p.placed = true;
    return true;
  }

  function explodeBomb(p, gx, gy) {
    const bomb = Blocks.create('bomb', gx, gy, 0, p.idx);
    const targets = Blocks.bombTargets(bomb, G.blocks);
    G.blocks = G.blocks.filter((b) => !targets.includes(b));
    rebuildWorld();
    sfx('explosion');
    G.shake = 16;

    const cx = (gx + 0.5) * T, cy = (gy + 0.5) * T;
    addParticle({ kind: 'ring', x: cx, y: cy, life: 0.5, size: Blocks.BOMB_RADIUS * T, color: '#FF8A1F', grav: 0 });
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, s = 150 + Math.random() * 420;
      addParticle({ x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.7, size: 4 + Math.random() * 6, color: ['#FF8A1F', '#FFD23F', '#FF3B5C', '#5B5F7A'][i % 4], grav: 600 });
    }
    for (const b of targets) {
      for (const c of Blocks.cells(b)) {
        for (let k = 0; k < 3; k++) {
          addParticle({ kind: 'chunk', x: (c.gx + 0.5) * T, y: (c.gy + 0.5) * T, vx: (Math.random() - 0.5) * 500, vy: -200 - Math.random() * 400, life: 1.1, size: 8, color: '#DDA15E', grav: 1400, vr: (Math.random() - 0.5) * 12 });
        }
      }
    }
    if (targets.length) showToast(`💥 ${p.name} sprengt ${targets.length} Teil${targets.length > 1 ? 'e' : ''} weg!`, '', 1500);
  }

  function buildKey(k, repeat) {
    for (const p of G.players) {
      if (!p.human || !p.piece || p.placed) continue;
      const c = controlsFor(p);
      if (c.left.includes(k)) moveCursor(p, -1, 0);
      else if (c.right.includes(k)) moveCursor(p, 1, 0);
      else if (c.up.includes(k)) moveCursor(p, 0, -1);
      else if (c.down.includes(k)) moveCursor(p, 0, 1);
      else if (!repeat && c.rotate.includes(k)) rotateCursor(p);
      else if (!repeat && c.confirm.includes(k)) placePiece(p);
      else continue;
      return;
    }
  }

  function updateBuild(dt) {
    const elapsed = G.dur - G.left;

    for (const p of G.players) {
      if (p.piece && !p.placed && !p.human) {
        if (p.botTarget) {
          p.botMoveT -= dt;
          const tx = p.botTarget.gx, ty = p.botTarget.gy;
          if (p.botMoveT <= 0 && (p.cur.gx !== tx || p.cur.gy !== ty)) {
            p.botMoveT = 0.07;
            const dx = Math.sign(tx - p.cur.gx), dy = Math.sign(ty - p.cur.gy);
            if (dx && (Math.abs(tx - p.cur.gx) >= Math.abs(ty - p.cur.gy) || !dy)) p.cur.gx += dx;
            else p.cur.gy += dy;
          } else if (p.cur.gx === tx && p.cur.gy === ty && elapsed >= p.botPlaceAt) {
            p.cur.rot = p.botTarget.rot;
            if (!placePiece(p)) {
              p.botTarget = botChoosePlacement(p.piece, p.idx);
              if (!p.botTarget) p.placed = true;
              else p.cur.rot = p.botTarget.rot;
            }
          }
        } else if (elapsed >= p.botPlaceAt + 0.5) {
          p.placed = true; // keine sinnvolle Stelle gefunden
        }
      }
      const k = Math.min(1, dt * 18);
      p.cur.px += (p.cur.gx * T - p.cur.px) * k;
      p.cur.py += (p.cur.gy * T - p.cur.py) * k;
    }

    if (G.left <= 0) {
      G.players.forEach((p) => {
        if (p.piece && !p.placed) {
          p.placed = true;
          if (p.human) showToast(`${p.name}: Zu langsam! 🐢`, 'bad', 1400);
        }
      });
      endBuild();
    } else if (!G.buildEnding && G.players.every((p) => p.placed)) {
      G.buildEnding = true;
      later(0.7, endBuild);
    }
  }

  function endBuild() {
    if (G.phase !== 'build') return;
    enterCountdown();
  }

  /* ── Phase 3: Rennen ── */

  function enterCountdown() {
    G.phase = 'countdown';
    rebuildWorld();
    G.nav = Physics.buildNav(G.world);
    G.players.forEach((p) => { if (p.brain) p.brain.reset(); });
    setPhaseLabel('RENNEN', 'run');
    showBanner('RENNEN!', 'run');

    ['3', '2', '1', 'LOS!'].forEach((s, i) => {
      later(1.1 + i * 0.75, () => {
        if (G.phase !== 'countdown') return;
        showCount(s, i === 3);
        sfx(i === 3 ? 'go' : 'countdown');
        if (i === 3) startRun();
      });
    });
  }

  function startRun() {
    G.phase = 'run';
    G.left = G.dur = TIMES.run;
    G.lastSec = null;
    G.acc = 0;
    G.runTime = 0;
    G.finishOrder = [];
  }

  function readHuman(p) {
    const c = controlsFor(p);
    p.inp.left = anyKey(c.left);
    p.inp.right = anyKey(c.right);
    p.inp.jump = anyKey(c.jump);
    return p.inp;
  }

  function updateRun(dt) {
    G.acc += dt;
    let n = 0;
    while (G.acc >= STEP && n < 12 && G.phase === 'run') {
      stepRun(STEP);
      G.acc -= STEP;
      n++;
    }
    if (G.phase === 'run' && G.left <= 0) timeUp();
  }

  function stepRun(dt) {
    G.runTime += dt;
    for (const p of G.players) {
      const b = p.body;
      if (!b.alive || b.finished) continue;
      const inp = p.human ? readHuman(p) : p.brain.think(b, G.world, G.nav, dt);
      G.ev.length = 0;
      Physics.step(b, inp, G.world, dt, G.ev);
      for (let i = 0; i < G.ev.length; i++) handleEvent(p, G.ev[i]);
      if (b.onGround && Math.abs(b.vx) > 20) p.anim.run += Math.abs(b.vx) * dt * 0.045;
    }
    if (G.players.every((p) => !p.body.alive || p.body.finished)) finishRun();
  }

  function dust(x, y, n = 6) {
    for (let i = 0; i < n; i++) {
      addParticle({ x: x + (Math.random() - 0.5) * 16, y, vx: (Math.random() - 0.5) * 140, vy: -Math.random() * 90, life: 0.4, size: 4 + Math.random() * 3, color: 'rgba(255,255,255,.9)', grav: 150 });
    }
  }

  function handleEvent(p, e) {
    const b = p.body;
    const fx = b.x + b.w / 2, fy = b.y + b.h;
    switch (e.type) {
      case 'jump':
        sfx('jump');
        p.anim.sx = 0.75; p.anim.sy = 1.3;
        dust(fx, fy, 5);
        break;
      case 'wallJump':
        sfx('wallJump');
        p.anim.sx = 0.8; p.anim.sy = 1.25;
        dust(e.dir > 0 ? b.x + b.w : b.x, b.y + b.h / 2, 6);
        break;
      case 'land':
        if (e.speed > 350) {
          p.anim.sx = 1.3; p.anim.sy = 0.72;
          dust(fx, fy, 6);
        }
        break;
      case 'spring':
        sfx('pick');
        if (e.block) e.block.state.bounce = 1;
        p.anim.sx = 0.7; p.anim.sy = 1.35;
        break;
      case 'coin': {
        const st = e.block.state;
        if (!st.taken.has(p.idx)) {
          st.taken.add(p.idx);
          p.round.coins++;
          sfx('point');
          const cx = (e.block.gx + 0.5) * T, cy = (e.block.gy + 0.5) * T;
          addParticle({ kind: 'text', x: cx, y: cy - 10, vy: -60, life: 1, text: '+🪙', grav: 0 });
          for (let i = 0; i < 8; i++) {
            const a = i / 8 * Math.PI * 2;
            addParticle({ kind: 'star', x: cx, y: cy, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, life: 0.5, size: 5, color: '#FFD23F', grav: 0 });
          }
        }
        break;
      }
      case 'death':
        killPlayer(p, e);
        break;
      case 'goal':
        p.round.finished = true;
        p.round.time = G.runTime;
        G.finishOrder.push(p.idx);
        sfx('goal');
        for (let i = 0; i < 18; i++) {
          addParticle({ kind: 'star', x: fx, y: b.y, vx: (Math.random() - 0.5) * 360, vy: -150 - Math.random() * 300, life: 1, size: 5 + Math.random() * 3, color: ['#FFD23F', '#FF5FA2', '#16C79A', '#3DA5FF'][i % 4], grav: 600 });
        }
        if (G.finishOrder.length === 1) showToast(`🥇 ${label(p)} ist Erster!`, 'good', 1500);
        break;
      default:
        break;
    }
  }

  function killPlayer(p, e) {
    const b = p.body;
    p.round.dead = true;
    p.anim.deadT = 0;
    sfx('hit');
    G.shake = Math.max(G.shake, 7);

    const col = CHARS[p.char].color;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    if (b.y < H) {
      for (let i = 0; i < 14; i++) {
        addParticle({ kind: 'feather', x: cx, y: cy, vx: (Math.random() - 0.5) * 300, vy: -100 - Math.random() * 250, life: 1.4, size: 6, color: i % 3 ? col : '#FFFFFF', grav: 280, vr: (Math.random() - 0.5) * 8 });
      }
    }

    if (e && e.block && e.block.owner !== null && e.block.owner !== undefined && e.block.owner !== p.idx) {
      const killer = G.players[e.block.owner];
      if (killer) {
        killer.round.kills++;
        showToast(`😈 ${killer.name} erwischt ${p.name}!`, 'bad', 1400);
        addParticle({ kind: 'text', x: cx, y: cy - 30, vy: -50, life: 1.2, text: `+${killer.name}`, grav: 0, color: killer.color });
      }
    }
  }

  function timeUp() {
    let any = false;
    for (const p of G.players) {
      if (p.body.alive && !p.body.finished) {
        p.body.alive = false;
        p.round.dead = true;
        p.anim.deadT = 0;
        any = true;
      }
    }
    if (any) {
      showToast('⏰ Zeit um!', 'bad', 1400);
      sfx('hit');
    }
    finishRun();
  }

  function finishRun() {
    if (G.phase !== 'run') return;
    G.phase = 'runEnd';
    later(1.4, showScore);
  }

  /* ── Phase 4: Wertung ── */

  function computeRound() {
    const ps = G.players;
    const fin = ps.filter((p) => p.round.finished);

    if (!fin.length) return { text: 'Zu schwer! Niemand hat es ins Ziel geschafft – keine Punkte. 💀', scored: false };
    if (fin.length === ps.length) return { text: 'Zu leicht! Alle sind durchgekommen – keine Punkte. 😴', scored: false };

    const award = (p, type, count = 1) => {
      if (count <= 0) return;
      const pts = PTS[type] * count;
      p.score += pts;
      p.segs.push({ type, pts, round: G.round });
    };

    const first = fin.slice().sort((a, b) => a.round.time - b.round.time)[0];
    let kills = 0;
    ps.forEach((p) => {
      if (p.round.finished) award(p, 'goal');
      if (p === first) award(p, fin.length === 1 ? 'solo' : 'first');
      award(p, 'trap', p.round.kills);
      kills += p.round.kills;
      if (p.round.finished) award(p, 'coin', p.round.coins);
    });

    let text = `${fin.length} von ${ps.length} im Ziel! `;
    text += fin.length === 1 ? `${label(first)} holt den Solo-Bonus! ⭐` : `${label(first)} war Erster! 🥇`;
    if (kills) text += ` · ${kills}× Fallen-Treffer 😈`;
    return { text, scored: true };
  }

  function matchWinner() {
    let best = null;
    for (const p of G.players) {
      if (p.score >= WIN_POINTS && (!best || p.score > best.score)) best = p;
    }
    return best;
  }

  function showScore() {
    if (G.phase !== 'runEnd') return;
    G.phase = 'score';
    G.scoreShownAt = G.time;
    const before = G.players.map((p) => p.score);
    const res = computeRound();
    $('scoreTitle').textContent = `RUNDE ${G.round}`;
    $('scoreSub').textContent = res.text;
    renderScoreRows(before, res.scored);
    $('btnNextRound').textContent = matchWinner() ? '🏆 SIEGEREHRUNG' : 'WEITER ▶';
    setOverlay('screen-score');
  }

  function renderScoreRows(before, scored) {
    const token = ++G.uiToken;
    const wrap = $('scoreBars');
    wrap.innerHTML = '';
    const tpl = $('tplScoreRow');
    const anims = [];
    const maxScore = Math.max(...G.players.map((p) => p.score));

    G.players.forEach((p, i) => {
      const row = tpl.content.firstElementChild.cloneNode(true);
      row.style.setProperty('--pc', CHARS[p.char].color);
      row.style.setProperty('--i', i);
      row.querySelector('.score-avatar').textContent = CHARS[p.char].emoji;
      const nm = row.querySelector('.score-name');
      nm.textContent = p.name;
      nm.title = label(p);

      const track = row.querySelector('.score-track');
      for (const s of p.segs) {
        const el = document.createElement('div');
        el.className = 'seg ' + SEG_CLASS[s.type];
        el.title = `${SEG_LABEL[s.type]}: +${fmtPts(s.pts)}`;
        const w = Math.min(100, (s.pts / WIN_POINTS) * 100) + '%';
        if (s.round === G.round) {
          el.style.width = '0%';
          anims.push({ el, w });
        } else {
          el.style.transition = 'none';
          el.style.width = w;
        }
        track.appendChild(el);
      }

      const pts = row.querySelector('.score-pts');
      pts.textContent = fmtPts(before[i]);
      p.ptsEl = pts;
      if (maxScore > 0 && p.score === maxScore) row.classList.add('leader');
      if (p.score >= WIN_POINTS) row.classList.add('winner');
      wrap.appendChild(row);
    });

    let delay = 700;
    anims.forEach((a) => {
      setTimeout(() => {
        if (token !== G.uiToken) return;
        a.el.style.width = a.w;
        a.el.classList.add('new');
        sfx('point');
      }, delay);
      delay += 280;
    });
    setTimeout(() => {
      if (token !== G.uiToken) return;
      G.players.forEach((p) => {
        p.ptsEl.textContent = fmtPts(p.score);
        p.ptsEl.classList.add('bump');
      });
      if (scored) sfx('roundWin');
      updateHud();
    }, delay + 250);
  }

  function nextRound() {
    if (G.phase !== 'score') return;
    sfx('click');
    const w = matchWinner();
    if (w) showWin(w);
    else {
      setOverlay(null);
      startRound();
    }
  }

  function showWin(p) {
    G.phase = 'win';
    G.scoreShownAt = G.time;
    G.uiToken++;
    const av = $('winnerAvatar');
    av.textContent = CHARS[p.char].emoji;
    av.style.setProperty('--pc', CHARS[p.char].color);
    $('winnerName').textContent = `${CHARS[p.char].name.toUpperCase()} (${p.name}) GEWINNT!`;
    $('winnerSub').textContent = p.human
      ? `Absolutes Chaos. Absolut verdient. ${fmtPts(p.score)} Punkte nach ${G.round} Runden!`
      : 'Die Bots übernehmen die Farm… Revanche?';
    if (G.mode === 'daily' && G.seedKey) setDailyResult(G.seedKey, p.human ? 'win' : 'lose');
    setOverlay('screen-win');
    sfx('roundWin');
  }

  /* ───────────── Partikel ───────────── */

  function addParticle(o) {
    if (G.particles.length > 450) G.particles.shift();
    G.particles.push(Object.assign({
      kind: 'dot', x: 0, y: 0, vx: 0, vy: 0, life: 1, age: 0, size: 4,
      color: '#FFFFFF', grav: 900, rot: Math.random() * 6, vr: 0, text: '',
    }, o));
  }

  function updateParticles(dt) {
    const ps = G.particles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.age += dt;
      if (p.age >= p.life) { ps.splice(i, 1); continue; }
      p.vy += p.grav * dt;
      if (p.kind === 'feather') {
        p.vx *= 1 - dt * 2;
        p.vy = Math.min(p.vy, 90);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
  }

  function drawStar(x, y, r, color) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4;
      const rr = i % 2 ? r * 0.4 : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawParticles() {
    for (const p of G.particles) {
      const k = 1 - p.age / p.life;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, k * 1.4));
      switch (p.kind) {
        case 'ring':
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (1 - k * 0.7), 0, Math.PI * 2);
          ctx.lineWidth = 10 * k;
          ctx.strokeStyle = p.color;
          ctx.stroke();
          break;
        case 'feather':
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          Blocks.ell(ctx, 0, 0, p.size, p.size * 0.4);
          ctx.fillStyle = p.color;
          ctx.fill();
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = INK;
          ctx.stroke();
          break;
        case 'chunk':
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = INK;
          ctx.strokeRect(-p.size / 2, -p.size / 2, p.size, p.size);
          break;
        case 'star':
          drawStar(p.x, p.y, p.size, p.color);
          break;
        case 'text':
          ctx.font = 'bold 20px "Lilita One", Fredoka, sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 4;
          ctx.strokeStyle = INK;
          ctx.strokeText(p.text, p.x, p.y);
          ctx.fillStyle = p.color && p.color !== '#FFFFFF' ? p.color : '#FFD23F';
          ctx.fillText(p.text, p.x, p.y);
          break;
        default:
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * (0.4 + k * 0.6), 0, Math.PI * 2);
          ctx.fillStyle = p.color;
          ctx.fill();
          break;
      }
      ctx.restore();
    }
  }

  /* ───────────── Hintergrund & Gelände ───────────── */

  function renderBackground() {
    const c = bgLayer.getContext('2d');
    c.setTransform(RS, 0, 0, RS, 0, 0);
    const g = c.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#5FC8FF');
    g.addColorStop(0.6, '#A8E2FF');
    g.addColorStop(1, '#E6F7FF');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // Sonne
    c.save();
    c.translate(1110, 110);
    c.fillStyle = 'rgba(255,226,120,.35)';
    for (let i = 0; i < 12; i++) {
      c.rotate(Math.PI / 6);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(-14, -125);
      c.lineTo(14, -125);
      c.closePath();
      c.fill();
    }
    Blocks.ell(c, 0, 0, 52, 52);
    c.fillStyle = '#FFE066';
    c.fill();
    c.lineWidth = 4;
    c.strokeStyle = INK;
    c.stroke();
    c.restore();

    // Wolken
    const cloud = (x, y, s) => {
      c.save();
      c.translate(x, y);
      c.scale(s, s);
      c.fillStyle = 'rgba(255,255,255,.92)';
      [[0, 0, 26], [30, -12, 32], [62, 0, 24], [30, 8, 24]].forEach(([cx, cy, r]) => {
        c.beginPath();
        c.arc(cx, cy, r, 0, Math.PI * 2);
        c.fill();
      });
      c.restore();
    };
    cloud(170, 120, 1);
    cloud(520, 80, 0.8);
    cloud(820, 170, 1.15);
    cloud(380, 230, 0.6);

    // Hügel
    const hill = (baseY, color, freq, amp, ph) => {
      c.beginPath();
      c.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) {
        c.lineTo(x, baseY + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 2.3 + ph) * amp * 0.4);
      }
      c.lineTo(W, H);
      c.closePath();
      c.fillStyle = color;
      c.fill();
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(43,26,74,.3)';
      c.stroke();
    };
    hill(470, '#B5ECC0', 0.004, 45, 0.5);
    hill(560, '#8EDD9E', 0.006, 32, 2.1);
  }

  function renderTerrain() {
    const c = terrainLayer.getContext('2d');
    c.setTransform(RS, 0, 0, RS, 0, 0);
    c.clearRect(0, 0, W, H);
    const g = G.level.grid;
    const solid = (x, y) => x >= 0 && x < COLS && y >= 0 && y < ROWS && g[y * COLS + x] === Blocks.TILE_TERRAIN;

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (!solid(x, y)) continue;
        const x0 = x * T, y0 = y * T;
        c.fillStyle = (x + y) % 2 ? '#A86B3C' : '#A26638';
        c.fillRect(x0, y0, T, T);
        const h = (Math.imul(x + 7, 73856093) ^ Math.imul(y + 3, 19349663)) >>> 0;
        if (h % 3 === 0) {
          Blocks.ell(c, x0 + 8 + (h % 20), y0 + 12 + ((h >> 5) % 18), 4.5, 3);
          c.fillStyle = '#8A522B';
          c.fill();
        }
        if (h % 7 === 1) {
          Blocks.ell(c, x0 + 26, y0 + 28, 3, 2.2);
          c.fillStyle = '#C08250';
          c.fill();
        }
        if (!solid(x, y - 1)) {
          c.fillStyle = '#4CD964';
          c.fillRect(x0, y0, T, 11);
          for (let k = 0; k < 4; k++) {
            Blocks.ell(c, x0 + 5 + k * 10, y0 + 11, 5, 4.5);
            c.fill();
          }
          c.fillStyle = '#7DF08F';
          c.fillRect(x0, y0, T, 3);
        }
      }
    }

    c.strokeStyle = INK;
    c.lineWidth = 4;
    c.lineCap = 'round';
    c.beginPath();
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        if (!solid(x, y)) continue;
        const x0 = x * T, y0 = y * T;
        if (!solid(x, y - 1)) { c.moveTo(x0, y0); c.lineTo(x0 + T, y0); }
        if (x > 0 && !solid(x - 1, y)) { c.moveTo(x0, y0); c.lineTo(x0, y0 + T); }
        if (x < COLS - 1 && !solid(x + 1, y)) { c.moveTo(x0 + T, y0); c.lineTo(x0 + T, y0 + T); }
      }
    }
    c.stroke();
  }

  function drawStartSign() {
    const L = G.level;
    const base = L.startTop * T;
    const x = 2.6 * T;
    ctx.save();
    ctx.fillStyle = '#8B5A2B';
    ctx.fillRect(x - 3, base - 62, 6, 62);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.strokeRect(x - 3, base - 62, 6, 62);
    Blocks.roundRect(ctx, x - 34, base - 84, 68, 28, 6);
    ctx.fillStyle = '#DDA15E';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.font = '18px "Lilita One", Fredoka, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.fillText('START', x, base - 69);
    ctx.restore();
  }

  function drawGoalFlag(t) {
    const L = G.level;
    const px = 30 * T;
    const base = L.goalTop * T;
    const top = base - 3.4 * T;

    ctx.save();
    Blocks.roundRect(ctx, px - 3, top, 6, base - top, 3);
    ctx.fillStyle = '#F2F2F7';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    Blocks.ell(ctx, px, top, 6, 6);
    ctx.fillStyle = '#FFD23F';
    ctx.fill();
    ctx.stroke();

    const fw = 46, fh = 30, x0 = px + 3, y0 = top + 5;
    const waveY = (i) => Math.sin(t * 6 - i * 0.9) * 3.5 * (i / 8);
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const xx = x0 + fw * i / 8, yy = y0 + waveY(i);
      if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy);
    }
    for (let i = 8; i >= 0; i--) ctx.lineTo(x0 + fw * i / 8, y0 + fh + waveY(i));
    ctx.closePath();

    ctx.save();
    ctx.clip();
    const cw = fw / 6, ch = (fh + 8) / 4;
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 4; j++) {
        ctx.fillStyle = (i + j) % 2 ? '#FFFFFF' : INK;
        ctx.fillRect(x0 + i * cw, y0 - 4 + j * ch, cw + 0.5, ch + 0.5);
      }
    }
    ctx.restore();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }

  function drawBuildOverlay(t) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < COLS; x++) { ctx.moveTo(x * T, 0); ctx.lineTo(x * T, H); }
    for (let y = 1; y < ROWS; y++) { ctx.moveTo(0, y * T); ctx.lineTo(W, y * T); }
    ctx.stroke();

    for (const z of G.level.zones) {
      const x = z.gx * T, y = z.gy * T, w = z.w * T, h = z.h * T;
      ctx.fillStyle = 'rgba(255,59,92,.13)';
      ctx.fillRect(x, y, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.strokeStyle = 'rgba(255,59,92,.25)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      for (let k = -h; k < w; k += 22) { ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); }
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = 'rgba(255,59,92,.8)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      ctx.setLineDash([]);
    }

    const order = G.players.slice().sort((a, b) => (a.human === b.human ? 0 : a.human ? 1 : -1));
    for (const p of order) {
      if (!p.piece || p.placed) continue;
      const valid = canPlaceFor(p.piece, p.cur.gx, p.cur.gy, p.cur.rot);
      ctx.save();
      ctx.translate(p.cur.px - p.cur.gx * T, p.cur.py - p.cur.gy * T);
      Blocks.drawGhost(ctx, p.piece, p.cur.gx, p.cur.gy, p.cur.rot, valid, p.color, t);
      ctx.restore();
      const fp = Blocks.footprint(p.piece, p.cur.rot);
      drawTag(p.cur.px + (fp.w * T) / 2, p.cur.py - 6, p.human ? p.name : 'CPU', p.color);
    }
    ctx.restore();
  }

  /* ───────────── Tiere zeichnen ───────────── */

  function fillStroke(c, fill, lw = 2.5) {
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = lw;
    c.strokeStyle = INK;
    c.lineJoin = 'round';
    c.stroke();
  }

  function legs(c, xs, baseY, len, color, swing, width) {
    xs.forEach((x, i) => {
      const a = i % 2 ? -swing : swing;
      c.save();
      c.translate(x, baseY);
      c.rotate(a);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, len);
      c.lineCap = 'round';
      c.lineWidth = width + 3;
      c.strokeStyle = INK;
      c.stroke();
      c.lineWidth = width;
      c.strokeStyle = color;
      c.stroke();
      c.restore();
    });
  }

  function eye(c, x, y, r, s) {
    if (s.dead) {
      c.beginPath();
      c.moveTo(x - r, y - r); c.lineTo(x + r, y + r);
      c.moveTo(x + r, y - r); c.lineTo(x - r, y + r);
      c.lineWidth = 2;
      c.strokeStyle = INK;
      c.stroke();
      return;
    }
    if (s.blink) {
      c.beginPath();
      c.moveTo(x - r, y); c.lineTo(x + r, y);
      c.lineWidth = 2;
      c.strokeStyle = INK;
      c.stroke();
      return;
    }
    Blocks.ell(c, x, y, r, r * 1.1);
    fillStroke(c, '#FFFFFF', 1.6);
    Blocks.ell(c, x + r * 0.35, y + (s.vy > 200 ? r * 0.3 : 0), r * 0.5, r * 0.6);
    c.fillStyle = INK;
    c.fill();
    Blocks.ell(c, x + r * 0.15, y - r * 0.3, r * 0.2, r * 0.2);
    c.fillStyle = '#FFFFFF';
    c.fill();
  }

  function tri(c, x1, y1, x2, y2, x3, y3, fill) {
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.lineTo(x3, y3);
    c.closePath();
    fillStroke(c, fill, 2);
  }

  function legSwing(s) {
    if (s.dead) return 0;
    if (!s.onGround) return 0.55;
    return s.moving ? Math.sin(s.run) * 0.65 : 0;
  }

  const DRAW_CHAR = {
    chicken(c, s, col) {
      const sw = legSwing(s);
      // Schwanzfedern
      c.beginPath();
      c.moveTo(-10, -21); c.lineTo(-19, -29); c.lineTo(-16, -20); c.lineTo(-21, -17); c.lineTo(-11, -12);
      c.closePath();
      fillStroke(c, '#FFFFFF');
      legs(c, [-4, 4], -9, 9, '#FF8A1F', sw, 2.6);
      Blocks.ell(c, 0, -17, 13, 11);
      fillStroke(c, col);
      // Kamm
      [[4, -35, 3.2], [8, -37.5, 3.4], [12, -35, 3]].forEach(([x, y, r]) => {
        Blocks.ell(c, x, y, r, r);
        fillStroke(c, '#FF3B5C', 2);
      });
      Blocks.ell(c, 8, -28, 8.5, 8.5);
      fillStroke(c, col);
      // Schnabel
      c.beginPath();
      c.moveTo(15, -30); c.lineTo(22.5, -27); c.lineTo(15, -24.5);
      c.closePath();
      fillStroke(c, '#FF8A1F', 2);
      Blocks.ell(c, 15, -22, 2.3, 3.2);
      fillStroke(c, '#FF3B5C', 1.6);
      eye(c, 10.5, -29.5, 3, s);
      // Flügel
      c.save();
      c.translate(-2, -17);
      c.rotate(s.dead ? 0.8 : (!s.onGround ? -0.5 + Math.sin(s.t * 28) * 0.6 : 0.15));
      Blocks.ell(c, -2, 0, 8, 5.5);
      fillStroke(c, shade('#FFD23F', -28));
      c.restore();
    },

    horse(c, s, col) {
      const sw = legSwing(s);
      const dark = '#5A3418';
      // Schweif
      c.save();
      c.translate(-13, -20);
      c.rotate(0.5 + Math.sin(s.t * 7) * 0.25);
      c.beginPath();
      c.moveTo(0, 0);
      c.quadraticCurveTo(-8, 6, -4, 16);
      c.lineCap = 'round';
      c.lineWidth = 7.5;
      c.strokeStyle = INK;
      c.stroke();
      c.lineWidth = 4.5;
      c.strokeStyle = dark;
      c.stroke();
      c.restore();
      legs(c, [-9, -4], -11, 11, shade('#D9894A', -40), -sw, 3.2);
      legs(c, [5, 10], -11, 11, shade('#D9894A', -40), sw, 3.2);
      Blocks.ell(c, 0, -17, 14, 8.5);
      fillStroke(c, col);
      // Hals
      c.beginPath();
      c.moveTo(4, -21); c.lineTo(9, -34); c.lineTo(16, -32); c.lineTo(12, -18);
      c.closePath();
      fillStroke(c, col);
      // Kopf
      Blocks.ell(c, 16, -31, 9, 5.8, 0.45);
      fillStroke(c, col);
      Blocks.ell(c, 22, -27.5, 3.6, 3.3, 0.45);
      fillStroke(c, shade('#D9894A', 25), 1.6);
      // Ohr
      tri(c, 9, -36, 10, -44, 13.5, -36, col);
      // Mähne
      c.beginPath();
      c.moveTo(3, -22);
      c.quadraticCurveTo(4, -33, 10, -39);
      c.lineCap = 'round';
      c.lineWidth = 6.5;
      c.strokeStyle = INK;
      c.stroke();
      c.lineWidth = 3.8;
      c.strokeStyle = dark;
      c.stroke();
      eye(c, 15, -33, 2.6, s);
      Blocks.ell(c, 23.5, -27, 0.9, 0.9);
      c.fillStyle = INK;
      c.fill();
    },

    sheep(c, s, col) {
      const sw = legSwing(s);
      legs(c, [-6, 5], -9, 9, '#3A2E4F', sw, 3);
      const puffs = [[-10, -16, 7], [-5, -22, 7.5], [3, -23, 7.5], [9, -17, 7], [-6, -11, 6.5], [4, -11, 6.5], [0, -17, 8]];
      puffs.forEach(([x, y, r]) => {
        Blocks.ell(c, x, y, r + 0.5, r + 0.5);
        c.lineWidth = 5;
        c.strokeStyle = INK;
        c.stroke();
      });
      c.fillStyle = col;
      puffs.forEach(([x, y, r]) => {
        Blocks.ell(c, x, y, r, r);
        c.fill();
      });
      // Kopf
      Blocks.ell(c, 13, -22, 6.5, 8, -0.2);
      fillStroke(c, '#4A3F5C');
      Blocks.ell(c, 8, -26, 4.2, 2.2, 0.5);
      fillStroke(c, '#4A3F5C', 2);
      [[10, -30, 3.5], [14, -31, 3.5]].forEach(([x, y, r]) => {
        Blocks.ell(c, x, y, r, r);
        fillStroke(c, col, 2);
      });
      eye(c, 15, -23, 2.6, s);
    },

    raccoon(c, s, col) {
      const sw = legSwing(s);
      const dark = '#3B3650';
      // Ringelschwanz
      c.save();
      c.translate(-11, -14);
      c.rotate(-0.6 + Math.sin(s.t * 6) * 0.2);
      for (let i = 3; i >= 0; i--) {
        Blocks.ell(c, -4 - i * 5, -i * 2.5, 5.5, 5);
        fillStroke(c, i % 2 ? dark : col, 2);
      }
      c.restore();
      legs(c, [-5, 5], -9, 9, dark, sw, 3);
      Blocks.ell(c, 0, -15, 13, 10);
      fillStroke(c, col);
      Blocks.ell(c, 4, -12, 6, 6);
      c.fillStyle = shade('#9C97B8', 40);
      c.fill();
      // Ohren
      tri(c, 3, -31, 5, -39, 9, -33, col);
      tri(c, 11, -33, 15, -39, 16.5, -31, col);
      Blocks.ell(c, 9, -26, 9, 8.5);
      fillStroke(c, col);
      // Maske
      Blocks.ell(c, 11, -27, 7.5, 3.4);
      c.fillStyle = dark;
      c.fill();
      // Schnauze
      Blocks.ell(c, 17, -23.5, 4, 2.8);
      fillStroke(c, '#EEE9F7', 1.8);
      Blocks.ell(c, 20.5, -24.5, 1.7, 1.5);
      c.fillStyle = INK;
      c.fill();
      eye(c, 12, -27.5, 2.4, s);
    },
  };

  function drawTag(x, y, text, color) {
    ctx.save();
    ctx.font = 'bold 13px Fredoka, "Trebuchet MS", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.max(28, ctx.measureText(text).width + 14);
    const h = 18;
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 7);
    ctx.lineTo(x + 5, y - 7);
    ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    Blocks.roundRect(ctx, x - w / 2, y - h - 6, w, h, 9);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(text, x, y - h / 2 - 5);
    ctx.restore();
  }

  function drawPlayer(p, t) {
    const b = p.body;
    const a = p.anim;
    if (!b.alive && (b.y > H + 40 || a.deadT > 1.7)) return;

    const cx = b.x + b.w / 2;
    const fy = b.y + b.h;
    const s = {
      t,
      onGround: b.onGround || G.phase !== 'run',
      vy: b.vy,
      run: a.run,
      moving: Math.abs(b.vx) > 20,
      dead: !b.alive,
      blink: ((t + p.idx * 1.37) % 3.4) < 0.13,
    };

    let hop = 0;
    ctx.save();
    if (!b.alive) {
      const k = Math.min(1, a.deadT * 5);
      ctx.globalAlpha = a.deadT > 1 ? Math.max(0, 1 - (a.deadT - 1) / 0.7) : 1;
      ctx.translate(cx, fy - 14);
      ctx.rotate(k * Math.PI / 2 * (b.facing || 1));
      ctx.translate(0, 14);
    } else {
      if (b.finished) hop = -Math.abs(Math.sin(t * 7 + p.idx)) * 10;
      else if (G.phase !== 'run' && G.phase !== 'runEnd') hop = -Math.abs(Math.sin(t * 2 + p.idx)) * 2;
      ctx.translate(cx, fy + hop);
    }
    ctx.scale((b.facing || 1) * a.sx, a.sy);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    DRAW_CHAR[p.char](ctx, s, CHARS[p.char].color);
    ctx.restore();

    if (!b.alive && b.y < H) {
      const g = a.deadT;
      if (g > 0.3 && g < 1.9) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - (g - 0.3) / 1.6);
        ctx.font = '26px serif';
        ctx.textAlign = 'center';
        ctx.fillText('👻', cx + Math.sin(g * 6) * 6, fy - 30 - g * 50);
        ctx.restore();
      }
    }

    if (b.alive) drawTag(cx, b.y - 12 + hop, b.finished ? `${p.human ? p.name : 'CPU'} 🏁` : (p.human ? p.name : 'CPU'), p.color);
  }

  function updateAnims(dt) {
    const k = Math.min(1, dt * 12);
    for (const p of G.players) {
      p.anim.sx += (1 - p.anim.sx) * k;
      p.anim.sy += (1 - p.anim.sy) * k;
      if (!p.body.alive) p.anim.deadT += dt;
    }
  }

  /* ───────────── Rendern ───────────── */

  function render() {
    const t = G.time;
    ctx.setTransform(RS, 0, 0, RS, 0, 0);
    ctx.drawImage(bgLayer, 0, 0, W, H);
    if (!G.level) return;

    ctx.save();
    if (G.shake > 0.3) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);

    ctx.drawImage(terrainLayer, 0, 0, W, H);
    drawStartSign();
    drawGoalFlag(t);

    for (const b of G.blocks) Blocks.draw(ctx, b, t);

    if (G.phase === 'build') drawBuildOverlay(t);

    const order = G.players.slice().sort((a, b) => (a.body.alive === b.body.alive ? 0 : a.body.alive ? 1 : -1));
    for (const p of order) drawPlayer(p, t);

    drawParticles();
    ctx.restore();
  }

  /* ───────────── Spielschleife ───────────── */

  function update(dt) {
    G.time += dt;
    runTimers();

    if (G.phase === 'party' || G.phase === 'build' || G.phase === 'run') {
      G.left = Math.max(0, G.left - dt);
      tickWarn();
    }

    switch (G.phase) {
      case 'party': updateParty(dt); break;
      case 'build': updateBuild(dt); break;
      case 'run': updateRun(dt); break;
      default: break;
    }

    updateAnims(dt);
    updateParticles(dt);
    Blocks.update(G.blocks, dt);
    G.shake = Math.max(0, G.shake - dt * 30);
    updateHud();
  }

  let lastTs = 0;
  function frame(ts) {
    const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0;
    lastTs = ts;
    if (G.screen === 'game') {
      if (!G.paused) update(dt);
      render();
    }
    requestAnimationFrame(frame);
  }

  /* ───────────── Maus & Touch auf dem Spielfeld ───────────── */

  function pointerPlayer() {
    return G.players.find((p) => p.human && p.piece && !p.placed) || null;
  }

  function cellFromEvent(e, p) {
    const r = canvas.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const py = ((e.clientY - r.top) / r.height) * H;
    const fp = Blocks.footprint(p.piece, p.cur.rot);
    return {
      gx: clamp(Math.round(px / T - fp.w / 2), 0, COLS - fp.w),
      gy: clamp(Math.round(py / T - fp.h / 2), 0, ROWS - fp.h),
    };
  }

  const activeTouches = new Set();

  canvas.addEventListener('pointermove', (e) => {
    if (G.phase !== 'build' || G.paused || e.pointerType !== 'mouse') return;
    const p = pointerPlayer();
    if (!p) return;
    const c = cellFromEvent(e, p);
    p.cur.gx = c.gx;
    p.cur.gy = c.gy;
  });

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (e.pointerType !== 'mouse') activeTouches.add(e.pointerId);
    if (G.phase !== 'build' || G.paused) return;
    const p = pointerPlayer();
    if (!p) return;

    if (e.button === 2 || activeTouches.size >= 2) {
      rotateCursor(p); // Rechtsklick oder zweiter Finger = drehen
      return;
    }
    const c = cellFromEvent(e, p);
    if (e.pointerType === 'mouse' || (c.gx === p.cur.gx && c.gy === p.cur.gy)) {
      p.cur.gx = c.gx;
      p.cur.gy = c.gy;
      placePiece(p);
    } else {
      p.cur.gx = c.gx;
      p.cur.gy = c.gy;
      sfx('select');
    }
  });

  const endTouch = (e) => activeTouches.delete(e.pointerId);
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);
  canvas.addEventListener('pointerleave', endTouch);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    if (G.phase !== 'build' || G.paused) return;
    e.preventDefault();
    const p = pointerPlayer();
    if (p) rotateCursor(p);
  }, { passive: false });

  /* ───────────── Buttons ───────────── */

  menuBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sfx('click');
      openSelect(btn.dataset.mode);
    });
  });

  cards.forEach((card, i) => card.addEventListener('click', () => onCardClick(i)));

  $('btnBackMenu').addEventListener('click', () => { sfx('click'); quitToMenu(); });
  $('btnStartGame').addEventListener('click', () => startFromSelect());
  $('btnNextRound').addEventListener('click', () => nextRound());
  $('btnRematch').addEventListener('click', () => { sfx('click'); startMatch(); });
  $('btnToMenu').addEventListener('click', () => { sfx('click'); quitToMenu(); });
  $('btnResume').addEventListener('click', () => setPaused(false));
  $('btnQuit').addEventListener('click', () => quitToMenu());
  $('pauseBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    setPaused(!G.paused);
    e.currentTarget.blur();
  });

  /* ───────────── Start ───────────── */

  renderBackground();
  updateDailyLabel();
  showScreen('screen-menu');
  requestAnimationFrame(frame);
  window.__chaosBooted = true;

  // Webfonts nachladen und Canvas-Texte danach neu zeichnen
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { if (G.level) renderTerrain(); }).catch(() => {});
  }
})();

/* ==========================================================
   CHAOS CHICKEN – physics.js
   Knackige Plattformer-Physik (Kachel-Kollision, Coyote-Time,
   Sprungpuffer, variable Sprunghöhe, Wandsprünge, Honig,
   Federn, Wind) und KI-Bots, die per Vorausschau-Simulation
   durchs Level springen und Fallen ausweichen.

   Welt-Objekt (von game.js gebaut):
     { cols, rows, grid:Uint8Array, hazardCell:Uint8Array,
       hazards:[], springs:[], winds:[], coins:[],
       goal:{x,y,w,h}, goalCells:[{gx,gy}] }

   Physics.step(body, input, world, dt, events)
     input  = { left, right, jump }   (gehaltene Tasten)
     events = Array oder null; erhält { type: 'jump' | 'wallJump' |
              'land' | 'spring' | 'coin' | 'death' | 'goal', ... }
   ========================================================== */
'use strict';

const Physics = (() => {
  const T = Blocks.TILE;
  const HONEY = Blocks.TILE_HONEY;

  const C = {
    BODY_W: 26,
    BODY_H: 34,

    GRAVITY: 2300,
    FALL_MULT: 1.18,     // schnelleres Fallen = knackigeres Gefühl
    APEX_MULT: 0.6,      // kurzes Schweben am höchsten Punkt
    APEX_V: 90,
    MAX_FALL: 1050,

    RUN_SPEED: 320,
    GROUND_ACCEL: 3400,
    AIR_ACCEL: 2100,
    GROUND_FRICTION: 3200,
    AIR_FRICTION: 700,

    JUMP_V: 790,
    JUMP_CUT: 0.45,      // Taste früh loslassen = kleiner Hüpfer
    COYOTE: 0.1,         // noch springen, kurz nachdem man die Kante verlassen hat
    BUFFER: 0.12,        // Sprung kurz vor der Landung wird gemerkt

    WALL_SLIDE: 170,
    WALL_JUMP_X: 370,
    WALL_JUMP_Y: 730,
    WALL_LOCK: 0.17,
    WALL_COYOTE: 0.09,

    HONEY_SPEED: 0.45,
    HONEY_JUMP: 0.68,
    HONEY_WALL_SLIDE: 35,

    SPRING_UP: 1150,
    SPRING_SIDE_X: 780,
    SPRING_SIDE_Y: 480,
    SPRING_DOWN: 900,
    SPRING_LAUNCH: 0.35,

    WIND_ACCEL: 3000,
    WIND_MAX: 520,

    HAZARD_INSET: 3,
  };

  /* ───────────── Körper ───────────── */

  function createBody(x = 0, y = 0) {
    return {
      x, y, w: C.BODY_W, h: C.BODY_H,
      vx: 0, vy: 0, facing: 1,
      onGround: false, groundType: 0,
      wallDir: 0, wallType: 0, lastWallDir: 0, lastWallType: 0,
      coyote: 0, wallCoyote: 0, buffer: 0,
      prevJump: false, canCut: false,
      wallLock: 0, lockDir: 0, launch: 0, springCd: 0,
      landV: 0, inWind: false,
      alive: true, finished: false,
    };
  }

  function resetBody(b, x, y) {
    Object.assign(b, createBody(x, y));
    return b;
  }

  function cloneBody(src, dst) {
    return Object.assign(dst || {}, src);
  }

  /* ───────────── Helfer ───────────── */

  function tileAt(world, gx, gy) {
    if (gx < 0 || gx >= world.cols) return 1;  // Seitenränder sind Wände
    if (gy < 0 || gy >= world.rows) return 0;  // oben offen, unten Abgrund
    return world.grid[gy * world.cols + gx];
  }

  const approach = (v, target, amt) => (v < target ? Math.min(v + amt, target) : Math.max(v - amt, target));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function overlap(b, r, inset = 0) {
    return b.x + inset < r.x + r.w && b.x + b.w - inset > r.x &&
           b.y + inset < r.y + r.h && b.y + b.h - inset > r.y;
  }

  function circleHit(b, c, inset) {
    const nx = clamp(c.cx, b.x + inset, b.x + b.w - inset);
    const ny = clamp(c.cy, b.y + inset, b.y + b.h - inset);
    const dx = c.cx - nx, dy = c.cy - ny;
    return dx * dx + dy * dy < c.r * c.r;
  }

  /* ───────────── Kollision ───────────── */

  function moveX(b, world, dx) {
    if (dx === 0) return;
    b.x += dx;
    const y0 = Math.floor((b.y + 0.5) / T);
    const y1 = Math.floor((b.y + b.h - 0.5) / T);
    if (dx > 0) {
      const gx = Math.floor((b.x + b.w - 0.001) / T);
      for (let gy = y0; gy <= y1; gy++) {
        if (tileAt(world, gx, gy)) { b.x = gx * T - b.w; b.vx = 0; return; }
      }
    } else {
      const gx = Math.floor(b.x / T);
      for (let gy = y0; gy <= y1; gy++) {
        if (tileAt(world, gx, gy)) { b.x = (gx + 1) * T; b.vx = 0; return; }
      }
    }
  }

  function moveY(b, world, dy) {
    if (dy === 0) return;
    b.y += dy;
    const x0 = Math.floor((b.x + 0.5) / T);
    const x1 = Math.floor((b.x + b.w - 0.5) / T);
    if (dy > 0) {
      const gy = Math.floor((b.y + b.h - 0.001) / T);
      for (let gx = x0; gx <= x1; gx++) {
        if (tileAt(world, gx, gy)) { b.y = gy * T - b.h; b.landV = b.vy; b.vy = 0; return; }
      }
    } else {
      const gy = Math.floor(b.y / T);
      for (let gx = x0; gx <= x1; gx++) {
        if (tileAt(world, gx, gy)) { b.y = (gy + 1) * T; b.vy = 0; b.canCut = false; return; }
      }
    }
  }

  function probeGround(b, world) {
    const gy = Math.floor((b.y + b.h + 1) / T);
    const x0 = Math.floor((b.x + 0.5) / T);
    const x1 = Math.floor((b.x + b.w - 0.5) / T);
    let type = 0;
    for (let gx = x0; gx <= x1; gx++) {
      const t = tileAt(world, gx, gy);
      if (t) {
        if (t === HONEY) return HONEY;
        type = t;
      }
    }
    return type;
  }

  function probeWall(b, world) {
    b.wallDir = 0;
    b.wallType = 0;
    const y0 = Math.floor((b.y + 4) / T);
    const y1 = Math.floor((b.y + b.h - 4) / T);

    const gr = Math.floor((b.x + b.w + 1) / T);
    if (b.x + b.w >= gr * T - 1.5) {
      for (let gy = y0; gy <= y1; gy++) {
        const t = tileAt(world, gr, gy);
        if (t) { b.wallDir = 1; b.wallType = t; return; }
      }
    }
    const gl = Math.floor((b.x - 1) / T);
    if (b.x <= (gl + 1) * T + 1.5) {
      for (let gy = y0; gy <= y1; gy++) {
        const t = tileAt(world, gl, gy);
        if (t) { b.wallDir = -1; b.wallType = t; return; }
      }
    }
  }

  /* ───────────── Hauptschritt ───────────── */

  function step(b, input, world, dt, ev) {
    if (!b.alive || b.finished) return;

    const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const jumpHeld = !!input.jump;
    const jumpPressed = jumpHeld && !b.prevJump;
    b.prevJump = jumpHeld;

    // Timer
    b.coyote = b.onGround ? C.COYOTE : Math.max(0, b.coyote - dt);
    if (b.wallDir) {
      b.wallCoyote = C.WALL_COYOTE;
      b.lastWallDir = b.wallDir;
      b.lastWallType = b.wallType;
    } else {
      b.wallCoyote = Math.max(0, b.wallCoyote - dt);
    }
    b.buffer = jumpPressed ? C.BUFFER : Math.max(0, b.buffer - dt);
    b.wallLock = Math.max(0, b.wallLock - dt);
    b.launch = Math.max(0, b.launch - dt);
    b.springCd = Math.max(0, b.springCd - dt);

    const honeyGround = b.onGround && b.groundType === HONEY;
    const maxRun = C.RUN_SPEED * (honeyGround ? C.HONEY_SPEED : 1);

    // Horizontale Steuerung
    let ctrl = dir;
    if (b.wallLock > 0 && ctrl === b.lockDir) ctrl = 0;
    if (ctrl) b.facing = ctrl;

    if (ctrl) {
      const tooFast = Math.sign(b.vx) === ctrl && Math.abs(b.vx) > maxRun;
      if (tooFast) {
        b.vx = approach(b.vx, ctrl * maxRun, (b.onGround ? C.GROUND_FRICTION : C.AIR_FRICTION) * dt);
      } else {
        let acc = b.onGround ? C.GROUND_ACCEL : C.AIR_ACCEL;
        if (b.launch > 0) acc *= 0.3;
        b.vx = approach(b.vx, ctrl * maxRun, acc * dt);
      }
    } else {
      let fr = b.onGround ? C.GROUND_FRICTION * (honeyGround ? 1.6 : 1) : C.AIR_FRICTION;
      if (b.launch > 0) fr *= 0.3;
      b.vx = approach(b.vx, 0, fr * dt);
    }

    // Springen
    if (b.buffer > 0) {
      if (b.coyote > 0) {
        b.vy = -C.JUMP_V * (honeyGround ? C.HONEY_JUMP : 1);
        b.onGround = false;
        b.coyote = 0;
        b.wallCoyote = 0;
        b.buffer = 0;
        b.canCut = true;
        if (ev) ev.push({ type: 'jump' });
      } else if (b.wallCoyote > 0 && b.lastWallDir) {
        const wd = b.lastWallDir;
        b.vx = -wd * C.WALL_JUMP_X;
        b.vy = -C.WALL_JUMP_Y * (b.lastWallType === HONEY ? 0.85 : 1);
        b.wallLock = C.WALL_LOCK;
        b.lockDir = wd;
        b.facing = -wd;
        b.wallCoyote = 0;
        b.buffer = 0;
        b.canCut = true;
        if (ev) ev.push({ type: 'wallJump', dir: wd });
      }
    }

    // Variable Sprunghöhe
    if (b.canCut && !jumpHeld && b.vy < 0) {
      b.vy *= C.JUMP_CUT;
      b.canCut = false;
    }
    if (b.vy >= 0) b.canCut = false;

    // Schwerkraft
    let g = C.GRAVITY;
    if (b.vy > 0) g *= C.FALL_MULT;
    else if (jumpHeld && Math.abs(b.vy) < C.APEX_V) g *= C.APEX_MULT;
    b.vy += g * dt;

    // Wind
    b.inWind = false;
    for (let i = 0; i < world.winds.length; i++) {
      const w = world.winds[i];
      if (!overlap(b, w)) continue;
      b.inWind = true;
      if (w.dy < 0) {
        b.vy -= C.WIND_ACCEL * dt;
        if (b.vy < -C.WIND_MAX) b.vy = -C.WIND_MAX;
        b.canCut = false;
      } else if (w.dy > 0) {
        b.vy += C.WIND_ACCEL * 0.4 * dt;
      }
      if (w.dx) {
        b.vx += w.dx * C.WIND_ACCEL * 0.55 * dt;
        b.vx = clamp(b.vx, -C.WIND_MAX, C.WIND_MAX);
        b.launch = Math.max(b.launch, 0.06);
      }
    }

    // Wandrutschen
    if (!b.onGround && b.wallDir && b.vy > 0) {
      if (b.wallType === HONEY) b.vy = Math.min(b.vy, C.HONEY_WALL_SLIDE);
      else if (dir === b.wallDir) b.vy = Math.min(b.vy, C.WALL_SLIDE);
    }
    if (b.vy > C.MAX_FALL) b.vy = C.MAX_FALL;

    // Bewegen
    const wasGround = b.onGround;
    moveX(b, world, b.vx * dt);
    moveY(b, world, b.vy * dt);

    if (b.vy >= 0) {
      b.groundType = probeGround(b, world);
      b.onGround = b.groundType !== 0;
    } else {
      b.onGround = false;
      b.groundType = 0;
    }
    if (b.onGround) { b.wallDir = 0; b.wallType = 0; }
    else probeWall(b, world);

    if (!wasGround && b.onGround && ev) ev.push({ type: 'land', speed: b.landV });

    // Federn
    if (b.springCd <= 0) {
      for (let i = 0; i < world.springs.length; i++) {
        const s = world.springs[i];
        if (!overlap(b, s)) continue;
        switch (s.dir) {
          case 0: b.vy = -C.SPRING_UP; break;
          case 1: b.vx = C.SPRING_SIDE_X; b.vy = -C.SPRING_SIDE_Y; b.launch = C.SPRING_LAUNCH; b.facing = 1; break;
          case 2: b.vy = C.SPRING_DOWN; break;
          case 3: b.vx = -C.SPRING_SIDE_X; b.vy = -C.SPRING_SIDE_Y; b.launch = C.SPRING_LAUNCH; b.facing = -1; break;
          default: break;
        }
        b.canCut = false;
        b.onGround = false;
        b.coyote = 0;
        b.buffer = 0;
        b.springCd = 0.3;
        if (ev) ev.push({ type: 'spring', block: s.block });
        break;
      }
    }

    // Münzen (nur echte Schritte, nicht in der Bot-Simulation)
    if (ev) {
      for (let i = 0; i < world.coins.length; i++) {
        const c = world.coins[i];
        if (overlap(b, c)) ev.push({ type: 'coin', block: c.block });
      }
    }

    // Fallen
    for (let i = 0; i < world.hazards.length; i++) {
      const h = world.hazards[i];
      const hit = h.kind === 'circle' ? circleHit(b, h, C.HAZARD_INSET) : overlap(b, h, C.HAZARD_INSET);
      if (hit) {
        b.alive = false;
        if (ev) ev.push({ type: 'death', cause: 'trap', block: h.block });
        return;
      }
    }

    // Ziel
    if (world.goal && overlap(b, world.goal)) {
      b.finished = true;
      b.vx = 0;
      b.vy = 0;
      if (ev) ev.push({ type: 'goal' });
      return;
    }

    // Abgrund
    if (b.y > world.rows * T + 60) {
      b.alive = false;
      if (ev) ev.push({ type: 'death', cause: 'fall', block: null });
    }
  }

  /* ───────────── Navigation (für Bots) ───────────── */

  class MinHeap {
    constructor() { this.a = []; }
    get size() { return this.a.length; }
    push(k, v) {
      const a = this.a;
      a.push([k, v]);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (a[p][0] <= a[i][0]) break;
        [a[p], a[i]] = [a[i], a[p]];
        i = p;
      }
    }
    pop() {
      const a = this.a;
      const top = a[0];
      const last = a.pop();
      if (a.length) {
        a[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < a.length && a[l][0] < a[m][0]) m = l;
          if (r < a.length && a[r][0] < a[m][0]) m = r;
          if (m === i) break;
          [a[m], a[i]] = [a[i], a[m]];
          i = m;
        }
      }
      return top;
    }
  }

  /**
   * Distanzfeld vom Ziel aus (Dijkstra über freie Kacheln).
   * Kacheln neben Fallen sind "teuer", freie Luft etwas teurer als Boden.
   */
  function buildNav(world) {
    const { cols, rows } = world;
    const N = cols * rows;
    const field = new Float32Array(N).fill(Infinity);
    const blocked = new Uint8Array(N);
    const danger = new Uint8Array(N);

    for (let i = 0; i < N; i++) {
      blocked[i] = world.grid[i] !== 0 || world.hazardCell[i] ? 1 : 0;
    }
    for (let i = 0; i < N; i++) {
      if (!world.hazardCell[i]) continue;
      const x = i % cols, y = (i / cols) | 0;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const nx = x + ox, ny = y + oy;
          if (nx >= 0 && ny >= 0 && nx < cols && ny < rows) danger[ny * cols + nx] = 1;
        }
      }
    }

    const heap = new MinHeap();
    for (const c of world.goalCells || []) {
      const i = c.gy * cols + c.gx;
      if (i >= 0 && i < N && !blocked[i]) {
        field[i] = 0;
        heap.push(0, i);
      }
    }

    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (heap.size) {
      const [d, i] = heap.pop();
      if (d > field[i]) continue;
      const x = i % cols, y = (i / cols) | 0;
      for (const [ox, oy] of nb) {
        const nx = x + ox, ny = y + oy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const j = ny * cols + nx;
        if (blocked[j]) continue;
        const support =
          (ny + 1 < rows && world.grid[j + cols] !== 0) ||
          (nx > 0 && world.grid[j - 1] !== 0) ||
          (nx < cols - 1 && world.grid[j + 1] !== 0);
        let cost = support ? 1 : 1.4;
        if (danger[j]) cost += 3;
        const nd = d + cost;
        if (nd < field[j]) {
          field[j] = nd;
          heap.push(nd, j);
        }
      }
    }
    return { field, cols, rows };
  }

  function navAt(nav, x, y) {
    const gx = Math.floor(x / T), gy = Math.floor(y / T);
    if (gy >= nav.rows) return 9999;
    const cx = clamp(gx, 0, nav.cols - 1);
    const cy = Math.max(0, gy);
    const v = nav.field[cy * nav.cols + cx];
    return Number.isFinite(v) ? v : 9999;
  }

  /* ───────────── KI-Bots ───────────── */

  // Bewegungspläne, die ein Bot "im Kopf" durchspielt
  const PLANS = (() => {
    const list = [];
    for (const dir of [1, -1, 0]) {
      list.push({ dir, presses: [], hold: 0 });
      list.push({ dir, presses: [0], hold: 0.55 });
      list.push({ dir, presses: [0], hold: 0.12 });
      list.push({ dir, presses: [0.15], hold: 0.55 });
      list.push({ dir, presses: [0.3], hold: 0.55 });
      list.push({ dir, presses: [0, 0.34], hold: 0.28 });
      if (dir !== 0) {
        list.push({ dir, presses: [0, 0.3], hold: 0.26, flipAt: 0.3 }); // Wandsprung-Zickzack
        list.push({ dir, presses: [0], hold: 0.55, stopAt: 0.25 });     // Sprung und abbremsen
      }
    }
    return list;
  })();

  function planInput(plan, t, out) {
    let d = plan.dir;
    if (plan.flipAt !== undefined && t >= plan.flipAt) d = -d;
    if (plan.stopAt !== undefined && t >= plan.stopAt) d = 0;
    out.left = d < 0;
    out.right = d > 0;
    let j = false;
    for (let i = 0; i < plan.presses.length; i++) {
      const p = plan.presses[i];
      if (t >= p && t < p + plan.hold) { j = true; break; }
    }
    out.jump = j;
    return out;
  }

  const SIM_DT = 1 / 60;
  const HORIZON = 0.9;

  class BotBrain {
    constructor(rng = Math.random, opts = {}) {
      this.rng = rng;
      this.mistake = opts.mistake !== undefined ? opts.mistake : 0.06;
      this.thinkEvery = opts.thinkEvery || 12; // in Physik-Schritten (120 Hz)
      this._inp = { left: false, right: false, jump: false };
      this._simInp = { left: false, right: false, jump: false };
      this._sim = {};
      this.reset();
    }

    reset() {
      this.plan = null;
      this.planT = 0;
      this.counter = 0;
      this.bestField = Infinity;
      this.stuckT = 0;
      this.exploreT = 0;
    }

    think(body, world, nav, dt) {
      this.planT += dt;
      this.counter--;

      const f = navAt(nav, body.x + body.w / 2, body.y + body.h / 2);
      if (f < this.bestField - 0.5) {
        this.bestField = f;
        this.stuckT = 0;
      } else {
        this.stuckT += dt;
      }

      if (this.exploreT > 0) this.exploreT -= dt;

      // Festgefahren? Kurz etwas Zufälliges probieren.
      if (this.stuckT > 2.2) {
        this.stuckT = 0;
        this.bestField = f;
        this.exploreT = 0.7;
        this.plan = PLANS[Math.floor(this.rng() * PLANS.length)];
        this.planT = 0;
      }

      if ((this.counter <= 0 || !this.plan) && this.exploreT <= 0) {
        this.plan = this.choose(body, world, nav);
        this.planT = 0;
        this.counter = this.thinkEvery;
      }

      return planInput(this.plan || PLANS[0], this.planT, this._inp);
    }

    choose(body, world, nav) {
      let best = null, bestS = -Infinity;
      let second = null, secondS = -Infinity;
      for (const plan of PLANS) {
        const s = this.evaluate(body, plan, world, nav) + this.rng() * 3;
        if (s > bestS) {
          second = best; secondS = bestS;
          best = plan; bestS = s;
        } else if (s > secondS) {
          second = plan; secondS = s;
        }
      }
      if (second && secondS > -50000 && this.rng() < this.mistake) return second;
      return best;
    }

    evaluate(body, plan, world, nav) {
      const s = cloneBody(body, this._sim);
      let t = 0;
      const steps = Math.round(HORIZON / SIM_DT);
      for (let i = 0; i < steps; i++) {
        planInput(plan, t, this._simInp);
        step(s, this._simInp, world, SIM_DT, null);
        t += SIM_DT;
        if (!s.alive) return -100000 + t * 1000;
        if (s.finished) return 100000 - t * 1000;
      }
      let score = -navAt(nav, s.x + s.w / 2, s.y + s.h / 2) * 100;
      if (s.onGround) score += 25;
      score -= plan.presses.length * 3;
      return score;
    }
  }

  return {
    C,
    createBody, resetBody, cloneBody,
    step, tileAt,
    buildNav, navAt,
    BotBrain, PLANS,
  };
})();

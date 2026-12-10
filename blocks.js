/* ==========================================================
   CHAOS CHICKEN – blocks.js
   Alle Bauteile & Fallen: Daten, Platzierung, Welt-Effekte
   und Canvas-Zeichnung.

   Raster: 40 px Kacheln. Ein Bauteil liegt mit seiner
   linken oberen Kachel auf (gx, gy).
   rot: 0 = oben, 1 = rechts, 2 = unten, 3 = links
   ========================================================== */
'use strict';

const Blocks = (() => {
  const TILE = 40;
  const T = TILE;

  // Kachel-Codes im Kollisionsraster
  const TILE_EMPTY = 0;
  const TILE_TERRAIN = 1;
  const TILE_WOOD = 2;
  const TILE_HONEY = 3;
  const TILE_METAL = 4;

  const INK = '#2B1A4A';
  const BOMB_RADIUS = 2.3; // in Kacheln
  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  let uidCounter = 0;

  /* ───────────── Zeichen-Helfer ───────────── */

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function ell(ctx, x, y, rx, ry, rot = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  }

  function stroke(ctx, lw = 3) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = INK;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  function nails(ctx, pts) {
    for (const [x, y] of pts) {
      ell(ctx, x, y, 2.2, 2.2);
      ctx.fillStyle = '#5E4636';
      ctx.fill();
    }
  }

  /** Richtungsabhängige Teile werden lokal (-20..20, "nach oben") gezeichnet. */
  function dirDraw(ctx, b, fn) {
    ctx.save();
    ctx.translate(b.gx * T + T / 2, b.gy * T + T / 2);
    ctx.rotate(b.rot * Math.PI / 2);
    fn();
    ctx.restore();
  }

  /** Lokales Rechteck (in einer 40er-Kachel, Ausrichtung "oben") um rot×90° drehen. */
  function rotLocalRect(lx, ly, lw, lh, rot) {
    let pts = [[lx, ly], [lx + lw, ly], [lx, ly + lh], [lx + lw, ly + lh]];
    for (let i = 0; i < rot; i++) pts = pts.map(([x, y]) => [T - y, x]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  /* ───────────── Zeichnungen ───────────── */

  function drawWoodBlock(ctx, b) {
    const x = b.gx * T, y = b.gy * T, w = b.w * T, h = b.h * T;

    if (b.type === 'woodSmall') {
      // Holzkiste
      roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 5);
      ctx.fillStyle = '#D9944F';
      ctx.fill();
      ctx.fillStyle = '#E8AE6C';
      ctx.fillRect(x + 7, y + 7, w - 14, h - 14);

      ctx.save();
      ctx.beginPath();
      ctx.rect(x + 7, y + 7, w - 14, h - 14);
      ctx.clip();
      ctx.beginPath();
      ctx.moveTo(x + 7, y + h - 7);
      ctx.lineTo(x + w - 7, y + 7);
      ctx.lineWidth = 7;
      ctx.strokeStyle = '#C47F3E';
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(43,26,74,.45)';
      ctx.stroke();
      ctx.restore();

      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(43,26,74,.5)';
      ctx.strokeRect(x + 7, y + 7, w - 14, h - 14);
      nails(ctx, [[x + 4.5, y + 4.5], [x + w - 4.5, y + 4.5], [x + 4.5, y + h - 4.5], [x + w - 4.5, y + h - 4.5]]);
      roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 5);
      stroke(ctx, 3);
      return;
    }

    // Holzbalken
    const vertical = h > w;
    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 6);
    ctx.fillStyle = '#DDA15E';
    ctx.fill();

    ctx.save();
    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 6);
    ctx.clip();

    ctx.fillStyle = 'rgba(122,62,22,.18)';
    if (vertical) ctx.fillRect(x + w - 9, y, 9, h);
    else ctx.fillRect(x, y + h - 9, w, 9);

    ctx.strokeStyle = 'rgba(122,62,22,.6)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (vertical) {
      ctx.moveTo(x + w / 2, y);
      ctx.lineTo(x + w / 2, y + h);
      for (let i = 1; i < b.h; i++) {
        const yy = y + i * T;
        if (i % 2) { ctx.moveTo(x, yy); ctx.lineTo(x + w / 2, yy); }
        else { ctx.moveTo(x + w / 2, yy); ctx.lineTo(x + w, yy); }
      }
    } else {
      ctx.moveTo(x, y + h / 2);
      ctx.lineTo(x + w, y + h / 2);
      for (let i = 1; i < b.w; i++) {
        const xx = x + i * T;
        if (i % 2) { ctx.moveTo(xx, y); ctx.lineTo(xx, y + h / 2); }
        else { ctx.moveTo(xx, y + h / 2); ctx.lineTo(xx, y + h); }
      }
    }
    ctx.stroke();

    // Maserung
    ctx.strokeStyle = 'rgba(122,62,22,.3)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const len = Math.max(b.w, b.h);
    for (let i = 0; i < len; i++) {
      if (vertical) {
        const yy = y + i * T + 12;
        ctx.moveTo(x + 5, yy);
        ctx.quadraticCurveTo(x + 11, yy + 7, x + 16, yy + 1);
      } else {
        const xx = x + i * T + 10;
        ctx.moveTo(xx, y + 8);
        ctx.quadraticCurveTo(xx + 8, y + 13, xx + 16, y + 9);
      }
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,.28)';
    if (vertical) ctx.fillRect(x + 4, y + 5, 3, h - 10);
    else ctx.fillRect(x + 5, y + 4, w - 10, 3);
    ctx.restore();

    if (vertical) nails(ctx, [[x + w / 2, y + 6], [x + w / 2, y + h - 6]]);
    else nails(ctx, [[x + 6, y + h / 2], [x + w - 6, y + h / 2]]);

    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 6);
    stroke(ctx, 3);
  }

  function drawHoney(ctx, b, t) {
    const x = b.gx * T, y = b.gy * T, w = b.w * T, h = b.h * T;

    // Tropfen (immer nach unten, egal wie gedreht)
    const n = b.w * 2;
    for (let i = 0; i < n; i++) {
      const dx = x + (i + 0.5) * w / n;
      const len = 4 + (Math.sin(t * 1.6 + i * 1.9 + b.uid) * 0.5 + 0.5) * 9;
      ctx.beginPath();
      ctx.moveTo(dx - 3.5, y + h - 8);
      ctx.lineTo(dx - 3, y + h + len - 2);
      ctx.arc(dx, y + h + len, 4, Math.PI, 0, true);
      ctx.lineTo(dx + 3.5, y + h - 8);
      ctx.closePath();
      ctx.fillStyle = '#F7A90E';
      ctx.fill();
      stroke(ctx, 2.2);
    }

    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, '#FFD65E');
    g.addColorStop(1, '#F29A00');
    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 11);
    ctx.fillStyle = g;
    ctx.fill();
    stroke(ctx, 3);

    // Waben-Andeutung
    ctx.save();
    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 11);
    ctx.clip();
    ctx.strokeStyle = 'rgba(200,110,0,.35)';
    ctx.lineWidth = 1.5;
    for (let cy = y + 12; cy < y + h; cy += 18) {
      for (let cx = x + 12 + ((cy - y) % 36 ? 10 : 0); cx < x + w; cx += 20) {
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = Math.PI / 3 * k + Math.PI / 6;
          const px = cx + Math.cos(a) * 6;
          const py = cy + Math.sin(a) * 6;
          if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();

    // Glanz
    ctx.fillStyle = 'rgba(255,255,255,.6)';
    ell(ctx, x + 13, y + 10, 7, 3.2, -0.3);
    ctx.fill();
    ell(ctx, x + 23, y + 8, 2.5, 1.8);
    ctx.fill();
  }

  function drawSpring(ctx, b, t) {
    dirDraw(ctx, b, () => {
      const c = (b.state && b.state.bounce) || 0;
      const top = -6 + c * 12 - Math.sin(t * 5 + b.uid) * 1.2;

      // Feder
      ctx.beginPath();
      const turns = 4;
      const y0 = 11, y1 = top + 2;
      for (let i = 0; i <= turns * 2; i++) {
        const yy = y0 + (y1 - y0) * i / (turns * 2);
        const xx = i === 0 || i === turns * 2 ? 0 : (i % 2 ? 11 : -11);
        if (i) ctx.lineTo(xx, yy); else ctx.moveTo(xx, yy);
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 6.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = '#E6E9F5';
      ctx.stroke();

      // Bodenplatte
      roundRect(ctx, -17, 11, 34, 8, 3);
      ctx.fillStyle = '#7A7F99';
      ctx.fill();
      stroke(ctx, 2.5);

      // Sprungpolster
      roundRect(ctx, -17, top - 8, 34, 9, 4);
      ctx.fillStyle = '#FF3B5C';
      ctx.fill();
      stroke(ctx, 2.5);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fillRect(-12, top - 6, 12, 2.5);
    });
  }

  function drawSpikes(ctx, b) {
    dirDraw(ctx, b, () => {
      const n = 4;
      const sw = 36 / n;
      for (let i = 0; i < n; i++) {
        const x0 = -18 + i * sw;
        ctx.beginPath();
        ctx.moveTo(x0 + 0.5, 12);
        ctx.lineTo(x0 + sw / 2, -18);
        ctx.lineTo(x0 + sw - 0.5, 12);
        ctx.closePath();
        ctx.fillStyle = '#E3E7F2';
        ctx.fill();
        stroke(ctx, 2.2);
        ctx.beginPath();
        ctx.moveTo(x0 + sw / 2 - 0.5, -11);
        ctx.lineTo(x0 + sw / 2 - 2, 8);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = 'rgba(255,255,255,.95)';
        ctx.stroke();
        // rote Spitze
        ctx.beginPath();
        ctx.moveTo(x0 + sw / 2 - 1.6, -12);
        ctx.lineTo(x0 + sw / 2, -18);
        ctx.lineTo(x0 + sw / 2 + 1.6, -12);
        ctx.closePath();
        ctx.fillStyle = '#FF3B5C';
        ctx.fill();
      }
      roundRect(ctx, -19, 10, 38, 9, 3);
      ctx.fillStyle = '#5B5F7A';
      ctx.fill();
      stroke(ctx, 2.5);
      ctx.fillStyle = '#C9CDE0';
      ell(ctx, -12, 14.5, 1.8, 1.8); ctx.fill();
      ell(ctx, 12, 14.5, 1.8, 1.8); ctx.fill();
    });
  }

  function drawSaw(ctx, b, t) {
    const cx = b.gx * T + T, cy = b.gy * T + T, r = 34;

    // Halterung
    roundRect(ctx, cx - 6, cy, 12, T - 4, 3);
    ctx.fillStyle = '#5B5F7A';
    ctx.fill();
    stroke(ctx, 2.5);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t * 9 + b.uid);
    const teeth = 14;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const a = i / (teeth * 2) * Math.PI * 2;
      const rr = i % 2 ? r - 7 : r;
      const px = Math.cos(a) * rr, py = Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#D9DEEA';
    ctx.fill();
    stroke(ctx, 2.5);

    ell(ctx, 0, 0, r - 13, r - 13);
    ctx.fillStyle = '#B4BACD';
    ctx.fill();
    stroke(ctx, 2);

    ctx.fillStyle = '#8B92AA';
    for (let k = 0; k < 3; k++) {
      const a = k * Math.PI * 2 / 3;
      ell(ctx, Math.cos(a) * 12, Math.sin(a) * 12, 4, 4);
      ctx.fill();
    }
    ell(ctx, 0, 0, 6, 6);
    ctx.fillStyle = '#FF3B5C';
    ctx.fill();
    stroke(ctx, 2);
    ctx.restore();

    // Bewegungsbögen
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,.65)';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    const a0 = (t * 9) % (Math.PI * 2);
    ctx.beginPath();
    ctx.arc(cx, cy, r + 5, a0, a0 + 0.7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 5, a0 + Math.PI, a0 + Math.PI + 0.7);
    ctx.stroke();
    ctx.restore();
  }

  function drawWind(ctx, b, t) {
    const len = (b.state && b.state.windLen) || 0;
    if (!len) return;
    const [dx, dy] = DIRS[b.rot];
    const cx = b.gx * T + T / 2, cy = b.gy * T + T / 2;
    const maxD = T / 2 + len * T;
    ctx.save();
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    for (let lane = 0; lane < 3; lane++) {
      const off = (lane - 1) * 11;
      for (let k = 0; k < 2; k++) {
        const phase = (t * 1.8 + lane * 0.37 + k * 0.5 + b.uid * 0.13) % 1;
        const d0 = T * 0.6 + phase * (len * T - 10);
        const d1 = Math.min(maxD, d0 + 18);
        const px = -dy * off, py = dx * off;
        const wob = Math.sin(t * 8 + lane + k) * 2;
        ctx.globalAlpha = 0.75 * (1 - phase);
        ctx.strokeStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.moveTo(cx + dx * d0 + px - dy * wob, cy + dy * d0 + py + dx * wob);
        ctx.lineTo(cx + dx * d1 + px, cy + dy * d1 + py);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawFan(ctx, b, t, opts) {
    if (!opts || !opts.icon) drawWind(ctx, b, t);
    dirDraw(ctx, b, () => {
      roundRect(ctx, -18, -18, 36, 36, 7);
      ctx.fillStyle = '#4D8CFF';
      ctx.fill();
      stroke(ctx, 3);

      // Ausblas-Seite
      roundRect(ctx, -15, -20, 30, 6, 2);
      ctx.fillStyle = '#FFD23F';
      ctx.fill();
      stroke(ctx, 2);

      ell(ctx, 0, 3, 12, 12);
      ctx.fillStyle = '#DDE8FF';
      ctx.fill();
      stroke(ctx, 2);

      ctx.save();
      ctx.translate(0, 3);
      ctx.rotate(t * 22);
      for (let k = 0; k < 3; k++) {
        ctx.save();
        ctx.rotate(k * Math.PI * 2 / 3);
        ell(ctx, 0, -6, 3.6, 6.5);
        ctx.fillStyle = '#4D8CFF';
        ctx.fill();
        stroke(ctx, 1.5);
        ctx.restore();
      }
      ctx.restore();
      ell(ctx, 0, 3, 2.8, 2.8);
      ctx.fillStyle = INK;
      ctx.fill();
    });
  }

  function drawStar(ctx, x, y, r, color) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const rr = i % 2 ? r * 0.45 : r;
      const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawCoin(ctx, b, t) {
    const cx = b.gx * T + T / 2;
    const cy = b.gy * T + T / 2 + Math.sin(t * 3 + b.uid) * 3;
    const sx = Math.max(0.15, Math.abs(Math.cos(t * 2.5 + b.uid)));
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(sx, 1);
    ell(ctx, 0, 0, 13, 13);
    ctx.fillStyle = '#FFD23F';
    ctx.fill();
    stroke(ctx, 3);
    ell(ctx, 0, 0, 8.5, 8.5);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#E0A100';
    ctx.stroke();
    drawStar(ctx, 0, 0.5, 6, '#FFF2A8');
    ctx.restore();

    // Glitzer
    const s = (t * 1.3 + b.uid * 0.7) % 2;
    if (s < 0.3) {
      const k = Math.sin(s / 0.3 * Math.PI);
      ctx.save();
      ctx.globalAlpha = k;
      drawStar(ctx, cx + 10, cy - 11, 5 * k + 1, '#FFFFFF');
      ctx.restore();
    }
  }

  function drawBomb(ctx, b, t) {
    const cx = b.gx * T + T / 2, cy = b.gy * T + T / 2 + 3;

    // Lunte
    ctx.beginPath();
    ctx.moveTo(cx + 7, cy - 11);
    ctx.quadraticCurveTo(cx + 15, cy - 18, cx + 10, cy - 24);
    ctx.lineCap = 'round';
    ctx.lineWidth = 5.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#B07A3E';
    ctx.stroke();

    // Körper
    ell(ctx, cx, cy, 14, 14);
    ctx.fillStyle = '#2F2A3D';
    ctx.fill();
    stroke(ctx, 3);
    roundRect(ctx, cx + 2, cy - 17, 10, 7, 2);
    ctx.fillStyle = '#6B6680';
    ctx.fill();
    stroke(ctx, 2);
    ell(ctx, cx - 5, cy - 5, 4.5, 3, -0.6);
    ctx.fillStyle = 'rgba(255,255,255,.45)';
    ctx.fill();

    // Funke
    const f = 4 + Math.sin(t * 30) * 1.6;
    drawStar(ctx, cx + 10, cy - 25, f + 2, '#FF8A1F');
    drawStar(ctx, cx + 10, cy - 25, f * 0.6, '#FFE066');
  }

  /* ───────────── Definitionen ───────────── */

  const DEFS = {
    woodSmall: { name: 'Holzkiste',    w: 1, h: 1, rotatable: false,  kind: 'solid',  tile: TILE_WOOD,  weight: 10, draw: drawWoodBlock },
    woodLong:  { name: 'Holzbalken',   w: 3, h: 1, rotatable: 'swap', kind: 'solid',  tile: TILE_WOOD,  weight: 9,  draw: drawWoodBlock },
    spring:    { name: 'Sprungfeder',  w: 1, h: 1, rotatable: 'dir',  kind: 'spring',                   weight: 7,  draw: drawSpring },
    spikes:    { name: 'Stachelfalle', w: 1, h: 1, rotatable: 'dir',  kind: 'hazard',                   weight: 9,  draw: drawSpikes },
    saw:       { name: 'Sägeblatt',    w: 2, h: 2, rotatable: false,  kind: 'hazard',                   weight: 7,  draw: drawSaw },
    fan:       { name: 'Ventilator',   w: 1, h: 1, rotatable: 'dir',  kind: 'fan',    tile: TILE_METAL, weight: 6,  draw: drawFan },
    honey:     { name: 'Honig-Block',  w: 2, h: 1, rotatable: 'swap', kind: 'solid',  tile: TILE_HONEY, weight: 6,  draw: drawHoney },
    coin:      { name: 'Münze',        w: 1, h: 1, rotatable: false,  kind: 'coin',                     weight: 5,  draw: drawCoin },
    bomb:      { name: 'Bombe',        w: 1, h: 1, rotatable: false,  kind: 'bomb',                     weight: 5,  draw: drawBomb },
  };
  const TYPES = Object.keys(DEFS);

  /* ───────────── Logik ───────────── */

  function footprint(type, rot = 0) {
    const d = DEFS[type];
    if (!d) return { w: 1, h: 1 };
    if (d.rotatable === 'swap' && rot % 2 === 1) return { w: d.h, h: d.w };
    return { w: d.w, h: d.h };
  }

  function newState() {
    return { bounce: 0, windLen: 0, taken: new Set() };
  }

  function create(type, gx, gy, rot = 0, owner = null) {
    const d = DEFS[type];
    const r = d && d.rotatable ? ((rot % 4) + 4) % 4 : 0;
    const fp = footprint(type, r);
    return { uid: ++uidCounter, type, gx, gy, rot: r, w: fp.w, h: fp.h, owner, state: newState() };
  }

  function makeTemp(type, gx, gy, rot) {
    const d = DEFS[type];
    const r = d && d.rotatable ? ((rot % 4) + 4) % 4 : 0;
    const fp = footprint(type, r);
    return { uid: 0, type, gx, gy, rot: r, w: fp.w, h: fp.h, owner: null, state: newState() };
  }

  function cells(b) {
    const out = [];
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) out.push({ gx: b.gx + x, gy: b.gy + y });
    return out;
  }

  /**
   * Darf das Teil hier hin? isFree(gx, gy) liefert true für freie Kacheln.
   * Bomben dürfen überall im Feld gezündet werden.
   */
  function canPlace(type, gx, gy, rot, isFree, cols, rows) {
    const d = DEFS[type];
    if (!d) return false;
    if (d.kind === 'bomb') return gx >= 0 && gy >= 0 && gx < cols && gy < rows;
    const fp = footprint(type, rot);
    if (gx < 0 || gy < 0 || gx + fp.w > cols || gy + fp.h > rows) return false;
    for (let y = gy; y < gy + fp.h; y++) {
      for (let x = gx; x < gx + fp.w; x++) {
        if (!isFree(x, y)) return false;
      }
    }
    return true;
  }

  /** Durchgang 1: feste Kacheln ins Kollisionsraster schreiben. */
  function applySolid(b, world) {
    const d = DEFS[b.type];
    if (!d || !d.tile) return;
    for (const c of cells(b)) {
      if (c.gx >= 0 && c.gy >= 0 && c.gx < world.cols && c.gy < world.rows) {
        world.grid[c.gy * world.cols + c.gx] = d.tile;
      }
    }
  }

  /** Durchgang 2: Fallen, Federn, Wind und Münzen eintragen. */
  function applyEffects(b, world) {
    const d = DEFS[b.type];
    if (!d) return;
    const x = b.gx * T, y = b.gy * T;

    switch (d.kind) {
      case 'hazard': {
        if (b.type === 'spikes') {
          const r = rotLocalRect(3, 5, 34, 35, b.rot);
          world.hazards.push({ kind: 'rect', x: x + r.x, y: y + r.y, w: r.w, h: r.h, block: b });
        } else if (b.type === 'saw') {
          world.hazards.push({ kind: 'circle', cx: x + T, cy: y + T, r: 31, block: b });
        }
        for (const c of cells(b)) world.hazardCell[c.gy * world.cols + c.gx] = 1;
        break;
      }
      case 'spring':
        world.springs.push({ x: x + 4, y: y + 4, w: T - 8, h: T - 8, dir: b.rot, block: b });
        break;
      case 'fan': {
        const [dx, dy] = DIRS[b.rot];
        let n = 0;
        let cx = b.gx + dx, cy = b.gy + dy;
        while (n < 6 && cx >= 0 && cx < world.cols && cy >= 0 && cy < world.rows &&
               world.grid[cy * world.cols + cx] === TILE_EMPTY) {
          n++;
          cx += dx;
          cy += dy;
        }
        b.state.windLen = n;
        if (n > 0) {
          const x0 = Math.min(b.gx + dx, b.gx + dx * n);
          const y0 = Math.min(b.gy + dy, b.gy + dy * n);
          const ww = dx ? n : 1;
          const hh = dy ? n : 1;
          world.winds.push({ x: x0 * T, y: y0 * T, w: ww * T, h: hh * T, dx, dy, block: b });
        }
        break;
      }
      case 'coin':
        world.coins.push({ x: x + 9, y: y + 9, w: T - 18, h: T - 18, block: b });
        break;
      default:
        break;
    }
  }

  /** Welche platzierten Teile erwischt eine Bombe? */
  function bombTargets(bomb, blocks) {
    const cx = (bomb.gx + 0.5) * T, cy = (bomb.gy + 0.5) * T;
    const R = BOMB_RADIUS * T;
    return blocks.filter((b) => b !== bomb && cells(b).some((c) => {
      const dx = (c.gx + 0.5) * T - cx, dy = (c.gy + 0.5) * T - cy;
      return dx * dx + dy * dy <= R * R;
    }));
  }

  /** Animationen abklingen lassen. */
  function update(blocks, dt) {
    for (const b of blocks) {
      if (b.state.bounce > 0) b.state.bounce = Math.max(0, b.state.bounce - dt * 3.5);
    }
  }

  /** 5 zufällige Teile für die Party-Box. */
  function randomBox(rng, n = 5) {
    const total = TYPES.reduce((s, t) => s + DEFS[t].weight, 0);
    const pickOne = () => {
      let r = rng() * total;
      for (const t of TYPES) {
        r -= DEFS[t].weight;
        if (r <= 0) return t;
      }
      return TYPES[0];
    };
    const out = [];
    for (let i = 0; i < n; i++) out.push(pickOne());

    // Mindestens ein "hilfreiches" Teil
    const helpful = ['woodSmall', 'woodLong', 'spring', 'honey'];
    if (!out.some((t) => helpful.includes(t))) {
      out[Math.floor(rng() * n)] = helpful[Math.floor(rng() * helpful.length)];
    }
    // Höchstens eine Bombe
    let bombs = 0;
    for (let i = 0; i < n; i++) {
      if (out[i] === 'bomb' && ++bombs > 1) out[i] = 'woodSmall';
    }
    return out;
  }

  /* ───────────── Zeichnen (öffentlich) ───────────── */

  function draw(ctx, b, t) {
    const d = DEFS[b.type];
    if (d) d.draw(ctx, b, t, {});
  }

  function drawGhost(ctx, type, gx, gy, rot, valid, color, t) {
    const d = DEFS[type];
    if (!d) return;
    const tmp = makeTemp(type, gx, gy, rot);
    const x = gx * T, y = gy * T, w = tmp.w * T, h = tmp.h * T;

    ctx.save();
    if (d.kind === 'bomb') {
      const cx = x + T / 2, cy = y + T / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, BOMB_RADIUS * T, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,90,40,.14)';
      ctx.fill();
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -t * 30;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.globalAlpha = valid ? 0.85 : 0.5;
    d.draw(ctx, tmp, t, { ghost: true });
    ctx.globalAlpha = 1;

    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = -t * 30;
    ctx.lineWidth = 3;
    ctx.strokeStyle = valid ? color : '#FF3B5C';
    roundRect(ctx, x - 3, y - 3, w + 6, h + 6, 8);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!valid) {
      ctx.fillStyle = 'rgba(255,59,92,.28)';
      ctx.fillRect(x, y, w, h);
      ctx.beginPath();
      ctx.moveTo(x + 8, y + 8);
      ctx.lineTo(x + w - 8, y + h - 8);
      ctx.moveTo(x + w - 8, y + 8);
      ctx.lineTo(x + 8, y + h - 8);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#FF3B5C';
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Icon für die Party-Box in ein <canvas> zeichnen. */
  function drawIcon(canvas, type) {
    const ctx = canvas.getContext('2d');
    const S = canvas.width;
    ctx.clearRect(0, 0, S, S);
    const tmp = makeTemp(type, 0, 0, 0);
    const bw = tmp.w * T, bh = tmp.h * T;
    const s = Math.min(S * 0.8 / bw, S * 0.7 / bh);
    ctx.save();
    ctx.translate((S - bw * s) / 2, (S - bh * s) / 2);
    ctx.scale(s, s);
    DEFS[type].draw(ctx, tmp, 0, { icon: true });
    ctx.restore();
  }

  return {
    TILE, TILE_EMPTY, TILE_TERRAIN, TILE_WOOD, TILE_HONEY, TILE_METAL,
    BOMB_RADIUS, DIRS,
    defs: DEFS,
    types: TYPES,
    footprint, create, cells, canPlace,
    applySolid, applyEffects, bombTargets, update, randomBox,
    draw, drawGhost, drawIcon,
    roundRect, ell,
  };
})();

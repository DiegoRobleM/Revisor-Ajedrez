/*
 * Lógica de análisis sin nada de pantalla: clasificación de jugadas, fases de la partida,
 * reloj, material y estadísticas. Todo lo de aquí recibe datos y devuelve datos.
 */
import { Chess } from '../lib/chess.js';

export const CLS = {
  teoria:      { n: 'Teoría',      s: 'T',  c: '#a47148', t: 'es una jugada de teoría' },
  mejor:       { n: 'Mejor',       s: '★',  c: '#22a35a', t: 'es la mejor jugada' },
  excelente:   { n: 'Excelente',   s: '!',  c: '#5fae45', t: 'es excelente' },
  buena:       { n: 'Buena',       s: '✓',  c: '#8c9a78', t: 'es una buena jugada' },
  imprecision: { n: 'Imprecisión', s: '?!', c: '#e0ac1c', t: 'es una imprecisión', nag: '$6' },
  error:       { n: 'Error',       s: '?',  c: '#ee7d22', t: 'es un error', nag: '$2' },
  grave:       { n: 'Error grave', s: '??', c: '#dc3b34', t: 'es un error grave', nag: '$4' },
  forzada:     { n: 'Forzada',     s: '□',  c: '#8a8f98', t: 'era la única jugada legal' }
};
export const ORDER = ['teoria', 'mejor', 'excelente', 'buena', 'imprecision', 'error', 'grave', 'forzada'];
export const BAD = new Set(['imprecision', 'error', 'grave']);
export const PHASES = { apertura: 'Apertura', medio: 'Medio juego', final: 'Final' };
export const SIDE = { w: 'las blancas', b: 'las negras' };

const FIG = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
export const fig = san => san.replace(/[KQRBN]/g, m => FIG[m]);
export const epd = fen => fen.split(' ').slice(0, 4).join(' ');

// Probabilidad de ganar de las blancas (0 a 100) según la evaluación, con la fórmula de lichess.
export function winW(o) {
  if (o.mate != null) return o.mate > 0 ? 100 : o.mate < 0 ? 0 : 50;
  const cp = Math.max(-1000, Math.min(1000, o.cp || 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

// Pasa una respuesta del motor a una evaluación desde el punto de vista de las blancas.
export function evalFrom(r, fen) {
  const s = fen.split(' ')[1] === 'w' ? 1 : -1;
  const o = { depth: r.depth || 0, best: r.best ?? r.pv?.[0] ?? null, pv: r.pv || [] };
  if (r.type === 'mate') o.mate = s * r.v; else o.cp = s * (r.v || 0);
  o.w = winW(o);
  return o;
}

// Evaluación fija para posiciones terminadas (mate o tablas), o null si la partida sigue.
export function finalEval(fen) {
  const ch = new Chess(fen);
  if (ch.isCheckmate()) return { over: 'mate', w: ch.turn() === 'w' ? 0 : 100, pv: [] };
  if (ch.isStalemate() || ch.isInsufficientMaterial()) return { over: 'tablas', cp: 0, w: 50, pv: [] };
  return null;
}

// a y b: evaluación antes y después de la jugada p. best: la jugada que prefería el motor.
export function classifyMove(a, b, p, best) {
  const gain = p.color === 'w' ? b.w - a.w : a.w - b.w;
  const loss = Math.max(0, -gain);
  let k;
  if (p.legal === 1) k = 'forzada';
  else if (best === p.uci || gain >= 0) k = 'mejor';
  else k = loss < 2 ? 'excelente' : loss < 5 ? 'buena' : loss < 10 ? 'imprecision' : loss < 20 ? 'error' : 'grave';
  const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
  return { k, loss, acc };
}

/* ---------- Fases ---------- */
// Final: quedan 6 piezas o menos sin contar reyes ni peones. Apertura: hasta la jugada 12.
export function phaseOf(fen) {
  const [board, , , , , full] = fen.split(' ');
  const pieces = (board.match(/[nbrqNBRQ]/g) || []).length;
  if (pieces <= 6) return 'final';
  return +full <= 12 ? 'apertura' : 'medio';
}

/* ---------- Libro de aperturas ---------- */
// Cuántas jugadas seguidas desde el inicio están en el libro de aperturas.
export function bookDepth(game, book) {
  if (!book || game.fens[0].split(' ')[0] !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') return 0;
  let n = 0;
  while (n < game.plies.length && book.has(epd(game.fens[n + 1]))) n++;
  return n;
}
// La apertura con nombre más profunda a la que llegó la partida.
export function openingOf(game, book) {
  if (!book) return null;
  for (let i = game.fens.length - 1; i >= 0; i--) {
    const v = book.names.get(epd(game.fens[i]));
    if (v) { const [eco, name] = v.split('|'); return { eco, name, ply: i }; }
  }
  return null;
}

/* ---------- Revisión completa ---------- */
// Si en la partida se jugó la jugada que el motor esperaba, la posición vale lo mismo que la
// siguiente, que se analizó una jugada más adelante. Así se corrigen combinaciones que el
// motor no alcanzaba a ver completas.
function shiftBack(game, o, i) {
  const stm1 = game.fens[i + 1].split(' ')[1], stm0 = stm1 === 'w' ? 'b' : 'w';
  if (o.over === 'mate' || o.mate != null) {
    const winner = o.over === 'mate' ? stm0 : (o.mate > 0 ? 'w' : 'b');
    const plies = o.over === 'mate' ? 0 : (winner === stm1 ? 2 * Math.abs(o.mate) - 1 : 2 * Math.abs(o.mate));
    const n = Math.ceil((plies + 1) / 2);
    return { mate: winner === 'w' ? n : -n, w: winner === 'w' ? 100 : 0 };
  }
  return { cp: o.cp || 0, w: o.w };
}

// E: evaluación de cada posición analizada. Devuelve F (evaluación refinada) y C (clasificación).
export function review(game, E, bookN = 0) {
  const n = E.length, F = [], C = [];
  for (let i = n - 1; i >= 0; i--) {
    if (i < n - 1 && E[i].best && E[i].best === game.plies[i].uci) {
      F[i] = { ...shiftBack(game, F[i + 1], i), via: F[i + 1].via ?? i + 1 };
    } else F[i] = { ...E[i] };
  }
  for (let i = 1; i < n; i++) {
    const p = game.plies[i - 1];
    const c = classifyMove(F[i - 1], F[i], p, E[i - 1].best);
    if (i <= bookN && c.k !== 'forzada') c.k = 'teoria';
    c.phase = phaseOf(game.fens[i - 1]);
    C[i] = c;
  }
  return { F, C };
}

/* ---------- Reloj ---------- */
// Lee [%clk h:mm:ss] de los comentarios del PGN.
export function parseClock(comment) {
  const m = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/.exec(comment || '');
  return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : null;
}
// Completa p.spent (segundos usados) en cada jugada. Devuelve el ritmo o null si no hay reloj.
export function clockInfo(game) {
  const tc = /^(\d+)(?:\+(\d+))?$/.exec(game.headers.TimeControl || '');
  const base = tc ? +tc[1] : null, inc = tc ? +(tc[2] || 0) : 0;
  const last = { w: base, b: base };
  let any = false;
  for (const p of game.plies) {
    if (p.clk == null) continue;
    any = true;
    if (last[p.color] != null) p.spent = Math.max(0, last[p.color] - p.clk + inc);
    last[p.color] = p.clk;
  }
  if (!any) return null;
  return { base, inc, low: base ? Math.max(10, base * 0.1) : 30 };
}
export function fmtTime(s) {
  if (s == null) return '';
  if (s < 10) return s.toFixed(1).replace('.0', '') + ' s';
  if (s < 60) return Math.round(s) + ' s';
  const m = Math.floor(s / 60), r = Math.round(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/* ---------- Estadísticas de un bando ---------- */
export function sideStats(game, C, color, clock) {
  const s = { n: 0, sum: 0, cnt: {}, ph: {}, bad: 0, grave: 0, pressureBad: 0, fastBad: 0, spent: 0, spentN: 0 };
  for (const k in PHASES) s.ph[k] = { n: 0, sum: 0, bad: 0 };
  for (let i = 1; i < C.length; i++) {
    const c = C[i], p = game.plies[i - 1];
    if (!c || p.color !== color) continue;
    s.cnt[c.k] = (s.cnt[c.k] || 0) + 1;
    if (c.k !== 'teoria') {
      s.n++; s.sum += c.acc;
      const ph = s.ph[c.phase]; ph.n++; ph.sum += c.acc;
      if (BAD.has(c.k)) ph.bad++;
    }
    if (BAD.has(c.k)) {
      s.bad++;
      if (c.k === 'grave') s.grave++;
      const low = clock && p.clk != null && p.clk < clock.low;
      if (low) s.pressureBad++;
      else if (p.spent != null && p.spent < 3) s.fastBad++;
    }
    if (p.spent != null) { s.spent += p.spent; s.spentN++; }
  }
  s.acc = s.n ? s.sum / s.n : null;
  for (const k in s.ph) s.ph[k].acc = s.ph[k].n ? s.ph[k].sum / s.ph[k].n : null;
  s.avgSpent = s.spentN ? s.spent / s.spentN : null;
  return s;
}

/* ---------- Material: para explicar los errores en palabras ---------- */
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const NAMES = { p: ['un peón', 'peones'], n: ['un caballo', 'caballos'], b: ['un alfil', 'alfiles'], r: ['una torre', 'torres'], q: ['la dama', 'damas'] };
const NUM = ['', '', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho'];

function counts(fen) {
  const c = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const ch of fen.split(' ')[0]) {
    const l = ch.toLowerCase();
    if (VAL[l] != null) c[ch === l ? 'b' : 'w'][l]++;
  }
  return c;
}
// Juega una línea de jugadas UCI desde fen y devuelve la posición final y las jugadas.
export function playLine(fen, ucis, max = 10) {
  const c = new Chess(fen), moves = [];
  for (const u of ucis.slice(0, max)) {
    try { moves.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] })); }
    catch (e) { break; }
  }
  return { fen: c.fen(), moves };
}
function materialChange(fenA, fenB, color) {
  const a = counts(fenA), b = counts(fenB), opp = color === 'w' ? 'b' : 'w';
  const lostMine = {}, lostTheirs = {};
  let net = 0;
  for (const t in VAL) {
    const dm = a[color][t] - b[color][t], dt = a[opp][t] - b[opp][t];
    if (dm > 0) lostMine[t] = dm;
    if (dt > 0) lostTheirs[t] = dt;
    net += (dt - dm) * VAL[t];
  }
  return { net, lostMine, lostTheirs };
}
function pieceList(o) {
  const parts = Object.entries(o).sort((x, y) => VAL[y[0]] - VAL[x[0]])
    .map(([t, n]) => n === 1 ? NAMES[t][0] : `${NUM[n] || n} ${NAMES[t][1]}`);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' y ' + parts.at(-1) : (parts[0] || '');
}
function phrase(mc, past) {
  const lose = past ? 'perdían' : 'pierden', win = past ? 'ganaban' : 'ganan';
  const mine = pieceList(mc.lostMine), theirs = pieceList(mc.lostTheirs);
  const exchange = (x, y) => x.r === 1 && Object.keys(x).length === 1 && (y.n || y.b);
  if (mc.net < 0) {
    if (exchange(mc.lostMine, mc.lostTheirs) && mc.net >= -3) return `${lose} la calidad`;
    return `${lose} ${mine}` + (theirs ? ` a cambio de ${theirs}` : '');
  }
  if (exchange(mc.lostTheirs, mc.lostMine) && mc.net <= 3) return `${win} la calidad`;
  return `${win} ${theirs}` + (mine ? ` a cambio de ${mine}` : '');
}
// Escribe una lista de jugadas con su numeración.
function lineText(fen, moves) {
  let [n, turn] = [+fen.split(' ')[5], fen.split(' ')[1]], out = '';
  moves.forEach((m, j) => {
    out += (turn === 'w' ? `${n}. ` : (j === 0 ? `${n}… ` : '')) + fig(m.san) + ' ';
    if (turn === 'b') n++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  return out.trim();
}
// Sigue la línea hasta que el material se estabiliza (no cambia durante una jugada completa),
// para no cortar a mitad de un cambio de piezas.
function settle(fenBefore, fenStart, line, color) {
  const fens = [fenStart, ...line.moves.map(m => m.after)];
  const nets = fens.map(f => materialChange(fenBefore, f, color).net);
  for (let k = 1; k < fens.length; k++) {
    if (nets[k] === (nets[k + 1] ?? nets[k]) && nets[k] === (nets[k + 2] ?? nets[k])) {
      return { moves: line.moves.slice(0, k), mc: materialChange(fenBefore, fens[k], color) };
    }
  }
  return { moves: [], mc: materialChange(fenBefore, fenStart, color) };
}

/**
 * Explica una imprecisión o error mirando el material:
 * qué se pierde con la respuesta del motor y qué se ganaba con la mejor jugada.
 */
export function explain(fenBefore, fenAfter, p, pvAfter, pvBest, cls) {
  if (!BAD.has(cls.k)) return '';
  const who = SIDE[p.color], parts = [];
  const r = settle(fenBefore, fenAfter, playLine(fenAfter, pvAfter, 14), p.color);
  if (r.mc.net <= -1 && r.moves.length) parts.push(`Después de ${lineText(fenAfter, r.moves)}, ${who} ${phrase(r.mc, false)}.`);
  const g = settle(fenBefore, fenBefore, playLine(fenBefore, pvBest, 14), p.color);
  if (g.mc.net >= 1 && g.mc.net > r.mc.net && g.moves.length) parts.push(`Con ${fig(g.moves[0].san)} ${who} ${phrase(g.mc, true)}.`);
  if (!parts.length) parts.push('No se pierde material: la jugada empeora la posición.');
  return parts.join(' ');
}

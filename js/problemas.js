/*
 * Sección Problemas: ejercicios de táctica de la base abierta de lichess.
 *
 * Se piden de a uno a la API pública de lichess (sin cuenta). Si no hay conexión, se usan
 * los ejercicios de las lecciones como respaldo. Tu nivel se calcula aquí mismo con la
 * fórmula de Elo y se guarda en este navegador.
 */
import { Chess } from '../lib/chess.js';
import { PuzzleBoard } from './puzzle.js';
import { LESSONS } from './lecciones.js';

const THEMES = [
  ['mix', 'Mezcla de temas'], ['mateIn1', 'Mate en 1'], ['mateIn2', 'Mate en 2'], ['mateIn3', 'Mate en 3'],
  ['fork', 'Tenedor'], ['pin', 'Clavada'], ['skewer', 'Ensartada'], ['discoveredAttack', 'Ataque a la descubierta'],
  ['hangingPiece', 'Pieza colgada'], ['backRankMate', 'Mate en la última fila'], ['sacrifice', 'Sacrificio'],
  ['deflection', 'Desviación'], ['trappedPiece', 'Pieza atrapada'], ['opening', 'Apertura'],
  ['middlegame', 'Medio juego'], ['endgame', 'Final'], ['pawnEndgame', 'Final de peones']
];
// Nombres en español de los temas que lichess pone a cada problema.
const NAMES = Object.fromEntries([...THEMES, ['mate', 'Mate'], ['mateIn4', 'Mate en 4'], ['mateIn5', 'Mate en 5 o más'],
  ['advantage', 'Ventaja'], ['crushing', 'Ventaja decisiva'], ['equality', 'Igualar'], ['short', 'Corto'], ['long', 'Largo'],
  ['veryLong', 'Muy largo'], ['oneMove', 'Una jugada'], ['attraction', 'Atracción'], ['doubleCheck', 'Jaque doble'],
  ['promotion', 'Coronación'], ['advancedPawn', 'Peón avanzado'], ['kingsideAttack', 'Ataque al enroque'],
  ['queensideAttack', 'Ataque en el flanco de dama'], ['quietMove', 'Jugada tranquila'], ['defensiveMove', 'Jugada defensiva'],
  ['zugzwang', 'Zugzwang'], ['xRayAttack', 'Rayos X'], ['interference', 'Interferencia'], ['intermezzo', 'Jugada intermedia'],
  ['smotheredMate', 'Mate de la coz'], ['clearance', 'Despeje'], ['capturingDefender', 'Capturar al defensor'],
  ['exposedKing', 'Rey expuesto'], ['rookEndgame', 'Final de torres'], ['pawnEndgame', 'Final de peones'],
  ['queenEndgame', 'Final de damas'], ['bishopEndgame', 'Final de alfiles'], ['knightEndgame', 'Final de caballos'],
  ['queenRookEndgame', 'Final de dama y torre'], ['master', 'Partida de maestros'], ['enPassant', 'Captura al paso'],
  ['castling', 'Enroque'], ['underPromotion', 'Subpromoción'], ['arabianMate', 'Mate árabe'], ['anastasiaMate', 'Mate de Anastasia'],
  ['bodenMate', 'Mate de Boden'], ['hookMate', 'Mate del gancho'], ['dovetailMate', 'Mate de la cola de golondrina']]);
const DIFF = [['easiest', 'Muy fácil'], ['easier', 'Fácil'], ['normal', 'Normal'], ['harder', 'Difícil'], ['hardest', 'Muy difícil']];
const uciMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export function initProblemas({ $, esc, save, read }) {
  $('pzTheme').innerHTML = THEMES.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  $('pzDiff').innerHTML = DIFF.map(([k, n]) => `<option value="${k}"${k === 'normal' ? ' selected' : ''}>${n}</option>`).join('');
  $('pzTheme').value = THEMES.some(t => t[0] === read('pzTheme')) ? read('pzTheme') : 'mix';
  $('pzDiff').value = DIFF.some(t => t[0] === read('pzDiff')) ? read('pzDiff') : 'normal';

  let stats = { rating: 1200, streak: 0, best: 0, solved: 0, tried: 0 };
  try { stats = { ...stats, ...JSON.parse(read('pzStats') || '{}') }; } catch (e) {}
  const local = LESSONS.flatMap(l => l.exercises.filter(e => e.san).map(e => ({ ...e, themes: [], lesson: l.title, source: 'local' })));
  let cur = null, ended = false, delta = null, localIdx = Math.floor(Math.random() * local.length), loading = false;

  const pb = new PuzzleBoard($('pzBoard'), { onChange: render });

  // Arma la posición del problema a partir de la partida que entrega lichess.
  async function fromLichess(daily) {
    const url = daily ? 'https://lichess.org/api/puzzle/daily'
      : `https://lichess.org/api/puzzle/next?angle=${encodeURIComponent($('pzTheme').value)}&difficulty=${$('pzDiff').value}`;
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error('http ' + r.status);
    const d = await r.json(), sol = d.puzzle.solution;
    const c = new Chess();
    for (const san of d.game.pgn.trim().split(/\s+/).filter(t => !/^\d+\.+$/.test(t))) c.move(san);
    const fits = () => { try { new Chess(c.fen()).move(uciMove(sol[0])); return true; } catch (e) { return false; } };
    if (!fits()) { c.undo(); if (!fits()) throw new Error('posición'); }
    const last = c.history({ verbose: true }).at(-1);
    return {
      fen: c.fen(), moves: sol, lastMove: last ? [last.from, last.to] : undefined,
      rating: d.puzzle.rating, themes: d.puzzle.themes || [], url: `https://lichess.org/training/${d.puzzle.id}`, source: 'lichess', daily
    };
  }

  async function next(daily = false) {
    if (loading) return;
    loading = true;
    $('pzb').innerHTML = '<p class="muted">Buscando un problema en lichess…</p>';
    $('pzf').innerHTML = '';
    let p;
    try { p = await fromLichess(daily); }
    catch (e) {
      p = { ...local[localIdx++ % local.length], note: 'No se pudo conectar con lichess, así que este problema viene de las lecciones de la página.' };
    }
    loading = false;
    cur = p; ended = false; delta = null;
    pb.load(p);
  }

  // Al terminar: racha, contador y nivel (Elo con K = 24 contra el nivel del problema).
  function end() {
    ended = true;
    const win = pb.status === 'solved' && !pb.mistakes && !pb.hinted && !pb.shown;
    stats.tried++;
    if (win) { stats.solved++; stats.streak++; stats.best = Math.max(stats.best, stats.streak); }
    else stats.streak = 0;
    if (cur.rating) {
      const exp = 1 / (1 + 10 ** ((cur.rating - stats.rating) / 400));
      delta = Math.round(24 * ((win ? 1 : 0) - exp));
      stats.rating += delta;
    }
    save('pzStats', JSON.stringify(stats));
  }

  function render() {
    if (!cur) return;
    if (pb.ended && !ended) end();
    $('pzTurn').textContent = `Juegan ${pb.sideName}`;
    let h = `<div class="vhead"><h2>${cur.daily ? 'Problema del día' : 'Problema'}</h2>` +
      (cur.rating ? `<span class="muted">nivel ${cur.rating}</span>` : cur.lesson ? `<span class="muted">de la lección «${esc(cur.lesson)}»</span>` : '') + '</div>';
    if (cur.note) h += `<p class="muted small">${esc(cur.note)}</p>`;
    if (pb.status === 'play' && !pb.msg) h += `<p>Encuentra la mejor jugada para <b>${pb.sideName}</b>.</p>`;
    if (pb.msg) h += `<p class="tmsg ${pb.status === 'wrong' ? 'bad' : pb.ended && !pb.shown ? 'good' : ''}">${esc(pb.msg)}</p>`;
    if (pb.hinted && pb.status === 'play') h += '<p class="muted">Pista: hay que mover la pieza marcada.</p>';
    if (ended) {
      if (delta != null) h += `<p>Tu nivel: <b>${stats.rating}</b> <span class="${delta >= 0 ? 'up' : 'down'}">(${delta >= 0 ? '+' : ''}${delta})</span></p>`;
      const th = cur.themes.map(t => NAMES[t]).filter(Boolean);
      if (th.length) h += `<p class="muted">Temas: ${esc(th.join(', '))}</p>`;
      if (cur.url) h += `<p><a href="${esc(cur.url)}" target="_blank" rel="noopener">Ver este problema en lichess</a></p>`;
      if (cur.after) h += `<p>${esc(cur.after)}</p>`;
    }
    $('pzb').innerHTML = h;
    $('pzf').innerHTML = ended
      ? '<button type="button" class="go" data-a="next">Siguiente problema</button>'
      : `<button type="button" data-a="hint"${pb.status === 'play' ? '' : ' disabled'}>Pista</button><button type="button" data-a="show">Ver solución</button><button type="button" data-a="next">Saltar</button>`;
    $('pzStats').innerHTML = `<div><b>${stats.rating}</b><span>tu nivel</span></div><div><b>${stats.streak}</b><span>racha (mejor ${stats.best})</span></div><div><b>${stats.solved}</b><span>resueltos a la primera de ${stats.tried}</span></div>`;
  }

  $('pzf').addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'hint') pb.hint();
    else if (a === 'show') pb.showSolution();
    else if (a === 'next') { if (cur && !ended && (pb.k > 0 || pb.mistakes)) { pb.shown = true; end(); } next(); }
  });
  $('pzDaily').addEventListener('click', () => next(true));
  $('pzTheme').addEventListener('change', e => { save('pzTheme', e.target.value); next(); });
  $('pzDiff').addEventListener('change', e => { save('pzDiff', e.target.value); next(); });

  next();
  return {
    board: pb,
    setTheme(t) { if (THEMES.some(x => x[0] === t) && $('pzTheme').value !== t) { $('pzTheme').value = t; next(); } }
  };
}

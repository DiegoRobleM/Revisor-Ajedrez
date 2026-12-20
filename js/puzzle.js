/*
 * Tablero de ejercicios: lo usan Problemas y Aprender.
 *
 * Recibe una posición y su solución: una lista de jugadas que alternan las tuyas y las
 * del rival (las del rival se juegan solas). En la última jugada vale cualquier mate.
 * Con mode 'engine' no hay solución fija: la función judge decide si la jugada sirve.
 *
 * Estados (status): 'play' te toca mover, 'reply' juega el rival, 'wrong' jugada incorrecta
 * (se deshace sola), 'thinking' el motor revisa tu jugada, 'showing' se muestra la solución,
 * 'solved' resuelto, 'shown' terminado viendo la solución.
 */
import { Chess } from '../lib/chess.js';
import { Chessground } from '../lib/chessground.min.js';
import { fig } from './analisis.js';

const uciMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const mark = (color, sym) => `<g transform="translate(82 18)"><circle r="18" fill="${color}" stroke="#fff" stroke-width="4"/><text y="8" text-anchor="middle" font-size="22" font-weight="800" font-family="Arial,Helvetica,sans-serif" fill="#fff">${sym}</text></g>`;

export class PuzzleBoard {
  constructor(el, { onChange, judge, bestFor } = {}) {
    this.onChange = onChange || (() => {});
    this.judge = judge;        // async (fenAntes, jugada, accept) → { ok, text, best }
    this.bestFor = bestFor;    // async (fen) → mejor jugada UCI, para pistas en modo 'engine'
    this.token = 0;            // cambia con cada ejercicio, para ignorar respuestas viejas
    this.cg = Chessground(el, {
      coordinates: true,
      animation: { enabled: true, duration: 200 },
      highlight: { lastMove: true, check: true },
      movable: { free: false, showDests: true, events: { after: (o, d) => this.userMove(o, d) } },
      draggable: { enabled: true, showGhost: true },
      premovable: { enabled: false },
      drawable: { enabled: false, visible: true }
    });
    const ro = new ResizeObserver(() => { if (el.clientWidth) this.cg.redrawAll(); });   // oculto mide 0
    ro.observe(el);
  }

  // p: { fen, moves?: [uci], san?: [san], mode?: 'engine', accept?, lastMove? }
  load(p) {
    let moves = p.moves;
    if (!moves && p.san) { const t = new Chess(p.fen); moves = p.san.map(s => t.move(s).lan); }
    this.p = { ...p, moves: moves || [] };
    this.ch = new Chess(p.fen);
    this.side = this.ch.turn();
    Object.assign(this, { k: 0, status: 'play', msg: '', mistakes: 0, hinted: false, shown: false, engineBest: null, last: p.lastMove, shapes: [] });
    this.token++;
    this.sync();
    this.onChange(this);
  }

  get sideName() { return this.side === 'w' ? 'las blancas' : 'las negras'; }
  get ended() { return this.status === 'solved' || this.status === 'shown'; }

  sync() {
    const ch = this.ch, turn = ch.turn() === 'w' ? 'white' : 'black';
    const can = this.status === 'play' && ch.turn() === this.side && !ch.isGameOver();
    const dests = new Map();
    if (can) for (const m of ch.moves({ verbose: true })) {
      if (!dests.has(m.from)) dests.set(m.from, []);
      dests.get(m.from).push(m.to);
    }
    this.cg.set({
      fen: ch.fen(), orientation: this.side === 'w' ? 'white' : 'black', turnColor: turn,
      lastMove: this.last, check: ch.inCheck() ? turn : false,
      movable: { color: can ? turn : undefined, dests }
    });
    this.cg.setAutoShapes(this.shapes);
  }

  update(changes) { Object.assign(this, changes); this.sync(); this.onChange(this); }

  async userMove(orig, dest) {
    if (this.status !== 'play') { this.sync(); return; }
    const exp = this.p.moves[this.k], pc = this.ch.get(orig);
    let promotion;
    if (pc?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) promotion = exp?.startsWith(orig + dest) && exp[4] ? exp[4] : 'q';
    const prevLast = this.last;
    let m;
    try { m = this.ch.move({ from: orig, to: dest, promotion }); }
    catch (e) { this.sync(); return; }
    this.last = [m.from, m.to];
    if (this.p.mode === 'engine') return this.judgeMove(m, prevLast);
    if (m.lan === exp || this.ch.isCheckmate()) {
      this.k++;
      if (this.ch.isCheckmate() || this.k >= this.p.moves.length) return this.finish('¡Resuelto!');
      this.update({ status: 'reply', msg: `${fig(m.san)} es correcto. Sigue.`, shapes: [{ orig: m.to, customSvg: { html: mark('#22a35a', '✓') } }] });
      const tk = this.token;
      await sleep(550);
      if (this.token === tk) this.reply();
    } else this.wrong(m, prevLast, `${fig(m.san)} no es la solución. Intenta otra vez.`);
  }

  wrong(m, prevLast, msg) {
    this.mistakes++;
    this.prevLast = prevLast;
    this.update({ status: 'wrong', msg, shapes: [{ orig: m.to, customSvg: { html: mark('#dc3b34', '✗') } }] });
    const tk = this.token;
    setTimeout(() => { if (this.token === tk && this.status === 'wrong') this.undoWrong(); }, 1100);
  }
  undoWrong() {
    this.ch.undo();
    this.update({ last: this.prevLast, shapes: [], status: 'play' });
  }

  reply() {
    const m = this.ch.move(uciMove(this.p.moves[this.k]));
    this.k++;
    this.update({ last: [m.from, m.to], shapes: [], status: 'play' });
  }

  finish(msg) {
    const to = this.last?.[1];
    this.update({ status: 'solved', msg, shapes: to ? [{ orig: to, customSvg: { html: mark('#22a35a', '✓') } }] : [] });
  }

  async judgeMove(m, prevLast) {
    this.update({ status: 'thinking', msg: `Revisando ${fig(m.san)}…`, shapes: [] });
    const tk = this.token;
    let r = null;
    try { r = await this.judge(m.before, m, this.p.accept); } catch (e) { r = null; }
    if (this.token !== tk) return;
    if (!r) { this.ch.undo(); this.update({ last: prevLast, status: 'play', msg: 'No se pudo revisar la jugada.' }); return; }
    this.engineBest = r.best;
    if (r.ok) this.finish(`${fig(m.san)} ${r.text}`);
    else this.wrong(m, prevLast, `${fig(m.san)} ${r.text} Intenta otra vez.`);
  }

  async hint() {
    if (this.status !== 'play') return;
    let u = this.p.moves[this.k];
    if (!u && this.p.mode === 'engine' && this.bestFor) {
      const tk = this.token;
      u = await this.bestFor(this.ch.fen());
      if (this.token !== tk || this.status !== 'play') return;
    }
    if (u) this.update({ hinted: true, shapes: [{ orig: u.slice(0, 2), brush: 'green' }] });
  }

  async showSolution() {
    if (this.ended || this.status === 'showing' || this.status === 'thinking') return;
    if (this.status === 'wrong') this.undoWrong();
    const tk = this.token;
    this.update({ shown: true, status: 'showing', msg: 'Mostrando la solución…', shapes: [] });
    if (this.p.mode === 'engine') {
      const u = await this.bestFor?.(this.ch.fen());
      if (this.token !== tk) return;
      const san = u ? new Chess(this.ch.fen()).move(uciMove(u)).san : '';
      this.update({ status: 'shown', msg: san ? `Una buena jugada es ${fig(san)}.` : 'No se pudo calcular la solución.', shapes: u ? [{ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'green' }] : [] });
      return;
    }
    while (this.k < this.p.moves.length) {
      const u = this.p.moves[this.k];
      this.update({ shapes: [{ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'green' }] });
      await sleep(800);
      if (this.token !== tk) return;
      const m = this.ch.move(uciMove(u));
      this.k++;
      this.update({ last: [m.from, m.to], shapes: [] });
      await sleep(450);
      if (this.token !== tk) return;
    }
    this.update({ status: 'shown', msg: 'Esa era la solución.' });
  }
}

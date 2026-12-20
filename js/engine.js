/*
 * Stockfish en un Web Worker.
 *
 * Se habla con el motor por el protocolo UCI: se le envían textos como
 * "position fen ..." y "go depth 15", y responde con líneas "info ..." y "bestmove ...".
 *
 * Varias partes de la página usan el mismo motor (la partida, las variantes, las mejores
 * jugadas, el entrenamiento y el resumen de varias partidas), así que los análisis se
 * ponen en una fila y se hacen de a uno.
 */
export class Engine {
  constructor(name) {
    this.name = name;
    this.fns = new Set();          // funciones que escuchan cada línea del motor
    this.w = null;                 // el Web Worker
    this.q = Promise.resolve();    // fila de trabajos
    this.tag = null;               // quién pidió el análisis que está corriendo
  }

  init(make) {
    this.w = make();
    this.w.onmessage = e => {
      const line = typeof e.data === 'string' ? e.data : '';
      for (const f of [...this.fns]) f(line);
    };
    const failed = new Promise((_, rej) => { this.w.onerror = () => rej(new Error('worker')); });
    const ok = (async () => {
      this.send('uci');
      await this.wait(l => l === 'uciok', 90000);
      this.send('setoption name Hash value 32');
      this.send('isready');
      await this.wait(l => l === 'readyok', 30000);
    })();
    return Promise.race([ok, failed]);
  }

  send(cmd) { this.w.postMessage(cmd); }

  wait(pred, ms) {
    return new Promise((res, rej) => {
      const f = l => { if (pred(l)) { this.fns.delete(f); clearTimeout(t); res(l); } };
      const t = setTimeout(() => { this.fns.delete(f); rej(new Error('timeout')); }, ms);
      this.fns.add(f);
    });
  }

  /**
   * Analiza una posición. Devuelve la mejor línea (depth, type 'cp' o 'mate', v, pv),
   * la mejor jugada (best) y, si multipv > 1, todas las líneas en `lines`.
   * La puntuación viene desde el punto de vista del bando que mueve.
   */
  go(fen, { depth, ms, tag, multipv = 1 }) {
    const run = () => new Promise(res => {
      this.tag = tag;
      const lines = [];
      const f = l => {
        if (l.startsWith('info ') && l.includes(' pv ') && !/bound/.test(l)) {
          const m = / score (cp|mate) (-?\d+)/.exec(l);
          if (!m) return;
          const k = +(/ multipv (\d+)/.exec(l) || [0, 1])[1];
          lines[k - 1] = {
            depth: +(/ depth (\d+)/.exec(l) || [0, 0])[1],
            type: m[1], v: +m[2],
            pv: l.split(' pv ')[1].trim().split(/\s+/)
          };
        } else if (l.startsWith('bestmove')) {
          this.fns.delete(f);
          this.tag = null;
          const bm = l.split(/\s+/)[1];
          res({ ...(lines[0] || {}), lines: lines.filter(Boolean), best: bm && bm !== '(none)' ? bm : null });
        }
      };
      this.fns.add(f);
      this.send('setoption name MultiPV value ' + multipv);
      this.send('position fen ' + fen);
      this.send(`go depth ${depth} movetime ${ms}`);
    });
    const job = this.q.then(run);
    this.q = job.catch(() => {});
    return job;
  }

  // Corta el análisis en curso solo si lo pidió `tag`.
  stop(tag) { if (this.w && this.tag === tag) this.send('stop'); }

  kill() { try { this.w?.terminate(); } catch (e) {} this.fns.clear(); }
}

// Prueba cada versión del motor en orden y devuelve la primera que arranca.
export async function startEngine(list) {
  let last;
  for (const src of list.filter(x => x.ok())) {
    const e = new Engine(src.name);
    try { await e.init(src.make); return e; }
    catch (err) { last = err; e.kill(); }
  }
  throw last || new Error('motor');
}

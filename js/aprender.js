/*
 * Sección Aprender: lecciones cortas con ejercicios en el tablero.
 * El contenido está en lecciones.js y ejercicios.js; aquí se muestra y se guarda el avance:
 * qué ejercicios resolviste (sin ver la solución) en cada lección.
 */
import { PuzzleBoard } from './puzzle.js';
import { LESSONS } from './lecciones.js';

export function initAprender({ $, esc, save, read, judge, bestFor, practice }) {
  let solved = new Set();
  try { solved = new Set(JSON.parse(read('learnedEx') || '[]')); } catch (e) {}
  let L = null, k = 0;
  const pb = new PuzzleBoard($('lnBoard'), { onChange: renderEx, judge, bestFor });
  const key = (l, i) => `${l.id}:${i}`;
  const count = l => l.exercises.filter((e, i) => solved.has(key(l, i))).length;
  const total = LESSONS.reduce((s, l) => s + l.exercises.length, 0);

  function renderList() {
    $('lessons').innerHTML = LESSONS.map((l, i) => {
      const n = count(l), all = l.exercises.length, done = n === all;
      return `<button type="button" class="lcard${done ? ' done' : ''}" data-l="${i}">` +
        `<span class="lnum">${done ? '✓' : i + 1}</span><b>${esc(l.title)}</b><span>${esc(l.summary)}</span>` +
        `<small>${n} de ${all} ejercicios resueltos</small><span class="lbar"><i style="width:${(n / all * 100).toFixed(0)}%"></i></span></button>`;
    }).join('');
    const n = LESSONS.reduce((s, l) => s + count(l), 0);
    $('lnProgress').textContent = `Llevas ${n} de ${total} ejercicios resueltos`;
  }

  function open(i) {
    L = LESSONS[i];
    const first = L.exercises.findIndex((e, j) => !solved.has(key(L, j)));
    $('lessonList').hidden = true; $('lesson').hidden = false;
    $('lnTitle').textContent = L.title;
    $('lnBody').innerHTML = L.body.map(p => `<p>${p}</p>`).join('');   // texto propio de lecciones.js
    $('lnPractice').hidden = !L.practice;
    go(first < 0 ? 0 : first);
    $('lesson').scrollIntoView({ block: 'start' });
  }
  function go(i) { k = i; pb.load(L.exercises[k]); }
  function back() { $('lesson').hidden = true; $('lessonList').hidden = false; renderList(); }

  function renderNav() {
    $('lnNav').innerHTML = L.exercises.map((e, i) =>
      `<button type="button" data-x="${i}" class="${solved.has(key(L, i)) ? 'ok' : ''}${i === k ? ' cur' : ''}" aria-label="Ejercicio ${i + 1}${solved.has(key(L, i)) ? ', resuelto' : ''}">${i + 1}</button>`).join('');
    $('lnCount').textContent = `${count(L)} de ${L.exercises.length} resueltos`;
  }

  function renderEx() {
    if (!L) return;
    const ex = L.exercises[k];
    if (pb.status === 'solved' && !pb.shown && !solved.has(key(L, k))) { solved.add(key(L, k)); save('learnedEx', JSON.stringify([...solved])); }
    const next = L.exercises.findIndex((e, j) => j > k && !solved.has(key(L, j)));
    const allDone = count(L) === L.exercises.length;
    $('lnTurn').textContent = `Juegan ${pb.sideName}`;
    let h = `<div class="vhead"><h2>Ejercicio ${k + 1} de ${L.exercises.length}</h2></div><p>${esc(ex.prompt)}</p>`;
    if (pb.msg) h += `<p class="tmsg ${pb.status === 'wrong' ? 'bad' : pb.ended && !pb.shown ? 'good' : ''}">${esc(pb.msg)}</p>`;
    if (pb.hinted && pb.status === 'play') h += '<p class="muted">Pista: hay que mover la pieza marcada.</p>';
    if (pb.ended) h += `<p class="ex">${esc(ex.after)}</p>`;
    if (pb.ended && allDone) h += '<p><b>¡Resolviste todos los ejercicios de esta lección!</b></p>';
    $('lnb').innerHTML = h;
    const nextBtn = next >= 0 ? `<button type="button" class="go" data-a="next" data-to="${next}">Siguiente ejercicio</button>`
      : k + 1 < L.exercises.length ? `<button type="button" class="go" data-a="next" data-to="${k + 1}">Siguiente ejercicio</button>`
      : '<button type="button" class="go" data-a="list">Volver a las lecciones</button>';
    $('lnf').innerHTML = pb.ended ? nextBtn + '<button type="button" data-a="again">Repetir</button>'
      : `<button type="button" data-a="hint"${pb.status === 'play' ? '' : ' disabled'}>Pista</button><button type="button" data-a="show">Ver solución</button>` +
        (k + 1 < L.exercises.length ? `<button type="button" data-a="next" data-to="${k + 1}">Saltar</button>` : '');
    renderNav();
  }

  $('lessons').addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (b) open(+b.dataset.l); });
  $('lnBack').addEventListener('click', back);
  $('lnNav').addEventListener('click', e => { const b = e.target.closest('[data-x]'); if (b) go(+b.dataset.x); });
  $('lnPractice').addEventListener('click', () => { if (L?.practice) practice(L.practice); });
  $('lnf').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'hint') pb.hint();
    else if (a === 'show') pb.showSolution();
    else if (a === 'next') go(+b.dataset.to);
    else if (a === 'again') pb.load(L.exercises[k]);
    else if (a === 'list') back();
  });

  renderList();
  return { board: pb };
}

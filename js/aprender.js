/*
 * Sección Aprender: lecciones cortas con ejercicios en el tablero.
 * El contenido está en lecciones.js; aquí solo se muestra y se guarda el avance.
 */
import { PuzzleBoard } from './puzzle.js';
import { LESSONS } from './lecciones.js';

export function initAprender({ $, esc, save, read, judge, bestFor }) {
  let done = new Set();
  try { done = new Set(JSON.parse(read('learned') || '[]')); } catch (e) {}
  let L = null, k = 0;
  const pb = new PuzzleBoard($('lnBoard'), { onChange: renderEx, judge, bestFor });

  function renderList() {
    $('lessons').innerHTML = LESSONS.map((l, i) => `<button type="button" class="lcard${done.has(l.id) ? ' done' : ''}" data-l="${i}">` +
      `<span class="lnum">${done.has(l.id) ? '✓' : i + 1}</span><b>${esc(l.title)}</b><span>${esc(l.summary)}</span>` +
      `<small>${l.exercises.length === 1 ? '1 ejercicio' : l.exercises.length + ' ejercicios'}${done.has(l.id) ? ' · completada' : ''}</small></button>`).join('');
    $('lnProgress').textContent = `${done.size} de ${LESSONS.length} lecciones completadas`;
  }

  function open(i) {
    L = LESSONS[i]; k = 0;
    $('lessonList').hidden = true; $('lesson').hidden = false;
    $('lnTitle').textContent = L.title;
    $('lnBody').innerHTML = L.body.map(p => `<p>${p}</p>`).join('');   // texto propio de lecciones.js
    pb.load(L.exercises[0]);
    $('lesson').scrollIntoView({ block: 'start' });
  }
  function back() { $('lesson').hidden = true; $('lessonList').hidden = false; renderList(); }

  function renderEx() {
    if (!L) return;
    const ex = L.exercises[k], last = k + 1 >= L.exercises.length;
    if (pb.ended && last && !done.has(L.id)) { done.add(L.id); save('learned', JSON.stringify([...done])); }
    $('lnTurn').textContent = `Juegan ${pb.sideName}`;
    let h = `<div class="vhead"><h2>Ejercicio ${k + 1} de ${L.exercises.length}</h2></div><p>${esc(ex.prompt)}</p>`;
    if (pb.msg) h += `<p class="tmsg ${pb.status === 'wrong' ? 'bad' : pb.ended && !pb.shown ? 'good' : ''}">${esc(pb.msg)}</p>`;
    if (pb.hinted && pb.status === 'play') h += '<p class="muted">Pista: hay que mover la pieza marcada.</p>';
    if (pb.ended) h += `<p class="ex">${esc(ex.after)}</p>`;
    if (pb.ended && last) h += `<p><b>¡Lección completada!</b></p>`;
    $('lnb').innerHTML = h;
    $('lnf').innerHTML = pb.ended
      ? (last ? '<button type="button" class="go" data-a="list">Volver a las lecciones</button>' : '<button type="button" class="go" data-a="next">Siguiente ejercicio</button>') + '<button type="button" data-a="again">Repetir</button>'
      : `<button type="button" data-a="hint"${pb.status === 'play' ? '' : ' disabled'}>Pista</button><button type="button" data-a="show">Ver solución</button>`;
  }

  $('lessons').addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (b) open(+b.dataset.l); });
  $('lnBack').addEventListener('click', back);
  $('lnf').addEventListener('click', e => {
    const a = e.target.closest('button')?.dataset.a;
    if (a === 'hint') pb.hint();
    else if (a === 'show') pb.showSolution();
    else if (a === 'next') { k++; pb.load(L.exercises[k]); }
    else if (a === 'again') pb.load(L.exercises[k]);
    else if (a === 'list') back();
  });

  renderList();
  return { board: pb };
}

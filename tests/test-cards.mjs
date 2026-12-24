import assert from 'node:assert/strict';
import {cardPdf, shuffle} from '../public/card-pdf.js';

const cards = ['first', 'second', 'third'];
const shuffled = shuffle(cards);
assert.notEqual(shuffled, cards);
assert.deepEqual(shuffled.toSorted(), cards);
assert.deepEqual(cards, ['first', 'second', 'third']);

const pdf = await cardPdf(cards, async (card, index) => ({
  width: 100, height: 200,
  jpeg: new Blob([new Uint8Array([255, 216, 0]), card, new Uint8Array(index)]),
}));
const data = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
assert.equal(pdf.type, 'application/pdf');
assert.equal(data.match(/\/Type \/Page\b/g).length, 3);
assert.equal(data.match(/\/MediaBox \[0 0 216.000 432\]/g).length, 3);
const start = Number(data.match(/startxref\n(\d+)/)[1]);
const lines = data.slice(start).split('\n');
assert.equal(lines[0], 'xref');
assert.equal(lines[1], '0 12');
for (let id = 1; id <= 11; id++) {
  const offset = Number(lines[id + 2].slice(0, 10));
  assert.ok(data.startsWith(id + ' 0 obj', offset));
}
console.log('PASS: card shuffle, PDF page geometry and binary offsets');

class Element extends EventTarget {
  children = [];
  append(...nodes) {
    for (const node of nodes) {
      if (node.parent) node.parent.children = node.parent.children.filter(child => child !== node);
      node.parent = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  focus() { document.activeElement = this; }
  setAttribute() {}
}

const elements = new Map();
const getElementById = id => {
  if (!elements.has(id)) elements.set(id, new Element());
  return elements.get(id);
};
const deck = name => getElementById('deck-' + name);
const view = deck('view');
view.hidden = true;
view.requestFullscreen = async () => {};
globalThis.document = {
  getElementById, createElement: () => new Element(),
  exitFullscreen: async () => { document.fullscreenElement = null; },
};
globalThis.Image = class extends Element {
  async decode() { this.prepared = true; }
};
globalThis.MutationObserver = class { observe() {} };
const files = cards.map(name => ({name: name + '.png', path: '/' + name}));
globalThis.fetch = async () => ({
  ok: true, json: async () => ({entries: [{name: 'Memory cards', children: files}]}),
});
await import('../public/cards.js');
await new Promise(resolve => setImmediate(resolve));
const buttons = deck('grid').children.map(tile => tile.children[0]);
const originals = buttons.map(button => button.children[0]);
const current = () => deck('stage').children[0];
const fullscreen = element => {
  document.fullscreenElement = element;
  view.dispatchEvent(new Event('fullscreenchange'));
};

buttons[0].onclick();
fullscreen(view);
assert.equal(current(), originals[0]);
assert.ok(originals.slice(1).every(image => image.prepared && image.loading === 'eager'));
deck('next').onclick();
deck('next').onclick();
assert.equal(deck('position').textContent, '3 / 3');
assert.equal(originals[0].onload, null);
current().onload();
assert.equal(deck('message').textContent, '');
deck('close').onclick();
assert.deepEqual(buttons.map(button => button.children[0]), originals);

deck('start').onclick();
fullscreen(null); // The previous exit arrives before the new fullscreen request completes.
assert.equal(view.hidden, false);
fullscreen(view);
deck('next').onclick();
assert.equal(deck('position').textContent, '2 / 3');
fullscreen(null);
assert.equal(view.hidden, true);
assert.equal(current(), undefined);
view.requestFullscreen = undefined;
deck('start').onclick();
assert.ok(originals.includes(current()));
view.onkeydown({key: 'Escape'});
assert.equal(view.hidden, true);
console.log('PASS: card preloading, rapid navigation, fullscreen re-entry and fallback');

const listCards = globalThis.fetch;
let uploads = 0;
globalThis.fetch = async (url, options) => {
  if (options.method !== 'POST') return listCards();
  assert.equal(options.headers['X-File-Conflict'], 'rename');
  assert.equal(options.headers['X-File-Name'], '01.png');
  uploads++;
  return {ok: true, json: async () => ({name: `01 (${uploads}).png`})};
};
deck('input').files = [new File(['a'], '01.png'), new File(['b'], '01.png')];
await deck('input').onchange();
assert.equal(uploads, 2);
assert.match(deck('status').textContent, /Renamed 2/);
console.log('PASS: duplicate filenames in one card upload batch');

globalThis.fetch = async (url, options) => options.method === 'POST'
  ? new Response('<html>Bad Gateway</html>', {status: 502}) : listCards();
deck('input').files = [new File(['a'], '15.png')];
await deck('input').onchange();
assert.match(deck('status').textContent, /15.png: Upload failed \(HTTP 502\)/);

let confirmed = false, failed = false;
const deleted = [];
deck('confirm').showModal = function () {
  assert.ok(deck('warning').textContent.includes(current().alt));
  this.open = true;
  queueMicrotask(() => {
    this.open = false;
    if (confirmed) this.returnValue = 'remove';
    this.onclose();
  });
};
globalThis.fetch = async (url, {method, headers}) => {
  assert.equal(url, '/api/files/delete');
  const path = headers['X-Mimi-Delete-Path'];
  assert.equal(path, current().src);
  if (!method) return Response.json({kind: 'file', name: current().alt, token: 'review'});
  assert.equal(method, 'DELETE');
  assert.equal(headers['X-Mimi-Delete-Token'], 'review');
  assert.equal(headers['X-Mimi-Delete-Confirm'], 'confirm');
  if (failed) return Response.json({error: 'Remove failed'}, {status: 409});
  deleted.push(path);
  return new Response();
};
deck('start').onclick();
fullscreen(view);
const first = current();
deck('next').onclick();
const second = current();
deck('next').onclick();
const third = current();
deck('prev').onclick();
await deck('remove').onclick();
assert.equal(current(), second);
assert.deepEqual(deleted, []);
confirmed = failed = true;
await deck('remove').onclick();
assert.equal(deck('error').textContent, 'Remove failed');
assert.equal(current(), second);
failed = false;
const pending = deck('remove').onclick();
view.onkeydown({key: 'ArrowRight'});
assert.equal(current(), second);
await pending;
assert.equal(current(), third);
assert.equal(deck('position').textContent, '2 / 2');
assert.equal(deck('grid').children.length, 2);
await deck('remove').onclick();
assert.equal(current(), first);
assert.equal(deck('position').textContent, '1 / 1');
await deck('remove').onclick();
assert.deepEqual(deleted, [second.src, third.src, first.src]);
assert.equal(view.hidden, true);
assert.equal(deck('grid').children.length, 0);
assert.equal(deck('start').disabled, true);
console.log('PASS: study removal, cancellation, failed deletion and empty deck');

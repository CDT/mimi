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
  replaceChildren(...nodes) { this.children = nodes; }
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

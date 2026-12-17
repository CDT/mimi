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

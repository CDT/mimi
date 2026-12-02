import assert from 'node:assert/strict';
import {ASSETS, PERIODS, price, percent} from '../public/crypto/market.js';

assert.equal(ASSETS.length, 15);
assert.equal(new Set(ASSETS.map(asset => asset.symbol)).size, 15);
for (const symbol of ['BTC', 'GC', 'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'TSLA',
  'IXIC', 'SPX', '000001', '399001', '399006', '000300']) {
  assert(ASSETS.some(asset => asset.symbol === symbol));
}
assert.deepEqual(PERIODS.map(([period]) => period), ['1d', '7d', '30d']);
assert.equal(price(null), '—');
assert.equal(price(1234.567), '1,235');
assert.equal(percent(null), '—');
assert.equal(percent(0), '0.00%');
assert.equal(percent(-0.001), '0.00%');
assert.equal(percent(10), '+10.00%');
assert.equal(percent(-4.29), '-4.29%');
console.log('PASS: watchlist and card value formatting');

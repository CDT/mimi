import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as market from '../public/crypto/market.js';

const nodes = new Map();
const node = id => {
  if (!nodes.has(id)) nodes.set(id, {id, hidden: false, textContent: '', innerHTML: '',
    attributes: {}, handlers: {}, classList: {contains: () => false, toggle() {}},
    setAttribute(key, value) { this.attributes[key] = value; },
    addEventListener(key, fn) { this.handlers[key] = fn; }});
  return nodes.get(id);
};
const panel = node('mimi-crypto'), heading = node('heading'), system = node('system'), news = node('mimi-news');
const files = node('mimi-files'), abc = node('mimi-abc');
const cards = node('mimi-market-cards');
heading.classList.contains = name => name === 'vitals-heading';
panel.parentElement = {children: [heading, panel, news, files, abc, system], classList: {toggle() {}}};
let calls = 0, fail = false, poll;
const now = Date.now() / 1000;
const location = {hash: '', pathname: '/', search: ''};
const context = vm.createContext({...market,
  document: {getElementById: node, hidden: false, addEventListener() {}},
  window: {addEventListener() {}, history: {replaceState(_a, _b, url) { location.hash = url.startsWith('#') ? url : ''; }}},
  location, AbortSignal, Date, Intl, setInterval(fn) { poll = fn; },
  async fetch(url) {
    assert.equal(url, '/api/crypto', 'Cards fetch one shared snapshot');
    calls++;
    if (fail) throw new Error('Offline');
    return {ok: true, async json() {
      return {assets: [
        {symbol: 'BTC', price: 1234.56, changes: {'1d': 2, '7d': -3, '30d': 4}, updated: now, fetched_at: now},
        {symbol: 'GC', price: 2345.67, changes: {'1d': 0}, updated: now, fetched_at: now},
        {symbol: 'AAPL', price: 200, updated: now, fetched_at: now},
        {symbol: '399001', price: 12000, updated: now, fetched_at: now},
        {symbol: '399006', price: 3000, updated: now, fetched_at: now},
      ]};
    }};
  },
});
vm.runInContext(readFileSync('public/crypto/mimi.js', 'utf8').replace(/^\uFEFF?import .*?;\r?\n/, ''), context);
assert.equal(panel.hidden, true);
assert.equal(calls, 0);
node('mimi-crypto-tab').handlers.click();
await new Promise(setImmediate);
assert.equal(panel.hidden, false);
assert.equal(system.hidden, true);
assert.equal(location.hash, '#markets');
assert.equal(calls, 1);
assert.equal((cards.innerHTML.match(/<article /g) || []).length, 6);
assert.equal((cards.innerHTML.match(/<dt>/g) || []).length, 18);
assert.doesNotMatch(cards.innerHTML, /AAPL|399001|399006/);
assert.match(cards.innerHTML, />1,235</);
assert.match(cards.innerHTML, /1 日.*?\+2\.00%.*?1 周.*?-3\.00%.*?1 月.*?\+4\.00%/);
assert.match(cards.innerHTML, />2,346<.*?0\.00%.*?1 周.*?>—<.*?1 月.*?>—</);
assert.doesNotMatch(cards.innerHTML, /<button|<svg/);
fail = true;
await poll();
assert.match(cards.innerHTML, />1,235</);
node('mimi-news-tab').handlers.click();
assert.equal(news.hidden, false);
assert.equal(node('mimi-panel-heading').textContent, '最新ニュース');
assert.equal(panel.hidden, true);
await poll();
assert.equal(calls, 2);
node('mimi-files-tab').handlers.click();
assert.equal(location.hash, '#files');
assert.equal(files.hidden, false);
assert.equal(node('mimi-files-tab').attributes['aria-pressed'], 'true');
assert.equal(news.hidden, true);
assert.equal(system.hidden, true);
node('mimi-cards-tab').handlers.click();
assert.equal(location.hash, '#cards');
assert.equal(node('mimi-cards').hidden, false);
assert.equal(files.hidden, true);
assert.equal(node('mimi-cards-tab').attributes['aria-pressed'], 'true');
node('mimi-abc-tab').handlers.click();
assert.equal(node('mimi-cards').hidden, true);
assert.equal(location.hash, '#abc');
assert.equal(abc.hidden, false);
assert.equal(node('mimi-abc-tab').attributes['aria-pressed'], 'true');
assert.equal(files.hidden, true);
assert.equal(system.hidden, true);
node('mimi-system-tab').handlers.click();
assert.equal(news.hidden, true);
assert.equal(files.hidden, true);
assert.equal(abc.hidden, true);
assert.equal(system.hidden, false);
console.log('PASS: direct card display, one shared request, missing history and offline values');

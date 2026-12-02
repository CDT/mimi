import {ASSETS, PERIODS, price, percent} from './market.js?v=5';

const el = id => document.getElementById(id);
const panel = el('mimi-crypto'), vitals = panel.parentElement, newsPanel = el('mimi-news');
const systemPanels = [...vitals.children].filter(node =>
  node !== panel && node !== newsPanel && !node.classList.contains('vitals-heading'));
const cards = el('mimi-market-cards');
const status = el('mimi-crypto-status');
const quotes = new Map();
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
let active = false, refreshing = false, attempted = false;

function view(name) {
  const markets = name === 'markets' || name === 'crypto';
  const news = name === 'news';
  active = markets;
  panel.hidden = !markets;
  newsPanel.hidden = !news;
  systemPanels.forEach(node => { node.hidden = markets || news; });
  vitals.classList.toggle('crypto-open', markets || news);
  vitals.classList.toggle('markets-open', markets);
  el('mimi-system-tab').setAttribute('aria-pressed', String(!markets && !news));
  el('mimi-crypto-tab').setAttribute('aria-pressed', String(markets));
  el('mimi-news-tab').setAttribute('aria-pressed', String(news));
  el('mimi-panel-heading').textContent = markets ? '市场行情' : news ? 'A little news break' : 'A little health check';
  refreshVisible();
}

function renderCards() {
  const now = Date.now();
  cards.innerHTML = ASSETS.map(asset => {
    const quote = quotes.get(asset.symbol);
    const sourceTime = quote ? ' title="报价时间 ' + timeFormat.format(quote.updated * 1000) + '"' : '';
    const changes = PERIODS.map(([key, label]) => {
      const value = quote?.changes?.[key];
      const formatted = percent(value);
      const tone = formatted.startsWith('+') ? 'mimi-positive' : formatted.startsWith('-') ? 'mimi-negative' : '';
      return '<div><dt>' + label + '</dt><dd class="' + tone + '">' + formatted + '</dd></div>';
    }).join('');
    return '<article class="mimi-market-card"><div class="mimi-card-heading"><h3>' + asset.name + '</h3>' +
      '<span>' + asset.symbol + '</span></div><p class="mimi-card-price"' + sourceTime + '><strong>' +
      price(quote?.price) + '</strong> <span>' + asset.unit + '</span></p>' +
      '<dl class="mimi-card-changes" aria-label="涨跌幅">' + changes + '</dl></article>';
  }).join('');

  const rows = [...quotes.values()];
  const fresh = rows.filter(row => now - row.fetched_at * 1000 < 180000).length;
  const latest = Math.max(0, ...rows.map(row => row.fetched_at));
  const detail = fresh === ASSETS.length ? '' : ' · ' + fresh + '/' + ASSETS.length + ' 已同步';
  const message = latest ? '最近同步 ' + timeFormat.format(latest * 1000) + detail
    : attempted ? '行情暂不可用' : '正在同步行情';
  if (status.textContent !== message) status.textContent = message;
}

async function refreshVisible() {
  if (!active || document.hidden || refreshing) return;
  refreshing = true;
  try {
    const response = await fetch('/api/crypto', {signal: AbortSignal.timeout(15000)});
    if (!response.ok) throw new Error('Market data unavailable');
    const data = await response.json();
    for (const row of data.assets) {
      if (!ASSETS.some(asset => asset.symbol === row.symbol)) continue;
      if (![row.price, row.updated, row.fetched_at].every(value => Number.isFinite(value) && value > 0)) continue;
      if (row.fetched_at < (quotes.get(row.symbol)?.fetched_at ?? 0)) continue;
      quotes.set(row.symbol, row);
    }
  } catch {
    // Preserve the latest available quotes when the feed is interrupted.
  } finally {
    attempted = true;
    refreshing = false;
    renderCards();
  }
}

function navigate(name) {
  window.history.replaceState(null, '', name === 'system' ? location.pathname + location.search : '#' + name);
  view(name);
}

el('mimi-system-tab').addEventListener('click', () => navigate('system'));
el('mimi-crypto-tab').addEventListener('click', () => navigate('markets'));
el('mimi-news-tab').addEventListener('click', () => navigate('news'));
window.addEventListener('hashchange', () => view(location.hash.slice(1)));
window.addEventListener('online', refreshVisible);
window.addEventListener('pageshow', event => { if (event.persisted) refreshVisible(); });
document.addEventListener('visibilitychange', refreshVisible);
setInterval(refreshVisible, 15000);
renderCards();
view(location.hash.slice(1));

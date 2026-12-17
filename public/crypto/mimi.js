import {ASSETS, PERIODS, price, percent} from './market.js?v=7';

const el = id => document.getElementById(id);
const panel = el('mimi-crypto'), vitals = panel.parentElement, newsPanel = el('mimi-news'), filesPanel = el('mimi-files');
const deckPanel = el('mimi-cards');
const abcPanel = el('mimi-abc');
const systemPanels = [...vitals.children].filter(node =>
  node !== panel && node !== newsPanel && node !== filesPanel && node !== deckPanel && node !== abcPanel && !node.classList.contains('vitals-heading'));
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
  const files = name === 'files';
  const abc = name === 'abc';
  const deck = name === 'cards';
  deckPanel.hidden = !deck;
  vitals.classList.toggle('cards-open', deck);
  el('mimi-cards-tab').setAttribute('aria-pressed', String(deck));
  const system = !deck && !markets && !news && !files && !abc;
  active = markets;
  panel.hidden = !markets;
  newsPanel.hidden = !news;
  filesPanel.hidden = !files;
  abcPanel.hidden = !abc;
  systemPanels.forEach(node => { node.hidden = !system; });
  vitals.classList.toggle('crypto-open', !system);
  vitals.classList.toggle('markets-open', markets);
  vitals.classList.toggle('files-open', files);
  vitals.classList.toggle('abc-open', abc);
  el('mimi-system-tab').setAttribute('aria-pressed', String(system));
  el('mimi-crypto-tab').setAttribute('aria-pressed', String(markets));
  el('mimi-news-tab').setAttribute('aria-pressed', String(news));
  el('mimi-files-tab').setAttribute('aria-pressed', String(files));
  el('mimi-abc-tab').setAttribute('aria-pressed', String(abc));
  el('mimi-panel-heading').lang = news ? 'ja' : markets ? 'zh-CN' : 'en';
  el('mimi-panel-heading').textContent = markets ? '市场行情'
    : news ? '最新ニュース' : files ? 'File links' : deck ? 'Memory cards' : abc ? 'ABC notation transcription' : 'A little health check';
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
el('mimi-files-tab').addEventListener('click', () => navigate('files'));
el('mimi-cards-tab').addEventListener('click', () => navigate('cards'));
el('mimi-abc-tab').addEventListener('click', () => navigate('abc'));
window.addEventListener('hashchange', () => view(location.hash.slice(1)));
window.addEventListener('online', refreshVisible);
window.addEventListener('pageshow', event => { if (event.persisted) refreshVisible(); });
document.addEventListener('visibilitychange', refreshVisible);
setInterval(refreshVisible, 15000);
renderCards();
view(location.hash.slice(1));

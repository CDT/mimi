export const ASSETS = [
  ['BTC', '比特币', 'USDT'],
  ['GC', 'COMEX 黄金期货', 'USD/盎司'],
  ['AAPL', '苹果', 'USD'],
  ['MSFT', '微软', 'USD'],
  ['NVDA', '英伟达', 'USD'],
  ['AMZN', '亚马逊', 'USD'],
  ['GOOGL', '谷歌 A 股', 'USD'],
  ['META', 'Meta', 'USD'],
  ['TSLA', '特斯拉', 'USD'],
  ['IXIC', '纳斯达克综合指数', '点'],
  ['SPX', '标普 500', '点'],
  ['000001', '上证指数', '点'],
  ['399001', '深证成指', '点'],
  ['399006', '创业板指', '点'],
  ['000300', '沪深 300', '点'],
].map(([symbol, name, unit]) => ({symbol, name, unit}));

export const PERIODS = [['1d', '1 日'], ['7d', '1 周'], ['30d', '1 月']];
const priceFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 0});
const percentFormat = new Intl.NumberFormat('zh-CN', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});
export const price = value => Number.isFinite(value) ? priceFormat.format(value) : '—';
export const percent = value => Number.isFinite(value) ? percentFormat.format(value / 100) : '—';

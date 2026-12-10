export const ASSETS = [
  ['BTC', '比特币', 'USDT'],
  ['GC', 'COMEX 黄金期货', 'USD/盎司'],
  ['IXIC', '纳斯达克综合指数', '点'],
  ['SPX', '标普 500', '点'],
  ['000001', '上证指数', '点'],
  ['000300', '沪深 300', '点'],
].map(([symbol, name, unit]) => ({symbol, name, unit}));

export const PERIODS = [['1d', '1 日'], ['7d', '1 周'], ['30d', '1 月']];
const priceFormat = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 0});
const percentFormat = new Intl.NumberFormat('zh-CN', {
  style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero',
});
export const price = value => Number.isFinite(value) ? priceFormat.format(value) : '—';
export const percent = value => Number.isFinite(value) ? percentFormat.format(value / 100) : '—';

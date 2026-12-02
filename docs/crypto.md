# Mimi 市场行情

在 Mimi 仪表盘选择 **行情**，或打开 `/#markets`。`/#crypto` 和 `/crypto/` 也可进入行情页。

页面监控比特币（BTC/USDT）、COMEX 黄金期货（美元/盎司）、美股七姐妹（AAPL、MSFT、NVDA、AMZN、GOOGL、META、TSLA）、纳斯达克综合指数、标普 500、上证指数、深证成指、创业板指和沪深 300。每张卡片直接显示最新价格和近 1 日、1 周、1 月的涨跌幅。比特币的日涨跌对比过去 24 小时的开盘价，其他资产对比前一交易日价格。周和月的涨跌按报价日期往前 7 天和 30 天计算，遇休市取目标日期当天或之前最近的收盘价。

Python 后端约每分钟从 Binance 和新浪财经更新一次报价，并缓存历史行情。行情可能延迟，休市时会显示源站最新一次报价。浏览器通过同源的 `/api/crypto` 一次读取所有卡片的数据。

使用 Node.js 和 Python 3.9+，运行 `npm run preview:crypto` 后打开 http://127.0.0.1:4173/#markets。预览会启动本地行情后端，系统指标和新闻则从配置的 Mimi 服务器读取。可通过 `MI3_PYTHON` 指定 Python 可执行文件。Windows 上的 Python 可通过 `python -m pip install tzdata` 安装美股交易日所需的时区数据。

运行 `npm run test:crypto` 和 `npm run test:backend` 验证行情界面和数据处理。

# Mimi rolling news

Open the **ニュース** tab beside System and Crypto, or use `/#news`.

The server checks Yahoo! JAPAN’s general and IT feeds and CoinPost’s crypto feed every two minutes for Japanese headlines. `/api/news` serves a shared cached list of up to 80 headlines, deduplicated by title and sorted by publication time. Each item links to the original article and identifies the publisher and publication time; no article bodies or publisher HTML are displayed.

The list rolls automatically while the News tab is visible. Pointer hover and keyboard focus stop motion. Touch and wheel interaction hold the scroll for ten seconds. Reduced-motion preferences start the feed paused. Categories filter General, Tech, or Crypto; new data is applied on a later refresh while a headline is hovered or focused.

Failed feeds retain their original successful fetch timestamps. A feed not successfully checked in ten minutes is marked cached; the panel distinguishes fully available, partially available, and offline sources. Old articles retain their publication dates, independently of when the feed was checked.

Run `npm run test:news` for UI and scrolling checks and `python3 -B -m unittest discover -s tests -p 'test_*.py'` for backend tests. Local preview uses the local news backend by default. Only --remote-data forwards `/api/news` to the configured Mimi server.

Feeds: https://news.yahoo.co.jp/rss/topics/top-picks.xml · https://news.yahoo.co.jp/rss/topics/it.xml · https://coinpost.jp/?feed=rss2

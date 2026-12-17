"""Small, shared RSS headline cache. Publisher HTML is never served to visitors."""
import concurrent.futures
from datetime import timezone
from email.utils import parsedate_to_datetime
import gzip
import html
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

FEEDS = (
    ('Yahoo!ニュース', 'general', 'https://news.yahoo.co.jp/rss/topics/top-picks.xml'),
    ('Yahoo!ニュース IT', 'technology', 'https://news.yahoo.co.jp/rss/topics/it.xml'),
    ('CoinPost', 'crypto', 'https://coinpost.jp/?feed=rss2'),
)


def clean_text(value):
    return ' '.join(html.unescape(re.sub(r'<[^>]*>', '', value or '')).split())[:350]


def parse_feed(body, source, category):
    # External entities and document type declarations are not needed for headlines.
    if b'<!DOCTYPE' in body.upper() or b'<!ENTITY' in body.upper():
        raise ValueError('Unsupported XML declarations')
    root = ET.fromstring(body)
    stories = []
    for item in root.findall('./channel/item')[:40]:
        title = clean_text(item.findtext('title'))
        link = (item.findtext('link') or '').strip()
        parsed = urllib.parse.urlsplit(link)
        if not title or parsed.scheme not in ('https', 'http') or not parsed.hostname or parsed.username:
            continue
        try:
            published = parsedate_to_datetime(item.findtext('pubDate') or '')
            if published.tzinfo is None:
                published = published.replace(tzinfo=timezone.utc)
            timestamp = published.timestamp()
            if timestamp <= 0 or timestamp > time.time() + 300:
                continue
        except (TypeError, ValueError, OverflowError):
            continue
        stories.append({'title': title, 'url': link, 'published': timestamp,
                        'source': source, 'category': category})
    if not stories:
        raise ValueError('No dated headlines found')
    return stories


def fetch_feed(source, category, url):
    req = urllib.request.Request(url, headers={
        'User-Agent': 'Mozilla/5.0 (Mimi RSS reader)', 'Accept-Encoding': 'gzip'})
    with urllib.request.urlopen(req, timeout=8) as response:
        body = response.read(2_000_001)
        if len(body) > 2_000_000:
            raise ValueError('Feed too large')
        if response.headers.get('Content-Encoding') == 'gzip':
            body = gzip.decompress(body)
        if len(body) > 4_000_000:
            raise ValueError('Feed too large')
    return parse_feed(body, source, category)


class NewsFeed:
    def __init__(self):
        self.lock = threading.Lock()
        self.sources = {}

    def refresh(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            pending = {pool.submit(fetch_feed, *feed): feed[0] for feed in FEEDS}
            for future in concurrent.futures.as_completed(pending):
                try:
                    items = future.result()
                    with self.lock:
                        self.sources[pending[future]] = {'items': items, 'fetched_at': time.time()}
                except (OSError, ValueError, ET.ParseError):
                    # Keep the last successful response and its original timestamp.
                    continue

    def snapshot(self):
        now = time.time()
        with self.lock:
            sources = {name: {'items': [dict(item) for item in data['items']],
                              'fetched_at': data['fetched_at']}
                       for name, data in self.sources.items()}
        items, seen = [], set()
        for name, data in sources.items():
            for item in data['items']:
                key = item['title'].casefold()
                if key in seen:
                    continue
                seen.add(key)
                items.append(dict(item, stale=now - data['fetched_at'] > 600))
        items.sort(key=lambda item: item['published'], reverse=True)
        fresh = sum(now - data['fetched_at'] <= 600 for data in sources.values())
        return {'items': items[:80], 'status': 'online' if fresh == len(FEEDS) else 'partial' if fresh else 'unavailable',
                'updated': max((data['fetched_at'] for data in sources.values()), default=None),
                'sources': [{'name': name, 'category': category,
                             'available': name in sources and now - sources[name]['fetched_at'] <= 600}
                            for name, category, _ in FEEDS]}

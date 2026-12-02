import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from news_feed import NewsFeed, parse_feed, FEEDS


class NewsTests(unittest.TestCase):
    def test_parse_and_filter(self):
        xml = b'''<rss><channel>
          <item><title>&lt;b&gt;Markets &amp;amp; technology&lt;/b&gt;</title><link>https://example.com/news</link><pubDate>Tue, 24 Nov 2026 10:00:00 +0000</pubDate></item>
          <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Tue, 24 Nov 2026 10:00:00 +0000</pubDate></item>
          <item><title>No date</title><link>https://example.com/other</link></item>
          <item><title>Future</title><link>https://example.com/future</link><pubDate>Thu, 24 Nov 2095 10:00:00 +0000</pubDate></item>
        </channel></rss>'''
        with patch('news_feed.time.time', return_value=1795589000):
            items = parse_feed(xml, 'Example', 'general')
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]['title'], 'Markets & technology')
        self.assertEqual(items[0]['category'], 'general')
        with self.assertRaises(ValueError):
            parse_feed(b'<!DOCTYPE rss><rss/>', 'Example', 'general')

    @patch('news_feed.fetch_feed')
    def test_sort_deduplicate_and_failed_refresh(self, fetch):
        def result(source, category, url):
            return [{'title': 'Same headline', 'url': 'https://example.com/one',
                     'published': 100, 'source': source, 'category': category},
                    {'title': source + ' latest', 'url': 'https://example.com/two',
                     'published': 200, 'source': source, 'category': category}]
        fetch.side_effect = result
        feed = NewsFeed()
        self.assertEqual(feed.snapshot()['status'], 'unavailable')
        feed.refresh()
        first = feed.snapshot()
        self.assertEqual(first['status'], 'online')
        self.assertEqual(len(first['items']), 4)
        self.assertEqual(first['items'][0]['published'], 200)
        fetch.side_effect = OSError('Offline')
        feed.refresh()
        self.assertEqual(first['updated'], feed.snapshot()['updated'])
        with patch('news_feed.time.time', return_value=time.time() + 700):
            stale = feed.snapshot()
        self.assertEqual(stale['status'], 'unavailable')
        self.assertTrue(all(item['stale'] for item in stale['items']))

    def test_partial_sources(self):
        feed = NewsFeed()
        name, category, _ = FEEDS[0]
        feed.sources[name] = {'items': [], 'fetched_at': time.time()}
        self.assertEqual(feed.snapshot()['status'], 'partial')


if __name__ == '__main__':
    unittest.main()

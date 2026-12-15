import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import file_clipboard
import file_links
import server


class SharedClipboardTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.root = Path(directory.name)
        self.uploads = self.root / 'uploads'
        self.uploads.mkdir()
        self.clipboard_file = self.root / '.clipboard.json'
        self.addCleanup(directory.cleanup)

        links_patch = patch.object(server, 'file_links', file_links.FileLinks(self.uploads))
        links_patch.start()
        self.addCleanup(links_patch.stop)

        clipboard_patch = patch.object(server, 'file_clipboard', file_clipboard.SharedClipboard(self.clipboard_file))
        clipboard_patch.start()
        self.addCleanup(clipboard_patch.stop)

        self.httpd = server.MonitorServer(('127.0.0.1', 0), server.Handler)
        self.addCleanup(self.httpd.server_close)
        thread = threading.Thread(target=self.httpd.serve_forever, kwargs={'poll_interval': 0.01})
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.httpd.shutdown)

    def request(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.httpd.server_port, timeout=5)
        try:
            conn.request(method, path, body, headers or {})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            conn.close()

    def test_clipboard_persists_across_restarts_and_stays_out_of_file_tree(self):
        status, headers, body = self.request('GET', '/api/files/clipboard')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(json.loads(body), {'text': '', 'updated_at': None})

        text = 'Hello from phone!\n第二行 — https://example.com/?a=1&b=2'
        payload = json.dumps({'text': text}).encode('utf-8')
        status, _, body = self.request('POST', '/api/files/clipboard', payload,
                                       {'Content-Type': 'application/json'})
        self.assertEqual(status, 200)
        saved = json.loads(body)
        self.assertEqual(saved['text'], text)
        self.assertIsInstance(saved['updated_at'], str)

        # Verify persistence by creating a fresh SharedClipboard instance
        with patch.object(server, 'file_clipboard', file_clipboard.SharedClipboard(self.clipboard_file)):
            status, _, body = self.request('GET', '/api/files/clipboard')
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body), saved)

        # Clipboard storage must not appear in uploaded files tree
        status, _, tree_body = self.request('GET', '/api/files')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(tree_body), {'entries': []})

        # Clear via DELETE
        status, _, body = self.request('DELETE', '/api/files/clipboard')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {'text': '', 'updated_at': None})

        with patch.object(server, 'file_clipboard', file_clipboard.SharedClipboard(self.clipboard_file)):
            status, _, body = self.request('GET', '/api/files/clipboard')
            self.assertEqual(json.loads(body), {'text': '', 'updated_at': None})

    def test_clipboard_validation_and_size_limit(self):
        # Save an initial value to confirm failed requests do not overwrite it
        initial = json.dumps({'text': 'keep me'}).encode('utf-8')
        self.assertEqual(self.request('POST', '/api/files/clipboard', initial,
                                      {'Content-Type': 'application/json'})[0], 200)

        # Wrong content type
        self.assertEqual(self.request('POST', '/api/files/clipboard', initial,
                                      {'Content-Type': 'text/plain'})[0], 400)
        # Invalid JSON
        self.assertEqual(self.request('POST', '/api/files/clipboard', b'{bad',
                                      {'Content-Type': 'application/json'})[0], 400)
        # Missing text field or non-string text
        self.assertEqual(self.request('POST', '/api/files/clipboard', b'{}',
                                      {'Content-Type': 'application/json'})[0], 400)
        self.assertEqual(self.request('POST', '/api/files/clipboard', b'{"text": 123}',
                                      {'Content-Type': 'application/json'})[0], 400)

        # Size limit enforced
        with patch.object(file_clipboard, 'MAX_CLIPBOARD_BYTES', 10):
            too_big = json.dumps({'text': '0123456789a'}).encode('utf-8')
            self.assertEqual(self.request('POST', '/api/files/clipboard', too_big,
                                          {'Content-Type': 'application/json'})[0], 413)

        # Original value remains intact
        status, _, body = self.request('GET', '/api/files/clipboard')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['text'], 'keep me')

        # Saving empty text clears updated_at
        empty = json.dumps({'text': ''}).encode('utf-8')
        status, _, body = self.request('POST', '/api/files/clipboard', empty,
                                       {'Content-Type': 'application/json'})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {'text': '', 'updated_at': None})

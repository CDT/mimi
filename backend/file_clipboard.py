"""Persistent shared clipboard text stored alongside uploaded files."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import tempfile
from threading import Lock

MAX_CLIPBOARD_BYTES = 256 * 1024
MAX_REQUEST_BYTES = MAX_CLIPBOARD_BYTES * 2 + 1024


def timestamp():
    return datetime.now(timezone.utc).isoformat()


class SharedClipboard:
    def __init__(self, storage_path):
        self.path = Path(storage_path)
        self.lock = Lock()
        self.text = ''
        self.updated_at = None
        try:
            saved = json.loads(self.path.read_text(encoding='utf-8'))
            if isinstance(saved, dict) and isinstance(saved.get('text'), str):
                self.text = saved['text']
                updated = saved.get('updated_at')
                self.updated_at = updated if isinstance(updated, str) else None
        except (OSError, ValueError):
            pass

    def snapshot(self):
        with self.lock:
            return {'text': self.text, 'updated_at': self.updated_at}

    def save(self, text):
        if not isinstance(text, str):
            raise ValueError('Clipboard text must be a string.')
        if len(text.encode('utf-8')) > MAX_CLIPBOARD_BYTES:
            raise OverflowError('Clipboard text exceeds the 256 KiB limit.')
        with self.lock:
            updated = timestamp() if text else None
            self._persist({'text': text, 'updated_at': updated})
            self.text = text
            self.updated_at = updated
            return {'text': self.text, 'updated_at': self.updated_at}

    def clear(self):
        return self.save('')

    def _persist(self, payload):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=self.path.parent,
                                             prefix='.clipboard-', delete=False) as output:
                temporary = Path(output.name)
                json.dump(payload, output)
            os.replace(temporary, self.path)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)

    def handle_get(self, handler):
        handler.send_json(self.snapshot())

    def handle_post(self, handler):
        if (handler.headers.get_content_type() != 'application/json'
                or 'Transfer-Encoding' in handler.headers):
            handler.send_json({'error': 'Expected a JSON clipboard payload.'}, 400)
            return
        lengths = handler.headers.get_all('Content-Length', [])
        if len(lengths) != 1 or not re.fullmatch(r'[0-9]{1,19}', lengths[0]):
            handler.send_json({'error': 'A valid content length is required.'}, 411)
            return
        size = int(lengths[0])
        if size > MAX_REQUEST_BYTES:
            handler.send_json({'error': 'Clipboard text exceeds the 256 KiB limit.'}, 413)
            return
        raw = handler.rfile.read(size)
        if len(raw) != size:
            handler.send_json({'error': 'The request ended before the clipboard text was complete.'}, 400)
            return
        try:
            data = json.loads(raw.decode('utf-8'))
        except (UnicodeDecodeError, ValueError):
            handler.send_json({'error': 'Invalid JSON clipboard payload.'}, 400)
            return
        if not isinstance(data, dict) or 'text' not in data:
            handler.send_json({'error': 'Clipboard text is required.'}, 400)
            return
        try:
            result = self.save(data['text'])
        except ValueError as error:
            handler.send_json({'error': str(error)}, 400)
            return
        except OverflowError as error:
            handler.send_json({'error': str(error)}, 413)
            return
        except OSError:
            handler.send_json({'error': 'The server could not save the clipboard text.'}, 503)
            return
        handler.send_json(result)

    def handle_delete(self, handler):
        try:
            result = self.clear()
        except OSError:
            handler.send_json({'error': 'The server could not clear the clipboard.'}, 503)
            return
        handler.send_json(result)

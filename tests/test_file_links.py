from contextlib import nullcontext
import http.client
import io
import json
from pathlib import Path
import sys
import stat
import tempfile
import threading
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import quote
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
import file_links
import server
from file_backup import FileBackup, copy_to_share
from file_restore import FileRestore, stage_backup


class FileLinksTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.directory = directory.name
        self.addCleanup(directory.cleanup)
        storage = patch.object(server, 'file_links', file_links.FileLinks(self.directory))
        storage.start()
        self.addCleanup(storage.stop)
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

    def upload(self, name, body, folder=''):
        return self.request('POST', '/api/files', body, {
            'Content-Type': 'application/octet-stream', 'X-File-Name': quote(name),
            'X-Folder-Path': quote(folder),
        })

    def test_link_persists_and_serves_inline_media_with_range_and_head(self):
        folder = 'reports/音乐 2026'
        status, _, response = self.upload('音乐 #1.mp4', b'0123456789', folder)
        self.assertEqual(status, 201)
        link = json.loads(response)
        self.assertEqual(link['name'], '音乐 #1.mp4')
        self.assertEqual(link['path'], '/files/' + quote(folder) + '/' + quote(link['name']))
        self.assertEqual((Path(self.directory) / folder / link['name']).read_bytes(), b'0123456789')

        with patch.object(server, 'file_links', file_links.FileLinks(self.directory)):
            status, headers, body = self.request('GET', link['path'])
            self.assertEqual((status, body), (200, b'0123456789'))
            self.assertEqual(headers['Content-Type'], 'video/mp4')
            self.assertEqual(headers['Access-Control-Allow-Origin'], '*')
            self.assertEqual(headers['Cross-Origin-Resource-Policy'], 'cross-origin')
            status, headers, body = self.request('HEAD', link['path'])
            self.assertEqual((status, headers['Content-Length'], body), (200, '10', b''))
            status, headers, body = self.request('GET', link['path'], headers={'Range': 'bytes=3-5'})
            self.assertEqual((status, headers['Content-Range'], body), (206, 'bytes 3-5/10', b'345'))
            status, headers, _ = self.request('GET', link['path'], headers={'Range': 'bytes=11-'})
            self.assertEqual((status, headers['Content-Range']), (416, 'bytes */10'))

    def test_names_cannot_change_the_file_type_or_reference_another_path(self):
        status, _, response = self.upload('document.svg', b'<svg/>')
        self.assertEqual(status, 201)
        path = json.loads(response)['path']
        status, headers, body = self.request('GET', path)
        self.assertEqual((status, body), (200, b'<svg/>'))
        self.assertEqual(headers['Content-Type'], 'application/octet-stream')
        self.assertTrue(headers['Content-Disposition'].startswith('attachment;'))
        self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
        prefix = path.rsplit('/', 1)[0]
        for filename in ('document.png', '%2fdocument.svg', '%2e%2e'):
            self.assertEqual(self.request('GET', prefix + '/' + filename)[0], 404)
        self.assertEqual(self.upload('../escape.png', b'x')[0], 400)
        for invalid in ('../escape', '/absolute', 'reports//2026', 'reports/..', 'reports\\2026'):
            self.assertEqual(self.upload('escape.png', b'x', invalid)[0], 400)
        self.assertEqual(self.request('GET', '/files//document.svg')[0], 404)
        self.assertEqual(self.request('GET', '/files/reports/%2e%2e/document.svg')[0], 404)

    def test_upload_creates_folders_and_rejects_duplicate_paths(self):
        self.assertFalse((Path(self.directory) / 'reports').exists())
        self.assertEqual(self.upload('summary.pdf', b'one', 'reports/2026')[0], 201)
        self.assertTrue((Path(self.directory) / 'reports/2026').is_dir())
        self.assertEqual(self.request('GET', '/files/reports/2026')[0], 404)
        self.assertEqual(self.upload('summary.pdf', b'two', 'reports/2026')[0], 409)
        self.assertEqual(self.upload('summary.pdf', b'two', 'reports/2025')[0], 201)
        self.assertEqual(self.request('GET', '/files/reports/2026/summary.pdf')[2], b'one')
        self.assertEqual(self.upload('2026', b'x', 'reports')[0], 409)
        self.assertEqual(self.upload('test.txt', b'x', 'reports/2026/summary.pdf/folder')[0], 409)

    def test_legacy_cards_upload_without_conflict_header(self):
        folder = 'Memory cards'
        self.assertEqual(self.upload('01.PNG', b'original', folder)[0], 201)
        status, _, data = self.upload('01.PNG', b'new', folder)
        self.assertEqual(status, 201)
        self.assertEqual(json.loads(data)['name'], '01 (1).PNG')
        self.assertEqual(self.upload('01.pdf', b'original', folder)[0], 201)
        self.assertEqual(self.upload('01.pdf', b'new', folder)[0], 409)
        headers = {'Content-Type': 'application/octet-stream', 'X-File-Name': '01.PNG',
                   'X-Folder-Path': quote(folder), 'X-File-Conflict': 'reject'}
        self.assertEqual(self.request('POST', '/api/files', b'new', headers)[0], 409)

    def test_numbered_card_uploads_keep_originals_and_skip_taken_names(self):
        folder = 'Memory cards'
        self.assertEqual(self.upload('01.png', b'original', folder)[0], 201)
        self.assertEqual(self.upload('01 (1).png', b'existing', folder)[0], 201)
        headers = {'Content-Type': 'application/octet-stream', 'X-File-Name': '01.png',
                   'X-Folder-Path': quote(folder), 'X-File-Conflict': 'rename'}
        for index in (2, 3):
            body = str(index).encode()
            status, _, data = self.request('POST', '/api/files', body, headers)
            self.assertEqual(status, 201)
            link = json.loads(data)
            self.assertEqual(link['name'], f'01 ({index}).png')
            self.assertEqual(self.request('GET', link['path'])[2], body)
        self.assertEqual(self.request('GET', '/files/Memory%20cards/01.png')[2], b'original')
        self.assertEqual(self.request('GET', '/files/Memory%20cards/01%20%281%29.png')[2], b'existing')

    def test_creates_empty_nested_folders(self):
        endpoint = '/api/files'
        self.assertEqual(self.request('PUT', endpoint, b'')[0], 400)
        self.assertEqual(self.request('PUT', endpoint, b'', {'X-Folder-Path': '../outside'})[0], 400)
        self.assertEqual(self.request('PUT', endpoint, b'', {'X-Folder-Path': 'reports'})[0], 201)
        headers = {'X-Folder-Path': 'reports/2026'}
        status, _, body = self.request('PUT', endpoint, b'', headers)
        self.assertEqual(status, 201)
        self.assertEqual(json.loads(body), {'name': '2026', 'path': '/files/reports/2026'})
        self.assertTrue((Path(self.directory) / 'reports/2026').is_dir())
        self.assertEqual(self.request('PUT', endpoint, b'', headers)[0], 409)
        self.assertEqual(self.upload('name.txt', b'file', 'reports')[0], 201)
        headers = {'X-Folder-Path': 'reports/name.txt'}
        self.assertEqual(self.request('PUT', endpoint, b'', headers)[0], 409)

    def test_file_tree_lists_nested_and_root_uploads(self):
        endpoint = '/api/files'
        self.assertEqual(json.loads(self.request('GET', endpoint)[2]), {'entries': []})
        self.assertEqual(self.upload('root.txt', b'root')[0], 201)
        self.assertEqual(self.upload('音乐 #1.pdf', b'nested', 'reports/2026')[0], 201)
        (Path(self.directory) / 'reports' / 'empty').mkdir()
        (Path(self.directory) / '.upload-partial').touch()

        status, headers, body = self.request('GET', endpoint)
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertNotIn('Access-Control-Allow-Origin', headers)
        entries = json.loads(body)['entries']
        self.assertEqual([entry['name'] for entry in entries], ['reports', 'root.txt'])
        years = entries[0]['children']
        self.assertEqual([entry['name'] for entry in years], ['2026', 'empty'])
        self.assertEqual(years[1]['children'], [])
        path = years[0]['children'][0]['path']
        self.assertEqual(path, '/files/reports/2026/' + quote('音乐 #1.pdf'))
        self.assertEqual(self.request('GET', path)[2], b'nested')

    def test_download_zip_preserves_paths_and_empty_folders(self):
        self.assertEqual(self.upload('root.txt', b'root')[0], 201)
        self.assertEqual(self.upload('音乐 #1.pdf', b'nested', 'reports/2026')[0], 201)
        (Path(self.directory) / 'reports' / 'empty').mkdir()
        (Path(self.directory) / '.upload-partial').touch()
        status, headers, data = self.request('GET', '/api/files/download')
        self.assertEqual(status, 200)
        self.assertEqual(headers['Content-Type'], 'application/zip')
        self.assertEqual(headers['Content-Disposition'], 'attachment; filename="mimi-files.zip"')
        with ZipFile(io.BytesIO(data)) as archive:
            self.assertEqual(archive.read('root.txt'), b'root')
            self.assertEqual(archive.read('reports/2026/音乐 #1.pdf'), b'nested')
            self.assertIn('reports/empty/', archive.namelist())
            self.assertNotIn('.upload-partial', archive.namelist())

    def test_restore_review_blocks_stale_plan_and_requires_confirmation(self):
        manager = FileRestore(FileBackup(server.file_links, Path(self.directory) / 'unused.json'))
        self.enter_patch(patch.object(server, 'file_restore', manager))
        self.assertEqual(self.upload('old.txt', b'old')[0], 201)

        def stage(_config, directory):
            (directory / 'new.txt').write_bytes(b'from backup')
            return 1, 0, 11

        def wait_for(headers, running):
            for _ in range(100):
                document = json.loads(self.request('GET', '/api/files/restore', headers=headers)[2])
                if document['state'] != running:
                    return document
                time.sleep(.01)
            self.fail('Restore job did not finish')

        endpoint = '/api/files/restore'
        with patch('file_restore.stage_backup', stage):
            for stale in (True, False):
                status, _, response = self.request('POST', endpoint + '/check',
                                                   headers={'X-Mimi-Restore': 'CHECK'})
                self.assertEqual(status, 202)
                headers = {'X-Mimi-Restore-Check': json.loads(response)['token']}
                plan = wait_for(headers, 'checking')
                self.assertEqual(plan['state'], 'ready')
                self.assertEqual(plan['changes']['added'], ['new.txt'])
                self.assertIn('old.txt', plan['changes']['removed'])
                self.assertEqual(self.request('GET', '/files/old.txt')[2], b'old')
                self.assertEqual(self.request('GET', '/files/new.txt')[0], 404)
                self.assertEqual(self.request('POST', endpoint, headers=headers)[0], 400)
                if stale:
                    self.assertEqual(self.upload('changed.txt', b'changed')[0], 201)
                headers['X-Mimi-Restore'] = 'RESTORE'
                self.assertEqual(self.request('POST', endpoint, headers=headers)[0], 202)
                result = wait_for(headers, 'restoring')
                self.assertEqual(result['state'], 'error' if stale else 'complete')
        self.assertEqual(self.request('GET', '/files/old.txt')[0], 404)
        self.assertEqual(self.request('GET', '/files/changed.txt')[0], 404)
        self.assertEqual(self.request('GET', '/files/new.txt')[2], b'from backup')

    def test_backup_check_preserves_smb_connection_settings(self):
        client = Mock()
        options = {'port': 1446}
        remote = r'\\127.0.0.1\share\backup'
        remote_file = remote + r'\check.txt'
        client.scandir.return_value = nullcontext([SimpleNamespace(name='check.txt', path=remote_file)])
        client.stat.return_value = SimpleNamespace(st_mode=stat.S_IFREG, st_size=5, st_mtime_ns=3,
                                                  st_ino=2, st_file_attributes=0)
        client.open_file.return_value = io.BytesIO(b'check')
        with patch('file_restore.backup_share', return_value=nullcontext((client, remote, options))):
            self.assertEqual(stage_backup(Path('unused'), Path(self.directory)), (1, 0, 5))
        self.assertEqual((Path(self.directory) / 'check.txt').read_bytes(), b'check')
        self.assertEqual(client.stat.call_count, 2)
        client.stat.assert_called_with(remote_file, follow_symlinks=False, port=1446)

    def test_backup_status_round_trips_flat_and_scheduled_records(self):
        files = file_links.FileLinks(Path(self.directory) / 'uploads')
        config = Path(self.directory) / 'unused.json'
        record = Path(self.directory) / '.backup-status.json'
        summary = {'finished_at': '2026-12-23T16:02:54+00:00', 'count': 377}
        scheduled = {'last_backup': summary, 'history': [summary], 'next_run': '2026-12-24T16:00:00Z'}
        for saved in (summary, scheduled):
            with self.subTest(saved=saved):
                record.write_text(json.dumps(saved), encoding='utf-8')
                manager = FileBackup(files, config)
                self.assertEqual(manager.snapshot()['last_backup'], summary)
                with patch('file_backup.copy_to_share', return_value=(1, 20)):
                    manager.run()
                updated = manager.snapshot()['last_backup']
                self.assertEqual(updated['count'], 1)
                expected = {**scheduled, 'last_backup': updated} if saved is scheduled else updated
                self.assertEqual(json.loads(record.read_text(encoding='utf-8')), expected)
                self.assertEqual(FileBackup(files, config).snapshot()['last_backup'], updated)

    def test_backup_reports_progress_details_and_byte_counts(self):
        self.assertEqual(self.upload('first.txt', b'1234', 'docs')[0], 201)
        self.assertEqual(self.upload('second.txt', b'567890', 'docs')[0], 201)
        updates = []
        client = Mock()
        client.open_file.side_effect = lambda *_args, **_kwargs: io.BytesIO()
        remote = r'\\127.0.0.1\share\backup'
        with patch('file_backup.backup_share', return_value=nullcontext((client, remote, {}))):
            count, total_bytes = copy_to_share(server.file_links, Path('unused'), on_progress=updates.append)
        self.assertEqual((count, total_bytes), (2, 10))
        self.assertEqual(updates[0]['phase'], 'connecting')
        self.assertEqual((updates[0]['total_files'], updates[0]['total_bytes']), (2, 10))
        self.assertTrue(any(item['current'] == 'docs/first.txt' and item['bytes'] == 4 for item in updates))
        self.assertEqual(updates[-1]['count'], 2)
        self.assertEqual(updates[-1]['bytes'], 10)
        self.assertEqual(updates[-1]['current'], 'docs/second.txt')

    def test_delete_file_preflights_and_rejects_the_root(self):
        endpoint = '/api/files/delete'
        self.assertEqual(self.upload('old.txt', b'old')[0], 201)
        for path in ('/files/', '/files/%2e%2e/old.txt'):
            self.assertEqual(self.request('GET', endpoint, headers={'X-Mimi-Delete-Path': path})[0], 400)
        headers = {'X-Mimi-Delete-Path': '/files/old.txt'}
        self.assertEqual(self.request('DELETE', endpoint, headers=headers)[0], 409)
        status, _, body = self.request('GET', endpoint, headers=headers)
        self.assertEqual(status, 200)
        review = json.loads(body)
        self.assertEqual((review['kind'], review['files'], review['folders']), ('file', 1, 0))
        self.assertEqual(self.request('GET', '/files/old.txt')[2], b'old')
        headers.update({'X-Mimi-Delete-Token': review['token'], 'X-Mimi-Delete-Confirm': 'confirm'})
        self.assertEqual(self.request('DELETE', endpoint, headers=headers)[0], 200)
        self.assertEqual(self.request('GET', '/files/old.txt')[0], 404)

    def test_delete_folder_warns_about_contents_and_rejects_stale_review(self):
        endpoint = '/api/files/delete'
        self.assertEqual(self.upload('keep.txt', b'keep')[0], 201)
        for index in range(10):
            self.assertEqual(self.upload(f'{index}.txt', b'nested', 'old/nested')[0], 201)
        headers = {'X-Mimi-Delete-Path': '/files/old'}
        review = json.loads(self.request('GET', endpoint, headers=headers)[2])
        self.assertEqual((review['files'], review['folders']), (10, 1))
        self.assertTrue(review['typed_confirmation'])
        headers.update({'X-Mimi-Delete-Token': review['token'], 'X-Mimi-Delete-Confirm': 'confirm'})
        self.assertEqual(self.request('DELETE', endpoint, headers=headers)[0], 400)
        self.assertEqual(self.upload('new.txt', b'new', 'old')[0], 201)
        headers['X-Mimi-Delete-Confirm'] = 'DELETE'
        self.assertEqual(self.request('DELETE', endpoint, headers=headers)[0], 409)
        self.assertEqual(self.request('GET', '/files/old/nested/0.txt')[0], 200)
        review = json.loads(self.request('GET', endpoint, headers=headers)[2])
        self.assertEqual(review['files'], 11)
        headers['X-Mimi-Delete-Token'] = review['token']
        self.assertEqual(self.request('DELETE', endpoint, headers=headers)[0], 200)
        self.assertEqual(self.request('GET', '/files/old/new.txt')[0], 404)
        self.assertEqual(self.request('GET', '/files/keep.txt')[2], b'keep')

    def enter_patch(self, context):
        context.start()
        self.addCleanup(context.stop)

    def test_upload_past_former_total_quota(self):
        # Simulate six 90 MiB files without allocating their contents.
        existing = {Path(self.directory) / f'{i}.bin' for i in range(6)}
        for path in existing:
            path.touch()
        original_stat = Path.stat

        def simulated_stat(path, *args, **kwargs):
            if path in existing:
                return SimpleNamespace(st_mode=stat.S_IFREG, st_size=90 * 1024 * 1024)
            return original_stat(path, *args, **kwargs)

        with patch.object(Path, 'stat', simulated_stat):
            self.assertEqual(self.upload('next.txt', b'abc')[0], 201)
        self.assertEqual(self.request('GET', '/files/next.txt')[2], b'abc')

    def test_upload_requires_custom_header_and_enforces_storage_limits(self):
        self.assertEqual(self.request('POST', '/api/files', b'x')[0], 400)
        with patch.object(file_links, 'MAX_FILE_BYTES', 2):
            self.assertEqual(self.upload('big.txt', b'abc')[0], 413)
        self.assertEqual(self.upload('first.txt', b'ab', 'nested')[0], 201)
        with patch.object(file_links, 'MAX_FILES', 1):
            self.assertEqual(self.upload('empty.txt', b'')[0], 507)
        with patch.object(file_links, 'MAX_FOLDERS', 1):
            self.assertEqual(self.upload('file.txt', b'a', 'new-folder')[0], 507)
        self.assertFalse((Path(self.directory) / 'new-folder').exists())
        self.assertEqual(len(list(Path(self.directory).rglob('*.txt'))), 1)

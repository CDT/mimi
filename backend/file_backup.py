"""Copy the uploaded file tree to a configured SMB destination."""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import ntpath
import os
from pathlib import Path
import shutil
import sys
import tempfile
from threading import Lock, Thread
from uuid import uuid4


class BackupError(Exception):
    pass


def read_config(config_path):
    try:
        return json.loads(config_path.read_text(encoding='utf-8'))
    except FileNotFoundError:
        raise BackupError('The backup share is not configured on this server.') from None


@contextmanager
def backup_share(config_path):
    dependencies = str(Path(__file__).with_name('smb-deps'))
    if Path(dependencies).is_dir() and dependencies not in sys.path:
        sys.path.append(dependencies)
    config = read_config(config_path)
    try:
        import smbclient
    except ImportError:
        raise BackupError('SMB support is not installed on this server.') from None

    destination = ntpath.normpath(config['path'])
    parts = destination.lstrip('\\').split('\\')
    if not destination.startswith('\\\\') or len(parts) < 3:
        raise BackupError('Configure a backup folder inside an SMB share.')
    server = parts[0]
    options = {
        'username': config['username'],
        'password': config['password'],
        'port': config.get('port', 445),
        'connection_timeout': 10,
        'connection_cache': {},
        'auth_protocol': 'ntlm',
    }
    try:
        yield smbclient, destination, options
    finally:
        try:
            smbclient.delete_session(server, port=options['port'],
                                     connection_cache=options['connection_cache'], timeout=5)
        except Exception:
            pass


def copy_to_share(files, config_path, on_progress=None):
    items = files.snapshot_paths()
    folded = [item.as_posix().casefold() for item, _ in items]
    if len(set(folded)) != len(folded):
        raise BackupError('Some names differ only by case. Rename them before backing up to the share.')
    file_sizes = {}
    total_files = 0
    total_bytes = 0
    for relative, is_directory in items:
        if not is_directory:
            total_files += 1
            try:
                size = (files.directory / relative).stat().st_size
            except OSError:
                size = 0
            file_sizes[relative] = size
            total_bytes += size

    def report(phase, count=0, copied_bytes=0, current=None):
        if on_progress:
            on_progress({
                'phase': phase,
                'count': count,
                'total_files': total_files,
                'bytes': copied_bytes,
                'total_bytes': total_bytes,
                'current': current,
            })

    report('connecting')
    count = 0
    copied_bytes = 0
    with backup_share(config_path) as (smbclient, destination, options):
        smbclient.makedirs(destination, exist_ok=True, **options)
        for relative, is_directory in items:
            target = ntpath.join(destination, *relative.parts)
            if is_directory:
                report('copying', count, copied_bytes, relative.as_posix() + '/')
                smbclient.makedirs(target, exist_ok=True, **options)
                continue
            current_path = relative.as_posix()
            report('copying', count, copied_bytes, current_path)
            temporary = ntpath.join(ntpath.dirname(target), '.mimi-backup-' + uuid4().hex)
            file_copied = 0
            try:
                with (files.directory / relative).open('rb') as source:
                    with smbclient.open_file(temporary, mode='xb', **options) as output:
                        while True:
                            chunk = source.read(1024 * 1024)
                            if not chunk:
                                break
                            output.write(chunk)
                            file_copied += len(chunk)
                            report('copying', count, min(total_bytes, copied_bytes + file_copied), current_path)
                smbclient.replace(temporary, target, **options)
            except Exception:
                try:
                    smbclient.remove(temporary, **options)
                except Exception:
                    pass
                raise
            count += 1
            copied_bytes = min(total_bytes, copied_bytes + max(file_copied, file_sizes.get(relative, 0)))
            report('copying', count, copied_bytes, current_path)
    return count, total_bytes


def timestamp():
    return datetime.now(timezone.utc).isoformat()


class FileBackup:
    def __init__(self, files, config_path):
        self.files = files
        self.config_path = Path(config_path)
        self.lock = Lock()
        self.status = {'state': 'idle'}
        self.record = files.directory.parent / '.backup-status.json'
        try:
            saved = json.loads(self.record.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            saved = None
        # Scheduled backups store the summary alongside history and next_run.
        self.schedule_record = saved if isinstance(saved, dict) and 'last_backup' in saved else None
        last = self.schedule_record['last_backup'] if self.schedule_record else saved
        self.last_backup = last if isinstance(last, dict) else None
        self.restore = None

    def snapshot(self):
        try:
            config = read_config(self.config_path)
            destination = config.get('display_path', config['path'])
        except (BackupError, OSError, ValueError, KeyError):
            destination = None
        with self.lock:
            return {**self.status, 'destination': destination, 'last_backup': self.last_backup,
                    'restore_in_progress': bool(self.restore and self.restore.active)}

    def start(self):
        with self.lock:
            if self.status['state'] == 'running' or (self.restore and self.restore.active):
                return False
            self.status = {
                'state': 'running',
                'phase': 'preparing',
                'count': 0,
                'total_files': 0,
                'bytes': 0,
                'total_bytes': 0,
                'current': None,
            }
            Thread(target=self.run, daemon=True).start()
            return True

    def _update_progress(self, progress):
        with self.lock:
            if self.status.get('state') == 'running':
                self.status = {'state': 'running', **progress}

    def run(self):
        try:
            count, total_bytes = copy_to_share(self.files, self.config_path, on_progress=self._update_progress)
            result = {'state': 'complete', 'count': count, 'bytes': total_bytes, 'finished_at': timestamp()}
        except BackupError as error:
            result = {'state': 'error', 'error': str(error)}
        except Exception as error:
            print('SMB backup failed:', type(error).__name__, flush=True)
            result = {'state': 'error', 'error': 'Could not write to the backup share. Check the connection and share permissions.'}
        with self.lock:
            self.status = result
            if result['state'] == 'complete':
                self.last_backup = {'finished_at': result['finished_at'], 'count': result['count']}
                self.save_record()

    def save_record(self):
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=self.record.parent,
                                             prefix='.backup-status-', delete=False) as output:
                temporary = Path(output.name)
                record = self.last_backup
                if self.schedule_record:
                    record = {**self.schedule_record, 'last_backup': self.last_backup}
                json.dump(record, output)
            os.replace(temporary, self.record)
        except OSError as error:
            print('Could not save backup status:', type(error).__name__, flush=True)
        finally:
            if temporary:
                temporary.unlink(missing_ok=True)

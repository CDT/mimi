"""Review an SMB backup and replace the upload tree only after confirmation."""
import ctypes
import filecmp
import ntpath
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import sys
import tempfile
from threading import Thread, Timer
from urllib.parse import quote

from file_backup import BackupError, backup_share, timestamp
from file_links import (
    MAX_FILE_BYTES, MAX_FILES, MAX_FOLDERS, MAX_STORAGE_BYTES, decode_name, folder_parts,
)

REVIEW_SECONDS = 600
SMB_REPARSE_POINT = 0x400


def stage_backup(config, stage):
    count = folders = size = 0

    def visit(client, remote, relative, options):
        nonlocal count, folders, size
        with client.scandir(remote, **options) as entries:
            for entry in entries:
                name = entry.name
                if re.fullmatch(r'\.mimi-backup-[0-9a-f]{32}', name):
                    continue
                try:
                    decode_name(quote(name, safe=''))
                    path = relative / name
                except ValueError:
                    raise BackupError('The backup contains an unsupported name.') from None
                info = client.stat(entry.path, follow_symlinks=False, **options)
                if info.st_file_attributes & SMB_REPARSE_POINT:
                    raise BackupError('The backup contains a linked file or folder. Restore stopped.')
                if stat.S_ISDIR(info.st_mode):
                    try:
                        folder_parts(quote(path.as_posix()))
                    except ValueError:
                        raise BackupError('The backup contains an unsupported folder path.') from None
                target = stage / path
                if stat.S_ISDIR(info.st_mode):
                    folders += 1
                    if folders > MAX_FOLDERS:
                        raise BackupError('The backup exceeds the folder limit.')
                    target.mkdir()
                    visit(client, entry.path, path, options)
                elif stat.S_ISREG(info.st_mode):
                    count += 1
                    size += info.st_size
                    if count > MAX_FILES or size > MAX_STORAGE_BYTES or info.st_size > MAX_FILE_BYTES:
                        raise BackupError('The backup exceeds the server’s file or storage limits.')
                    remaining = info.st_size
                    with client.open_file(entry.path, 'rb', share_access='r', **options) as source:
                        with target.open('xb') as output:
                            while remaining:
                                chunk = source.read(min(remaining, 1024 * 1024))
                                if not chunk:
                                    raise BackupError('A backup file ended before its expected size.')
                                output.write(chunk)
                                remaining -= len(chunk)
                            if source.read(1):
                                raise BackupError('A backup file changed size during the check.')
                    current = client.stat(entry.path, follow_symlinks=False, **options)
                    if current.st_file_attributes & SMB_REPARSE_POINT or (
                            current.st_size, current.st_mtime_ns, current.st_ino) != (
                            info.st_size, info.st_mtime_ns, info.st_ino):
                        raise BackupError('A backup file changed during the check. Check again.')
                else:
                    raise BackupError('The backup contains an unsupported file type.')

    with backup_share(config) as (client, destination, options):
        visit(client, destination, Path(), options)
    if not count:
        raise BackupError('The backup has no files. Restore was blocked to prevent an empty replacement.')
    return count, folders, size


def inventory(files):
    result = {}
    for relative, is_directory in files.snapshot_paths():
        info = (files.directory / relative).stat()
        result[relative] = (is_directory, info.st_size, info.st_mtime_ns, info.st_ino)
    return result


def changes(files, current, staged, stage):
    result = {group: [] for group in ('added', 'replaced', 'removed', 'unchanged')}
    for relative in sorted(current.keys() | staged.keys()):
        old, new = current.get(relative), staged.get(relative)
        label = relative.as_posix()
        if old and not new:
            result['removed'].append(label + ('/' if old[0] else ''))
        elif new and not old:
            result['added'].append(label + ('/' if new[0] else ''))
        elif old[0] != new[0]:
            result['replaced'].append(label)
        elif old[0] or filecmp.cmp(files.directory / relative, stage / relative, shallow=False):
            result['unchanged'].append(label + ('/' if old[0] else ''))
        else:
            result['replaced'].append(label)
    return result


def replace_tree(live, stage):
    if not live.exists():
        stage.rename(live)
        return
    if sys.platform.startswith('linux'):
        # Exchange both directories in one filesystem operation so the live path stays valid.
        rename_exchange = ctypes.CDLL(None, use_errno=True).renameat2
        rename_exchange.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        rename_exchange.restype = ctypes.c_int
        if rename_exchange(-100, os.fsencode(live), -100, os.fsencode(stage), 2) != 0:
            code = ctypes.get_errno()
            raise OSError(code, os.strerror(code))
        return
    previous = stage.parent / 'previous'
    live.rename(previous)
    try:
        stage.rename(live)
    except OSError:
        previous.rename(live)
        raise


class FileRestore:
    def __init__(self, backup):
        self.backup = backup
        self.files = backup.files
        self.lock = backup.lock
        self.state = 'idle'
        self.token = ''
        self.details = {}
        self.staging = None
        self.original = None
        backup.restore = self

    @property
    def active(self):
        return self.state in ('checking', 'ready', 'restoring')

    def snapshot(self, token):
        with self.lock:
            if not re.fullmatch(r'[0-9a-f]{48}', token) or not secrets.compare_digest(self.token, token):
                return None
            return {'state': self.state, **self.details}

    def start(self):
        with self.lock:
            if self.active or self.backup.status['state'] == 'running':
                return None
            self.token = secrets.token_hex(24)
            self.state = 'checking'
            self.details = {}
            Thread(target=self.check, daemon=True).start()
            return self.token

    def check(self):
        staging = None
        try:
            staging = Path(tempfile.mkdtemp(prefix='.restore-', dir=self.files.directory.parent))
            stage = staging / 'uploads'
            stage.mkdir(mode=0o700)
            count, folders, size = stage_backup(self.backup.config_path, stage)
            staged = inventory(type(self.files)(stage))
            with self.files.uploading:
                original = inventory(self.files)
                review = changes(self.files, original, staged, stage)
            with self.lock:
                self.staging = staging
                self.original = original
                self.details = {'count': count, 'folders': folders, 'bytes': size, 'changes': review}
                self.state = 'ready'
                timer = Timer(REVIEW_SECONDS, self.cancel, args=(self.token,))
                timer.daemon = True
                timer.start()
        except Exception as error:
            if staging:
                shutil.rmtree(staging, ignore_errors=True)
            self.fail(error, 'Could not check the backup. No uploaded files were changed.')

    def cancel(self, token):
        with self.lock:
            if self.state != 'ready' or self.token != token:
                return False
            staging, self.staging = self.staging, None
            self.state = 'cancelled'
            self.details = {}
        shutil.rmtree(staging, ignore_errors=True)
        return True

    def confirm(self, token):
        with self.lock:
            if self.state != 'ready' or self.token != token:
                return False
            self.state = 'restoring'
            Thread(target=self.apply, daemon=True).start()
            return True

    def fail(self, error, fallback):
        if not isinstance(error, BackupError):
            print('SMB restore failed:', type(error).__name__, flush=True)
        with self.lock:
            self.state = 'error'
            self.details = {'error': str(error) if isinstance(error, BackupError) else fallback}

    def apply(self):
        staging = self.staging
        try:
            with self.files.uploading, self.files.archiving, self.files.viewing:
                if inventory(self.files) != self.original:
                    raise BackupError('Uploaded files changed after the check. Check the backup again before restoring.')
                replace_tree(self.files.directory, staging / 'uploads')
        except Exception as error:
            if not self.files.directory.exists() and (staging / 'previous').is_dir():
                print('Restore recovery directory:', staging / 'previous', flush=True)
                self.fail(error, 'Could not replace the uploaded files. Previous files remain in local recovery storage.')
                return
            shutil.rmtree(staging, ignore_errors=True)
            self.fail(error, 'Could not replace the uploaded files.')
        else:
            shutil.rmtree(staging, ignore_errors=True)
            with self.lock:
                self.state = 'complete'
                self.details = {'count': self.details['count'], 'finished_at': timestamp()}

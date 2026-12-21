"""Persistent uploads and direct HTTP file responses."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import tempfile
from threading import Lock, RLock
from urllib.parse import quote, unquote
from zipfile import ZIP_DEFLATED, ZipFile

MAX_FILE_BYTES = 100 * 1024 * 1024
MAX_STORAGE_BYTES = 512 * 1024 * 1024
MAX_FILES = 1000
MAX_FOLDERS = 1000
MAX_FOLDER_DEPTH = 12
MAX_NAME_BYTES = 180
LARGE_DELETE_COUNT = 10
CHUNK_SIZE = 64 * 1024
INLINE_TYPES = {
    '.avif': 'image/avif', '.gif': 'image/gif', '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
    '.mp3': 'audio/mpeg', '.oga': 'audio/ogg', '.opus': 'audio/ogg',
    '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
    '.pdf': 'application/pdf',
}


def decode_name(encoded):
    name = unquote(encoded, errors='strict')
    if (not name or name in ('.', '..') or name.endswith((' ', '.'))
            or len(name.encode('utf-8')) > MAX_NAME_BYTES
            or name.lower().startswith('.upload-')
            or re.fullmatch(r'(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])', name.split('.')[0],
                            re.IGNORECASE)
            or re.search(r'[<>:"/\\|?*\x00-\x1f\x7f]', name)):
        raise ValueError('Invalid filename')
    return name


def next_upload_path(target):
    stem, extension = os.path.splitext(target.name)
    for index in range(1, MAX_FILES + MAX_FOLDERS + 2):
        suffix = f' ({index}){extension}'
        limit = MAX_NAME_BYTES - len(suffix.encode('utf-8'))
        if limit < 1:
            break
        name = stem.encode('utf-8')[:limit].decode('utf-8', 'ignore') + suffix
        candidate = target.with_name(name)
        if not os.path.lexists(candidate):
            return candidate
    raise FileExistsError


def folder_parts(encoded):
    if not encoded:
        return []
    parts = [decode_name(part) for part in encoded.split('/')]
    if len(parts) > MAX_FOLDER_DEPTH or len('/'.join(parts).encode('utf-8')) > 1024:
        raise ValueError('Folder path is too long')
    return parts


def byte_range(value, size):
    match = re.fullmatch(r'bytes=([0-9]{0,19})-([0-9]{0,19})', value)
    if not match:
        return None
    first, last = match.groups()
    if not first:
        if not last or int(last) == 0 or size == 0:
            raise ValueError('Unsatisfiable range')
        return max(0, size - int(last)), size - 1
    start, end = int(first), min(size - 1, int(last)) if last else size - 1
    if start > end:
        raise ValueError('Unsatisfiable range')
    return start, end


class FileLinks:
    def __init__(self, directory):
        self.directory = Path(directory).resolve()
        self.uploading = Lock()
        self.archiving = Lock()
        self.viewing = RLock()
        self.delete_key = secrets.token_bytes(32)

    def destination(self, parts):
        path = self.directory.joinpath(*parts)
        if path.resolve() != path:
            raise ValueError('Symbolic links are not file destinations')
        return path

    def file_path(self, url_path):
        if not url_path.startswith('/files/'):
            raise ValueError
        relative = url_path.removeprefix('/files/')
        if relative.startswith('/'):
            raise ValueError
        folder, _, encoded = relative.rpartition('/')
        return self.destination([*folder_parts(folder), decode_name(encoded)])

    def usage(self):
        folders = files = total = 0
        for current, dirs, names in os.walk(self.directory):
            folders += len(dirs)
            for name in names:
                path = Path(current) / name
                if not path.is_symlink() and path.is_file():
                    files += 1
                    total += path.stat().st_size
        return folders, files, total

    def tree(self, handler):
        try:
            with self.viewing:
                entries = self.list_entries(self.directory, [])
        except OSError:
            handler.send_json({'error': 'Could not load uploaded files.'}, 503)
            return
        handler.send_json({'entries': entries})

    def list_entries(self, directory, parts):
        folders, files = [], []
        try:
            entries = sorted(directory.iterdir(), key=lambda entry: (entry.name.casefold(), entry.name))
        except FileNotFoundError:
            return []
        for entry in entries:
            if entry.is_symlink():
                continue
            try:
                segment = quote(entry.name)
                decode_name(segment)
            except ValueError:
                continue
            if entry.resolve() != entry:
                continue
            encoded = [*parts, segment]
            relative = '/'.join(encoded)
            item = {'name': entry.name, 'path': '/files/' + relative}
            if entry.is_dir():
                try:
                    folder_parts(relative)
                except ValueError:
                    continue
                item['children'] = self.list_entries(entry, encoded)
                folders.append(item)
            elif entry.is_file():
                files.append(item)
        return folders + files

    def snapshot_paths(self):
        def visit(entries, parent):
            for entry in entries:
                relative = parent / entry['name']
                children = entry.get('children')
                yield relative, children is not None
                if children is not None:
                    yield from visit(children, relative)

        with self.viewing:
            return list(visit(self.list_entries(self.directory, []), Path()))

    def deletion_review(self, target):
        records = []
        counts = {'files': 0, 'folders': 0}

        def visit(path):
            info = path.lstat()
            directory = stat.S_ISDIR(info.st_mode)
            if not (directory or stat.S_ISREG(info.st_mode)):
                raise ValueError('Only regular files and folders can be deleted.')
            counts['folders' if directory else 'files'] += 1
            records.append((path.relative_to(self.directory).as_posix(), info.st_mode,
                            info.st_size, info.st_mtime_ns, info.st_ino))
            if directory:
                for child in sorted(path.iterdir()):
                    visit(child)
            return directory

        directory = visit(target)
        if directory:
            counts['folders'] -= 1
        digest = hmac.new(self.delete_key, json.dumps(records).encode(), hashlib.sha256).hexdigest()
        return {'kind': 'folder' if directory else 'file', 'name': target.name,
                'typed_confirmation': directory and sum(counts.values()) >= LARGE_DELETE_COUNT,
                'token': digest, **counts}

    def delete(self, handler, review_only=False):
        encoded_path = handler.headers.get('X-Mimi-Delete-Path', '')
        try:
            target = self.file_path(encoded_path)
        except (ValueError, OSError, RuntimeError):
            handler.send_json({'error': 'Choose an uploaded file or folder.'}, 400)
            return
        if not self.uploading.acquire(blocking=False):
            handler.send_json({'error': 'Another file operation is in progress. Try again shortly.'}, 409)
            return
        if not review_only and not self.archiving.acquire(blocking=False):
            self.uploading.release()
            handler.send_json({'error': 'Wait for the ZIP download to finish before deleting.'}, 409)
            return
        trash = None
        try:
            with self.viewing:
                review = self.deletion_review(target)
                if review_only:
                    handler.send_json(review)
                    return
                token = handler.headers.get('X-Mimi-Delete-Token', '')
                if not re.fullmatch(r'[0-9a-f]{64}', token) or not hmac.compare_digest(review['token'], token):
                    handler.send_json({'error': 'The selected files changed. Reopen the delete warning and review them again.'}, 409)
                    return
                expected = 'DELETE' if review['typed_confirmation'] else 'confirm'
                if handler.headers.get('X-Mimi-Delete-Confirm') != expected:
                    handler.send_json({'error': 'Confirm the deletion first.'}, 400)
                    return
                trash = Path(tempfile.mkdtemp(prefix='.delete-', dir=self.directory.parent))
                target.rename(trash / 'item')
        except FileNotFoundError:
            handler.send_json({'error': 'That file or folder no longer exists.'}, 404)
            return
        except ValueError as error:
            handler.send_json({'error': str(error)}, 400)
            return
        except OSError:
            if trash:
                shutil.rmtree(trash, ignore_errors=True)
            handler.send_json({'error': 'The server could not remove that file or folder.'}, 503)
            return
        finally:
            if not review_only:
                self.archiving.release()
            self.uploading.release()

        try:
            shutil.rmtree(trash)
        except OSError:
            print('Deleted files awaiting local cleanup:', trash, flush=True)
            handler.send_json({'cleanup_pending': True})
            return
        handler.send_json({'deleted': True})

    def download(self, handler):
        if not self.archiving.acquire(blocking=False):
            handler.send_error(503, 'Another ZIP download is in progress.')
            return
        try:
            try:
                self.directory.mkdir(parents=True, mode=0o700, exist_ok=True)
                temporary = tempfile.TemporaryFile(prefix='.upload-zip-', dir=self.directory)
            except OSError:
                handler.send_error(503, 'Could not create the ZIP archive.')
                return
            with temporary as output:
                try:
                    with ZipFile(output, 'w', ZIP_DEFLATED, compresslevel=1) as archive:
                        for relative, _ in self.snapshot_paths():
                            archive.write(self.directory / relative, relative.as_posix())
                except (OSError, ValueError):
                    handler.send_error(503, 'Could not build the ZIP archive.')
                    return
                size = output.tell()
                output.seek(0)
                handler.send_response(200)
                handler.send_header('Content-Type', 'application/zip')
                handler.send_header('Content-Disposition', 'attachment; filename="mimi-files.zip"')
                handler.send_header('Content-Length', str(size))
                handler.send_header('Cache-Control', 'no-store')
                handler.end_headers()
                try:
                    shutil.copyfileobj(output, handler.wfile, CHUNK_SIZE)
                except (BrokenPipeError, ConnectionResetError):
                    pass
        finally:
            self.archiving.release()

    def ensure_folder(self, directory, folders):
        current = directory
        while current != self.directory and not current.is_dir():
            if current.exists():
                raise FileExistsError
            folders += 1
            current = current.parent
        if folders > MAX_FOLDERS:
            raise OverflowError
        directory.mkdir(parents=True, mode=0o700, exist_ok=True)

    def create_folder(self, handler):
        try:
            parts = folder_parts(handler.headers.get('X-Folder-Path', ''))
            if not parts:
                raise ValueError
            target = self.destination(parts)
        except (ValueError, OSError, RuntimeError):
            handler.send_json({'error': 'Enter a valid folder name.'}, 400)
            return

        if not self.uploading.acquire(blocking=False):
            handler.send_json({'error': 'Another file operation is in progress. Try again shortly.'}, 503)
            return
        try:
            if target.exists():
                raise FileExistsError
            folders, _, _ = self.usage()
            self.ensure_folder(target, folders)
        except (FileExistsError, NotADirectoryError):
            handler.send_json({'error': 'A file or folder already uses that path.'}, 409)
            return
        except OverflowError:
            handler.send_json({'error': 'Folder storage is full.'}, 507)
            return
        except OSError:
            handler.send_json({'error': 'The server could not create the folder.'}, 507)
            return
        finally:
            self.uploading.release()
        handler.send_json({'name': parts[-1], 'path': '/files/' + '/'.join(quote(part) for part in parts)}, 201)

    def upload(self, handler):
        handler.close_connection = True
        encoded = handler.headers.get('X-File-Name', '')
        if (handler.headers.get_content_type() != 'application/octet-stream'
                or not encoded or 'Transfer-Encoding' in handler.headers):
            handler.send_json({'error': 'Expected a file upload.'}, 400)
            return
        try:
            name = decode_name(encoded)
            parts = folder_parts(handler.headers.get('X-Folder-Path', ''))
            target = self.destination([*parts, name])
        except (ValueError, OSError, RuntimeError):
            handler.send_json({'error': 'Use a valid file name and folder path with / between folders.'}, 400)
            return
        lengths = handler.headers.get_all('Content-Length', [])
        if len(lengths) != 1 or not re.fullmatch(r'[0-9]{1,19}', lengths[0]):
            handler.send_json({'error': 'A valid file size is required.'}, 411)
            return
        size = int(lengths[0])
        if size > MAX_FILE_BYTES:
            handler.send_json({'error': 'The file exceeds the 100 MiB limit.'}, 413)
            return
        if not self.uploading.acquire(blocking=False):
            handler.send_json({'error': 'Another upload is in progress. Try again shortly.'}, 503)
            return

        temporary = None
        try:
            self.directory.mkdir(parents=True, mode=0o700, exist_ok=True)
            if target.exists():
                # Cards tabs opened before the update send no conflict header.
                is_card = (parts == ['Memory cards']
                           and INLINE_TYPES.get(target.suffix.lower(), '').startswith('image/'))
                default = 'rename' if is_card else 'reject'
                if handler.headers.get('X-File-Conflict', default) != 'rename':
                    raise FileExistsError
                # Choose under the upload lock. os.link still prevents overwrites.
                target = next_upload_path(target)
                name = target.name
            folders, files, total = self.usage()
            if files >= MAX_FILES or total + size > MAX_STORAGE_BYTES:
                handler.send_json({'error': 'File storage is full.'}, 507)
                return
            handler.connection.settimeout(30)
            with tempfile.NamedTemporaryFile(dir=self.directory, prefix='.upload-', delete=False) as output:
                temporary = Path(output.name)
                remaining = size
                while remaining:
                    chunk = handler.rfile.read(min(CHUNK_SIZE, remaining))
                    if not chunk:
                        handler.send_json({'error': 'The upload ended before the file was complete.'}, 400)
                        return
                    output.write(chunk)
                    remaining -= len(chunk)
            self.ensure_folder(target.parent, folders)
            os.link(temporary, target)
        except (FileExistsError, NotADirectoryError):
            handler.send_json({'error': 'A file or folder already uses that path.'}, 409)
            return
        except OverflowError:
            handler.send_json({'error': 'Folder storage is full.'}, 507)
            return
        except TimeoutError:
            handler.send_json({'error': 'The upload timed out.'}, 408)
            return
        except OSError:
            handler.send_json({'error': 'The server could not store the file.'}, 507)
            return
        finally:
            try:
                if temporary is not None:
                    temporary.unlink(missing_ok=True)
            finally:
                self.uploading.release()

        path = '/files/' + '/'.join(quote(part) for part in [*parts, name])
        handler.send_json({'name': name, 'size': size, 'path': path}, 201)

    def serve(self, handler, path, head=False):
        try:
            with self.viewing:
                target = self.file_path(path)
                if not target.is_file():
                    raise FileNotFoundError
                file = target.open('rb')
                name = target.name
        except (ValueError, OSError, RuntimeError):
            handler.send_error(404)
            return
        with file:
            size = os.fstat(file.fileno()).st_size
            try:
                span = byte_range(handler.headers.get('Range', ''), size)
            except ValueError:
                handler.send_response(416)
                handler.send_header('Content-Range', 'bytes */' + str(size))
                handler.send_header('Content-Length', '0')
                handler.end_headers()
                return
            content_type = INLINE_TYPES.get(Path(name).suffix.lower())
            start, end = span if span else (0, size - 1)
            remaining = end - start + 1
            handler.send_response(206 if span else 200)
            if span:
                handler.send_header('Content-Range', f'bytes {start}-{end}/{size}')
            handler.send_header('Content-Type', content_type or 'application/octet-stream')
            disposition = 'inline' if content_type else 'attachment'
            handler.send_header('Content-Disposition', f"{disposition}; filename*=UTF-8''{quote(name)}")
            handler.send_header('Content-Length', str(remaining))
            handler.send_header('Accept-Ranges', 'bytes')
            handler.send_header('Access-Control-Allow-Origin', '*')
            handler.send_header('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range')
            handler.send_header('Cross-Origin-Resource-Policy', 'cross-origin')
            handler.send_header('X-Content-Type-Options', 'nosniff')
            handler.end_headers()
            if not head:
                file.seek(start)
                try:
                    while remaining:
                        chunk = file.read(min(CHUNK_SIZE, remaining))
                        if not chunk:
                            break
                        handler.wfile.write(chunk)
                        remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass

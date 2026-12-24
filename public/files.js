const el = id => document.getElementById(id);
const panel = el('mimi-files');
const picker = el('mimi-file-input');
const list = el('mimi-file-list');
const status = el('mimi-file-status');
const treeStatus = el('mimi-file-tree-status');
const dialog = el('mimi-folder-dialog');
const folderName = el('mimi-folder-name');
const folderError = el('mimi-folder-error');
const folderSave = el('mimi-folder-save');
const folderCancel = el('mimi-folder-cancel');
const prefix = '/files/';
const maxFileBytes = 100 * 1024 * 1024;
const shapes = {
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  create: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 10v6m-3-3h6',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  file: 'M6 3h8l5 5v13H6z M14 3v6h5',
  link: 'M10 14l4-4 M8 15l-1 1a3 3 0 0 0 4 4l4-4a3 3 0 0 0 0-4 M16 9l1-1a3 3 0 0 0-4-4L9 8a3 3 0 0 0 0 4',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7m4-7v7',
  chevron: 'm9 6 6 6-6 6',
};
let uploadTarget = '';
let folderParent = '';
let busy = false;
let treeRequest = 0;

function icon(name) {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  const path = document.createElementNS(namespace, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', shapes[name]);
  svg.append(path);
  return svg;
}

function iconButton(name, title, label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mimi-browser-icon';
  button.title = title;
  button.setAttribute('aria-label', label);
  button.append(icon(name));
  button.addEventListener('click', action);
  return button;
}

function folderActions(path) {
  const actions = document.createElement('div');
  actions.className = 'mimi-browser-actions';
  const location = path ? decodeURIComponent(path.slice('/files'.length)) : '/';
  const create = iconButton('create', 'Create folder', 'Create folder in ' + location, () => {
    folderParent = path;
    folderName.value = '';
    folderError.textContent = '';
    el('mimi-folder-parent').textContent = location;
    dialog.showModal();
  });
  const upload = iconButton('upload', 'Upload file', 'Upload file to ' + location, () => {
    uploadTarget = path;
    picker.click();
  });
  for (const button of [create, upload]) {
    button.dataset.fileMutation = '';
    button.disabled = busy;
    actions.append(button);
  }
  if (path) actions.append(deleteButton(path, 'folder'));
  return actions;
}

function setBusy(value) {
  busy = value;
  for (const button of panel.querySelectorAll('[data-file-mutation]')) button.disabled = busy;
}

function isFileLink(file) {
  if (typeof file?.name !== 'string' || typeof file.path !== 'string' || !file.path.startsWith(prefix)) return false;
  try {
    const parts = file.path.slice(prefix.length).split('/').map(decodeURIComponent);
    return parts.at(-1) === file.name && parts.every(part => part && part !== '.' && part !== '..'
      && !part.includes('/') && !part.includes('\\'))
      && new URL(file.path, location.origin).pathname === file.path;
  } catch {
    return false;
  }
}

function fileRow(file) {
  const item = document.createElement('li');
  const row = document.createElement('div');
  row.className = 'mimi-browser-row mimi-browser-file';
  const open = document.createElement('a');
  open.className = 'mimi-browser-name';
  open.href = new URL(file.path, location.origin).href;
  open.textContent = file.name;
  open.target = '_blank';
  open.rel = 'noopener';
  const field = document.createElement('input');
  field.className = 'mimi-browser-copy';
  field.readOnly = true;
  field.value = open.href;
  field.hidden = true;
  field.setAttribute('aria-label', 'Link for ' + file.name);
  const copy = iconButton('link', 'Copy link', 'Copy link for ' + file.name, async () => {
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      field.hidden = false;
      field.focus();
      field.select();
      if (!document.execCommand?.('copy')) {
        status.textContent = 'Link selected. Copy it manually.';
        return;
      }
      field.hidden = true;
      copy.focus();
    }
    status.textContent = 'Copied link for ' + file.name + '.';
  });
  const actions = document.createElement('div');
  actions.className = 'mimi-browser-actions';
  actions.append(copy, deleteButton(file.path, 'file'));
  row.append(icon('file'), open, actions);
  item.append(row, field);
  return item;
}

function treeRows(entries, openFolders) {
  const rows = document.createDocumentFragment();
  for (const entry of entries) {
    if (!isFileLink(entry)) continue;
    if (!Array.isArray(entry.children)) {
      rows.append(fileRow(entry));
      continue;
    }
    const item = document.createElement('li');
    const row = document.createElement('div');
    row.className = 'mimi-browser-row';
    const branch = document.createElement('button');
    branch.type = 'button';
    branch.className = 'mimi-browser-branch';
    branch.dataset.path = entry.path;
    const name = document.createElement('span');
    name.className = 'mimi-browser-name';
    name.textContent = entry.name;
    branch.append(icon('chevron'), icon('folder'), name);
    const children = document.createElement('ul');
    children.className = 'mimi-browser-list';
    children.append(treeRows(entry.children, openFolders));
    children.hidden = !openFolders.has(entry.path);
    branch.setAttribute('aria-expanded', String(!children.hidden));
    branch.addEventListener('click', () => {
      children.hidden = !children.hidden;
      branch.setAttribute('aria-expanded', String(!children.hidden));
    });
    row.append(branch, folderActions(entry.path));
    item.append(row, children);
    rows.append(item);
  }
  return rows;
}

async function loadTree(expand = '') {
  const request = ++treeRequest;
  treeStatus.textContent = '';
  list.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/files', {signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error();
    const {entries} = await response.json();
    if (!Array.isArray(entries)) throw new Error();
    if (request !== treeRequest) return;

    const openFolders = new Set(
      [...list.querySelectorAll('[aria-expanded="true"]')].map(branch => branch.dataset.path)
    );
    const parts = expand.split('/');
    for (let length = 3; length <= parts.length; length++) {
      openFolders.add(parts.slice(0, length).join('/'));
    }
    list.replaceChildren(treeRows(entries, openFolders));
  } catch {
    if (request === treeRequest) treeStatus.textContent = 'Could not load files. Reload the page to try again.';
  } finally {
    if (request === treeRequest) list.removeAttribute('aria-busy');
  }
}

async function fileRequest(options) {
  const response = await fetch('/api/files', options).catch(() => { throw new Error('Could not reach the file server.'); });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || 'File request failed (HTTP ' + response.status + ').');
  if (!isFileLink(result)) throw new Error('The server returned an invalid path.');
  return result;
}

folderCancel.addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => {
  if (folderSave.disabled) event.preventDefault();
});
el('mimi-folder-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  const name = folderName.value.trim();
  if (!name || name.includes('/')) {
    folderError.textContent = 'Enter one folder name without slashes.';
    return;
  }
  const parent = folderParent.slice(prefix.length);
  setBusy(true);
  folderSave.disabled = folderCancel.disabled = true;
  folderError.textContent = '';
  try {
    const {path} = await fileRequest({
      method: 'PUT',
      headers: {'X-Folder-Path': [parent, encodeURIComponent(name)].filter(Boolean).join('/')},
    });
    dialog.close();
    status.textContent = 'Created ' + name + '.';
    await loadTree(path);
  } catch (error) {
    folderError.textContent = error.message;
  } finally {
    folderSave.disabled = folderCancel.disabled = false;
    setBusy(false);
  }
});

picker.addEventListener('change', async () => {
  const files = [...picker.files];
  const path = uploadTarget;
  picker.value = '';
  if (!files.length || busy) return;
  setBusy(true);
  const failures = [];
  try {
    for (const [index, file] of files.entries()) {
      status.textContent = 'Uploading ' + (index + 1) + ' of ' + files.length + '…';
      try {
        if (file.size > maxFileBytes) throw new Error('Exceeds the 100 MiB limit.');
        await fileRequest({
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name),
            'X-File-Conflict': 'reject',
            'X-Folder-Path': path.slice(prefix.length),
          },
          body: file,
        });
      } catch (error) {
        failures.push(file.name + ' — ' + error.message);
      }
    }
    const count = files.length - failures.length;
    const summary = 'Uploaded ' + count + (count === 1 ? ' file.' : ' files.');
    status.textContent = [summary, ...failures].join('\n');
    if (count) await loadTree(path);
  } finally {
    setBusy(false);
  }
});

const backup = el('mimi-backup');
const backupStatus = el('mimi-backup-status');
const backupDestination = el('mimi-backup-destination');
const backupTime = el('mimi-backup-time');
const backupProgress = el('mimi-backup-progress');
const backupProgressSummary = el('mimi-backup-progress-summary');
const backupProgressPercent = el('mimi-backup-progress-percent');
const backupProgressBar = el('mimi-backup-progress-bar');
const backupProgressDetail = el('mimi-backup-progress-detail');
let backupPolling = false;

async function requestFiles(path, options = {}) {
  const response = await fetch('/api/files/' + path, {...options, signal: AbortSignal.timeout(10000)});
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Could not reach the file service.');
  return result;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KiB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MiB';
}

function showBackupProgress(result) {
  const running = result?.state === 'running';
  backupProgress.hidden = !running;
  if (!running) {
    backupProgressDetail.textContent = '';
    return;
  }
  const count = Number(result.count) || 0;
  const totalFiles = Number(result.total_files) || 0;
  const bytes = Number(result.bytes) || 0;
  const totalBytes = Number(result.total_bytes) || 0;
  let percent = 0;
  if (totalBytes > 0) percent = Math.round((bytes / totalBytes) * 100);
  else if (totalFiles > 0) percent = Math.round((count / totalFiles) * 100);
  percent = Math.max(0, Math.min(100, percent));

  if (result.phase === 'connecting') {
    backupProgressSummary.textContent = totalFiles
      ? 'Connecting to backup share (' + totalFiles + (totalFiles === 1 ? ' file' : ' files') + ', ' + formatBytes(totalBytes) + ')…'
      : 'Connecting to backup share…';
  } else if (totalFiles > 0) {
    backupProgressSummary.textContent = 'Copying ' + count + ' / ' + totalFiles
      + (totalFiles === 1 ? ' file' : ' files') + ' · ' + formatBytes(bytes) + ' / ' + formatBytes(totalBytes);
  } else {
    backupProgressSummary.textContent = 'Preparing backup…';
  }
  backupProgressPercent.textContent = percent + '%';
  backupProgressBar.value = percent;
  backupProgressDetail.textContent = result.current ? 'Current: ' + result.current : '';
}

function showBackupInfo(result) {
  backupDestination.textContent = result.destination || 'Not configured';
  const saved = result.last_backup;
  const last = saved?.last_backup !== undefined ? saved.last_backup : saved;
  if (last == null) {
    backupTime.textContent = 'No completed backup recorded';
    return;
  }
  const finished = Date.parse(last.finished_at);
  backupTime.textContent = Number.isFinite(finished) && Number.isInteger(last.count) && last.count >= 0
    ? new Date(finished).toLocaleString() + ' · ' + last.count + (last.count === 1 ? ' file' : ' files')
    : 'Unavailable';
}

async function pollBackup(initial) {
  if (backupPolling) return;
  backupPolling = true;
  backup.disabled = true;
  try {
    let result = initial;
    while (result.state === 'running') {
      showBackupProgress(result);
      await new Promise(resolve => setTimeout(resolve, 500));
      const response = await fetch('/api/files/backup', {signal: AbortSignal.timeout(10000)});
      if (!response.ok) throw new Error('Could not check backup status.');
      result = await response.json();
    }
    showBackupProgress(result);
    showBackupInfo(result);
    if (result.state !== 'complete') throw new Error(result.error || 'Backup did not complete.');
    const count = result.count;
    const size = Number.isFinite(result.bytes) ? ' (' + formatBytes(result.bytes) + ')' : '';
    backupStatus.textContent = 'Backed up ' + count + (count === 1 ? ' file' : ' files') + size + '.';
  } catch (error) {
    showBackupProgress(null);
    backupStatus.textContent = error.message;
  } finally {
    backupPolling = false;
    backup.disabled = false;
  }
}

async function loadBackupInfo() {
  try {
    const result = await requestFiles('backup');
    showBackupInfo(result);
    if (result.state === 'running') {
      backupStatus.textContent = '';
      pollBackup(result);
    }
  } catch {
    backupDestination.textContent = 'Unavailable';
    backupTime.textContent = 'Unavailable';
  }
}

backup.addEventListener('click', async () => {
  if (backupPolling) return;
  backup.disabled = true;
  backupStatus.textContent = '';
  showBackupProgress({state: 'running', phase: 'preparing'});
  try {
    const response = await fetch('/api/files/backup', {
      method: 'POST',
      headers: {'X-Mimi-Backup': '1'},
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok && response.status !== 409) throw new Error('Could not start the backup.');
    const result = await response.json();
    await pollBackup(result);
  } catch (error) {
    showBackupProgress(null);
    backupStatus.textContent = error.message;
    backup.disabled = false;
  }
});

const restoreDialog = el('mimi-restore-dialog');
const restoreStatus = el('mimi-restore-status');
const restoreReview = el('mimi-restore-review');
const restoreCheck = el('mimi-restore-check');
const restoreApply = el('mimi-restore-apply');
const restoreCancel = el('mimi-restore-cancel');
const restoreWord = el('mimi-restore-word');
const restoreConfirmation = el('mimi-restore-confirmation');
let restoreToken = '';
let canRestore = false;

function updateRestoreConfirmation(ready) {
  canRestore = ready;
  restoreConfirmation.hidden = restoreApply.hidden = !ready;
  restoreWord.value = '';
  restoreApply.disabled = true;
  restoreCheck.hidden = ready;
}

function showRestoreReview(result) {
  const total = document.createElement('p');
  const size = new Intl.NumberFormat(undefined, {maximumFractionDigits: 1}).format(result.bytes / (1024 * 1024));
  total.textContent = 'Checked ' + result.count + ' files and ' + result.folders + ' folders (' + size + ' MiB).';
  const sections = [total];
  const labels = {added: 'Added', replaced: 'Replaced', removed: 'Removed', unchanged: 'Unchanged'};
  for (const [key, label] of Object.entries(labels)) {
    const entries = result.changes[key];
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label + ' (' + entries.length + ')';
    details.append(summary);
    if (entries.length) {
      const paths = document.createElement('ul');
      for (const path of entries) {
        const row = document.createElement('li');
        row.textContent = path;
        paths.append(row);
      }
      details.append(paths);
      details.open = key === 'removed';
    }
    sections.push(details);
  }
  restoreReview.replaceChildren(...sections);
  restoreReview.hidden = false;
}

async function waitForRestore(pending) {
  while (true) {
    const result = await requestFiles('restore', {headers: {'X-Mimi-Restore-Check': restoreToken}});
    if (result.state !== pending) return result;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

el('mimi-restore').addEventListener('click', () => {
  restoreToken = '';
  restoreStatus.textContent = '';
  restoreReview.hidden = true;
  restoreReview.replaceChildren();
  updateRestoreConfirmation(false);
  el('mimi-restore-source').textContent = backupDestination.textContent;
  restoreDialog.showModal();
});

restoreDialog.addEventListener('cancel', event => {
  if (restoreCancel.disabled) event.preventDefault();
});
restoreCancel.addEventListener('click', () => restoreDialog.close());
restoreDialog.addEventListener('close', () => {
  if (!restoreToken) return;
  const headers = {'X-Mimi-Restore-Check': restoreToken};
  restoreToken = '';
  requestFiles('restore/cancel', {method: 'POST', headers}).catch(() => {});
});

restoreCheck.addEventListener('click', async () => {
  restoreCheck.disabled = restoreCancel.disabled = true;
  restoreReview.hidden = true;
  restoreStatus.textContent = 'Reading and checking the backup files…';
  try {
    const {token} = await requestFiles('restore/check', {method: 'POST', headers: {'X-Mimi-Restore': 'CHECK'}});
    restoreToken = token;
    const result = await waitForRestore('checking');
    if (result.state !== 'ready') throw new Error(result.error || 'The restore check expired. Check the backup again.');
    showRestoreReview(result);
    updateRestoreConfirmation(true);
    restoreStatus.textContent = 'Review the changes below before confirming.';
  } catch (error) {
    restoreStatus.textContent = error.message;
  } finally {
    restoreCheck.disabled = restoreCancel.disabled = false;
  }
});

restoreWord.addEventListener('input', () => {
  restoreApply.disabled = restoreWord.value !== 'RESTORE';
});
el('mimi-restore-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!canRestore || restoreApply.disabled || restoreWord.value !== 'RESTORE') return;
  restoreApply.disabled = restoreCancel.disabled = restoreWord.disabled = true;
  restoreStatus.textContent = 'Replacing uploaded files…';
  try {
    await requestFiles('restore', {
      method: 'POST',
      headers: {'X-Mimi-Restore': 'RESTORE', 'X-Mimi-Restore-Check': restoreToken},
    });
    const result = await waitForRestore('restoring');
    if (result.state !== 'complete') throw new Error(result.error || 'Restore did not complete.');
    restoreToken = '';
    restoreDialog.close();
    backupStatus.textContent = 'Restored ' + result.count + (result.count === 1 ? ' file.' : ' files.');
    loadTree();
  } catch (error) {
    updateRestoreConfirmation(false);
    restoreStatus.textContent = error.message;
  } finally {
    restoreCancel.disabled = restoreWord.disabled = false;
  }
});

const deleteDialog = el('mimi-delete-dialog');
const deleteWarning = el('mimi-delete-warning');
const deleteStatus = el('mimi-delete-status');
const deleteConfirmation = el('mimi-delete-confirmation');
const deleteWord = el('mimi-delete-word');
const deleteApply = el('mimi-delete-apply');
const deleteCancel = el('mimi-delete-cancel');
let selectedDelete = null;

function itemCount(count, noun) {
  return count + ' ' + noun + (count === 1 ? '' : 's');
}

function deleteButton(path, kind) {
  const name = decodeURIComponent(path.slice('/files'.length));
  const button = iconButton('trash', 'Delete ' + kind, 'Delete ' + kind + ' ' + name, () => reviewDelete(path, kind, name));
  button.classList.add('mimi-delete-icon');
  button.dataset.fileMutation = '';
  button.disabled = busy;
  return button;
}

async function reviewDelete(path, kind, name) {
  const selection = {path, review: null};
  selectedDelete = selection;
  el('mimi-delete-title').textContent = 'Delete ' + kind + '?';
  el('mimi-delete-target').textContent = name;
  deleteWarning.textContent = '';
  deleteStatus.textContent = 'Checking what will be deleted…';
  deleteConfirmation.hidden = true;
  deleteWord.value = '';
  deleteApply.disabled = true;
  deleteDialog.showModal();
  try {
    const review = await requestFiles('delete', {headers: {'X-Mimi-Delete-Path': path}});
    if (selectedDelete !== selection || !deleteDialog.open) return;
    selection.review = review;
    deleteWarning.textContent = review.kind === 'folder'
      ? 'This folder contains ' + itemCount(review.files, 'file') + ' and ' + itemCount(review.folders, 'subfolder')
        + '. The folder and everything inside it will be permanently deleted. Existing links will stop working.'
      : 'This file will be permanently deleted and its link will stop working.';
    deleteConfirmation.hidden = !review.typed_confirmation;
    deleteApply.disabled = review.typed_confirmation;
    deleteStatus.textContent = '';
  } catch (error) {
    if (selectedDelete === selection && deleteDialog.open) deleteStatus.textContent = error.message;
  }
}

deleteCancel.addEventListener('click', () => deleteDialog.close());
deleteDialog.addEventListener('cancel', event => {
  if (deleteCancel.disabled) event.preventDefault();
});
deleteWord.addEventListener('input', () => {
  deleteApply.disabled = deleteWord.value !== 'DELETE';
});
el('mimi-delete-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy || deleteApply.disabled || !selectedDelete?.review) return;
  const {path, review} = selectedDelete;
  if (review.typed_confirmation && deleteWord.value !== 'DELETE') return;
  setBusy(true);
  deleteApply.disabled = deleteCancel.disabled = deleteWord.disabled = true;
  deleteStatus.textContent = 'Deleting…';
  try {
    const result = await requestFiles('delete', {
      method: 'DELETE',
      headers: {
        'X-Mimi-Delete-Path': path,
        'X-Mimi-Delete-Token': review.token,
        'X-Mimi-Delete-Confirm': review.typed_confirmation ? deleteWord.value : 'confirm',
      },
    });
    deleteDialog.close();
    status.textContent = result.cleanup_pending
      ? 'Removed ' + review.name + ' from the file tree. Local cleanup is still pending.'
      : 'Deleted ' + review.name + '.';
    await loadTree();
  } catch (error) {
    deleteStatus.textContent = error.message;
    selectedDelete.review = null;
    deleteConfirmation.hidden = true;
  } finally {
    deleteCancel.disabled = deleteWord.disabled = false;
    setBusy(false);
  }
});

const clipboardText = el('mimi-clipboard-text');
const clipboardSave = el('mimi-clipboard-save');
const clipboardCopy = el('mimi-clipboard-copy');
const clipboardRefresh = el('mimi-clipboard-refresh');
const clipboardClear = el('mimi-clipboard-clear');
const clipboardUpdated = el('mimi-clipboard-updated');
const clipboardStatus = el('mimi-clipboard-status');
const maxClipboardBytes = 256 * 1024;
let clipboardSavedText = '';
let clipboardDirty = false;
let clipboardBusy = false;
let clipboardRequest = 0;

function updateClipboardControls() {
  clipboardSave.disabled = clipboardBusy;
  clipboardRefresh.disabled = clipboardBusy;
  clipboardCopy.disabled = clipboardBusy || !clipboardText.value;
  clipboardClear.disabled = clipboardBusy || (!clipboardText.value && !clipboardSavedText);
}

function showClipboardUpdated(updatedAt) {
  clipboardUpdated.textContent = updatedAt
    ? 'Saved ' + new Date(updatedAt).toLocaleString()
    : 'Nothing saved yet';
}

async function loadClipboard(force = false) {
  const request = ++clipboardRequest;
  if (force) {
    clipboardBusy = true;
    updateClipboardControls();
    clipboardStatus.textContent = 'Refreshing clipboard…';
  }
  try {
    const result = await requestFiles('clipboard');
    if (request !== clipboardRequest) return;
    clipboardSavedText = typeof result.text === 'string' ? result.text : '';
    if (force || !clipboardDirty) {
      clipboardText.value = clipboardSavedText;
      clipboardDirty = false;
    }
    showClipboardUpdated(result.updated_at);
    if (force) {
      clipboardStatus.textContent = clipboardSavedText ? 'Loaded saved clipboard.' : 'Clipboard is empty.';
    }
  } catch (error) {
    if (request !== clipboardRequest) return;
    if (force) {
      clipboardStatus.textContent = error.message;
    } else if (!clipboardSavedText) {
      clipboardUpdated.textContent = 'Unavailable';
    }
  } finally {
    if (force && request === clipboardRequest) clipboardBusy = false;
    updateClipboardControls();
  }
}

async function saveClipboard() {
  if (clipboardBusy) return;
  const text = clipboardText.value;
  if (new TextEncoder().encode(text).length > maxClipboardBytes) {
    clipboardStatus.textContent = 'Clipboard text exceeds the 256 KiB limit.';
    return;
  }
  clipboardBusy = true;
  updateClipboardControls();
  clipboardStatus.textContent = 'Saving…';
  try {
    const result = await requestFiles('clipboard', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({text}),
    });
    clipboardSavedText = typeof result.text === 'string' ? result.text : '';
    clipboardText.value = clipboardSavedText;
    clipboardDirty = false;
    showClipboardUpdated(result.updated_at);
    clipboardStatus.textContent = clipboardSavedText ? 'Saved to shared clipboard.' : 'Clipboard cleared.';
  } catch (error) {
    clipboardStatus.textContent = error.message;
  } finally {
    clipboardBusy = false;
    updateClipboardControls();
  }
}

async function clearClipboard() {
  if (clipboardBusy) return;
  if (!clipboardSavedText) {
    clipboardText.value = '';
    clipboardDirty = false;
    clipboardStatus.textContent = 'Clipboard cleared.';
    updateClipboardControls();
    return;
  }
  clipboardBusy = true;
  updateClipboardControls();
  clipboardStatus.textContent = 'Clearing…';
  try {
    const result = await requestFiles('clipboard', {method: 'DELETE'});
    clipboardSavedText = typeof result.text === 'string' ? result.text : '';
    clipboardText.value = clipboardSavedText;
    clipboardDirty = false;
    showClipboardUpdated(result.updated_at);
    clipboardStatus.textContent = 'Clipboard cleared.';
  } catch (error) {
    clipboardStatus.textContent = error.message;
  } finally {
    clipboardBusy = false;
    updateClipboardControls();
  }
}

clipboardText.addEventListener('input', () => {
  clipboardDirty = clipboardText.value !== clipboardSavedText;
  updateClipboardControls();
});
clipboardText.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    saveClipboard();
  }
});
clipboardSave.addEventListener('click', saveClipboard);
clipboardRefresh.addEventListener('click', () => loadClipboard(true));
clipboardClear.addEventListener('click', clearClipboard);
clipboardCopy.addEventListener('click', async () => {
  if (!clipboardText.value) return;
  try {
    await navigator.clipboard.writeText(clipboardText.value);
  } catch {
    clipboardText.focus();
    clipboardText.select();
    if (!document.execCommand?.('copy')) {
      clipboardStatus.textContent = 'Text selected. Copy it manually.';
      return;
    }
    clipboardCopy.focus();
  }
  clipboardStatus.textContent = 'Copied to clipboard.';
});
updateClipboardControls();

const root = el('mimi-file-root');
root.prepend(icon('folder'));
root.append(folderActions(''));
function loadFiles() {
  loadTree();
  loadBackupInfo();
  loadClipboard();
}
el('mimi-files-tab').addEventListener('click', loadFiles);
function loadTreeWhenVisible() {
  if (location.hash === '#files') loadFiles();
}
window.addEventListener('hashchange', loadTreeWhenVisible);
loadTreeWhenVisible();

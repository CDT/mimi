import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const nodes = new Map();
function makeNode(id = '') {
  const el = {
    id,
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    className: '',
    dataset: {},
    attributes: {},
    handlers: {},
    classList: {add() {}},
    addEventListener(type, fn) {
      if (!this.handlers[type]) this.handlers[type] = [];
      this.handlers[type].push(fn);
    },
    emit(type, event = {}) {
      for (const fn of this.handlers[type] || []) fn(event);
    },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    querySelectorAll() { return []; },
    replaceChildren() {},
    append() {},
    prepend() {},
    focus() { this.focused = true; },
    select() { this.selected = true; },
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
  return el;
}

const getElementById = id => {
  if (!nodes.has(id)) nodes.set(id, makeNode(id));
  return nodes.get(id);
};

let serverClipboard = {text: 'Copied from phone', updated_at: '2026-12-10T07:50:00+00:00'};
let backupResponses = [{destination: '\\\\nas\\backup', last_backup: null, state: 'idle'}];
let copiedToSystem = '';
let clipboardApiShouldFail = false;
let execCommandResult = true;

const context = vm.createContext({
  document: {
    getElementById,
    createElement: () => makeNode(),
    createElementNS: () => makeNode(),
    createDocumentFragment: () => makeNode(),
    execCommand: cmd => cmd === 'copy' && execCommandResult,
  },
  window: {addEventListener() {}},
  location: {hash: '#files', origin: 'http://127.0.0.1:4173'},
  navigator: {
    clipboard: {
      async writeText(text) {
        if (clipboardApiShouldFail) throw new Error('NotAllowedError');
        copiedToSystem = text;
      },
    },
  },
  URL,
  AbortSignal,
  Date,
  Number,
  TextEncoder,
  setTimeout: (fn, _ms) => setTimeout(fn, 5),
  async fetch(url, options = {}) {
    if (url === '/api/files') {
      return {ok: true, json: async () => ({entries: []})};
    }
    if (url === '/api/files/backup') {
      const next = backupResponses.length > 1 ? backupResponses.shift() : backupResponses[0];
      return {ok: true, status: 200, json: async () => ({...next})};
    }
    if (url === '/api/files/clipboard') {
      const method = (options.method || 'GET').toUpperCase();
      if (method === 'GET') {
        return {ok: true, json: async () => ({...serverClipboard})};
      }
      if (method === 'POST') {
        const body = JSON.parse(options.body);
        serverClipboard = {
          text: body.text,
          updated_at: body.text ? '2026-12-10T08:00:00+00:00' : null,
        };
        return {ok: true, json: async () => ({...serverClipboard})};
      }
      if (method === 'DELETE') {
        serverClipboard = {text: '', updated_at: null};
        return {ok: true, json: async () => ({...serverClipboard})};
      }
    }
    throw new Error('Unexpected fetch: ' + url);
  },
});

vm.runInContext(readFileSync('public/files.js', 'utf8'), context);
await new Promise(resolve => setTimeout(resolve, 20));

const backupTimeEl = getElementById('mimi-backup-time');
assert.equal(backupTimeEl.textContent, 'No completed backup recorded');
const summary = {finished_at: '2026-12-23T16:02:54.445725+00:00', count: 377};
context.showBackupInfo({last_backup: {last_backup: summary, history: []}});
assert.equal(backupTimeEl.textContent, new Date(summary.finished_at).toLocaleString() + ' · 377 files');
context.showBackupInfo({last_backup: {last_backup: null}});
assert.equal(backupTimeEl.textContent, 'No completed backup recorded');
for (const last_backup of [{finished_at: 'bad', count: 1}, {finished_at: summary.finished_at}]) {
  context.showBackupInfo({last_backup});
  assert.equal(backupTimeEl.textContent, 'Unavailable');
}

const textEl = getElementById('mimi-clipboard-text');
const saveBtn = getElementById('mimi-clipboard-save');
const copyBtn = getElementById('mimi-clipboard-copy');
const refreshBtn = getElementById('mimi-clipboard-refresh');
const clearBtn = getElementById('mimi-clipboard-clear');
const statusEl = getElementById('mimi-clipboard-status');
const updatedEl = getElementById('mimi-clipboard-updated');

// Initial load retrieves saved clipboard from server
assert.equal(textEl.value, 'Copied from phone');
assert.equal(copyBtn.disabled, false);
assert.equal(clearBtn.disabled, false);
assert.ok(updatedEl.textContent.startsWith('Saved '));

// Copy uses navigator.clipboard.writeText
copyBtn.emit('click');
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(copiedToSystem, 'Copied from phone');
assert.equal(statusEl.textContent, 'Copied to clipboard.');

// Copy falls back to select + execCommand when navigator.clipboard is unavailable (e.g. HTTP)
clipboardApiShouldFail = true;
execCommandResult = true;
textEl.selected = false;
copyBtn.emit('click');
await new Promise(resolve => setTimeout(resolve, 10));
assert.equal(textEl.selected, true);
assert.equal(statusEl.textContent, 'Copied to clipboard.');

// Unsaved edits are preserved on automatic tab reload, but overwritten on explicit Refresh
textEl.value = 'Draft on PC';
textEl.emit('input');
serverClipboard = {text: 'Newer from phone', updated_at: '2026-12-10T08:05:00+00:00'};
getElementById('mimi-files-tab').emit('click');
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(textEl.value, 'Draft on PC', 'Unsaved draft should not be overwritten by tab click');

refreshBtn.emit('click');
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(textEl.value, 'Newer from phone', 'Explicit refresh loads latest server text');
assert.equal(statusEl.textContent, 'Loaded saved clipboard.');

// Save persists new text to server
textEl.value = 'Reply from PC';
textEl.emit('input');
saveBtn.emit('click');
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(serverClipboard.text, 'Reply from PC');
assert.equal(statusEl.textContent, 'Saved to shared clipboard.');

// Clear removes text on both UI and server
clearBtn.emit('click');
await new Promise(resolve => setTimeout(resolve, 20));
assert.equal(textEl.value, '');
assert.equal(serverClipboard.text, '');
assert.equal(copyBtn.disabled, true);
assert.equal(clearBtn.disabled, true);
assert.equal(updatedEl.textContent, 'Nothing saved yet');
assert.equal(statusEl.textContent, 'Clipboard cleared.');

// Backup progress displays details while running and hides on completion
const progressBox = getElementById('mimi-backup-progress');
const progressSummary = getElementById('mimi-backup-progress-summary');
const progressPercent = getElementById('mimi-backup-progress-percent');
const progressBar = getElementById('mimi-backup-progress-bar');
const progressDetail = getElementById('mimi-backup-progress-detail');
const backupStatusEl = getElementById('mimi-backup-status');

let seenRunning = false;
backupResponses = [
  {
    state: 'running',
    phase: 'copying',
    count: 1,
    total_files: 2,
    bytes: 512 * 1024,
    total_bytes: 1024 * 1024,
    current: 'docs/report.pdf',
    destination: '\\\\nas\\backup',
    last_backup: null,
  },
  {
    state: 'complete',
    count: 2,
    bytes: 1024 * 1024,
    destination: '\\\\nas\\backup',
    last_backup: {finished_at: '2026-12-10T08:20:00+00:00', count: 2},
  },
];
getElementById('mimi-backup').emit('click');
await new Promise(resolve => setTimeout(resolve, 2));
if (!progressBox.hidden) {
  seenRunning = true;
  assert.equal(progressPercent.textContent, '50%');
  assert.equal(progressBar.value, 50);
  assert.ok(progressSummary.textContent.includes('1 / 2 files'));
  assert.equal(progressDetail.textContent, 'Current: docs/report.pdf');
}
await new Promise(resolve => setTimeout(resolve, 30));
assert.equal(seenRunning, true, 'Backup progress panel should appear while running');
assert.equal(progressBox.hidden, true, 'Backup progress panel should hide after completion');
assert.equal(backupStatusEl.textContent, 'Backed up 2 files (1.0 MiB).');
assert.ok(backupTimeEl.textContent.endsWith(' · 2 files'));

console.log('PASS: files shared clipboard and backup progress UI');

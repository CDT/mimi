const el = suffix => document.getElementById(`mimi-abc-${suffix}`);
const panel = document.getElementById('mimi-abc');
const source = el('source'), save = el('save'), download = el('download');
const saved = el('saved'), open = el('open'), status = el('save-status');
const folder = 'ABC transcriptions';
const folderPath = `/files/${encodeURIComponent(folder)}`;
let savedSource, busy = false, listRequest = 0;

function basename(abc) {
  const title = abc.match(/^T:[ \t]*([^\r\n]+)/m)?.[1] ?? '';
  const name = [...title.replace(/[^\p{L}\p{N} _-]/gu, '').trim()].slice(0, 40).join('').trim();
  return /^(CON|PRN|AUX|NUL|(?:COM|LPT)[1-9¹²³])$/i.test(name) ? `Tune ${name}` : name || 'notation';
}

function updateControls() {
  const empty = !source.value.trim();
  save.disabled = busy || empty || source.value === savedSource;
  download.disabled = empty;
  saved.disabled = busy || saved.options.length <= 1;
  open.disabled = busy || !saved.value;
}

async function listSaved(selection) {
  const request = ++listRequest;
  try {
    const response = await fetch('/api/files', {cache: 'no-store', signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error();
    const {entries} = await response.json();
    const files = (entries.find(entry => entry.name === folder)?.children ?? [])
      .filter(entry => !entry.children && /\.abc$/i.test(entry.name));
    if (request !== listRequest) return true;

    const selected = selection ?? saved.value;
    saved.replaceChildren(new Option(files.length ? 'Choose a transcription' : 'No saved transcriptions', ''),
      ...files.map(file => new Option(file.name, file.name)));
    if (files.some(file => file.name === selected)) saved.value = selected;
    return true;
  } catch {
    if (request !== listRequest) return true;
    saved.replaceChildren(new Option('Saved transcriptions unavailable', ''));
    return false;
  } finally {
    updateControls();
  }
}

async function upload(name, abc) {
  return fetch('/api/files', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Folder-Path': encodeURIComponent(folder),
      'X-File-Name': encodeURIComponent(name),
    },
    body: new Blob([abc]),
    signal: AbortSignal.timeout(60000),
  });
}

source.addEventListener('input', updateControls);
saved.addEventListener('change', updateControls);

save.addEventListener('click', async () => {
  const abc = source.value;
  const base = basename(abc);
  let name = `${base}.abc`;
  busy = true;
  status.textContent = 'Saving to the server…';
  updateControls();
  try {
    let response = await upload(name, abc);
    if (response.status === 409) {
      // A second save with the same title gets a separate file.
      const suffix = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
      name = `${base}-${suffix}.abc`;
      response = await upload(name, abc);
    }
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      status.textContent = result?.error || `Save failed (HTTP ${response.status}).`;
      return;
    }
    savedSource = abc;
    status.textContent = `Saved ${name} on the server.`;
    if (!await listSaved(name)) status.textContent += ' Could not refresh the list.';
  } catch {
    status.textContent = 'The server save could not be confirmed. Check Saved transcriptions and try again if needed.';
    await listSaved();
  } finally {
    busy = false;
    updateControls();
  }
});

open.addEventListener('click', async () => {
  const name = saved.value;
  busy = true;
  status.textContent = 'Opening transcription…';
  updateControls();
  try {
    const response = await fetch(`${folderPath}/${encodeURIComponent(name)}`,
      {cache: 'no-store', signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw new Error();
    const abc = await response.text();
    if (source.value.trim() && source.value !== savedSource && source.value !== abc &&
        !window.confirm('Replace the unsaved text in the editor with this transcription?')) {
      status.textContent = '';
      return;
    }
    savedSource = abc;
    source.value = abc;
    source.dispatchEvent(new Event('input'));
    status.textContent = `Opened ${name}.`;
  } catch {
    status.textContent = 'Could not open the saved transcription.';
    await listSaved();
  } finally {
    busy = false;
    updateControls();
  }
});

download.addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([source.value], {type: 'text/vnd.abc;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${basename(source.value)}.abc`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

updateControls();
new MutationObserver(() => {
  if (!panel.hidden && !busy) listSaved();
}).observe(panel, {attributes: true, attributeFilter: ['hidden']});
if (!panel.hidden) listSaved();

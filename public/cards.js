import {shuffle, cardPdf} from './card-pdf.js';

const el = name => document.getElementById('deck-' + name);
const panel = document.getElementById('mimi-cards');
const grid = el('grid'), input = el('input'), status = el('status');
const view = el('view'), image = el('image');
const folder = 'Memory cards';
const supported = /\.(jpe?g|png|webp|avif|gif)$/i;
let library = [], order = [], position = 0, trigger, busy = false;

async function run(task) {
  if (busy) return;
  busy = el('add').disabled = el('start').disabled = el('export').disabled = true;
  grid.inert = true;
  try {
    await task();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = el('add').disabled = false;
    grid.inert = false;
    el('start').disabled = el('export').disabled = !library.length;
  }
}

async function refresh(message = '') {
  status.textContent = message + 'Loading cards...';
  const response = await fetch('/api/files', {cache: 'no-store', signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(message + 'Could not load cards.');
  const {entries} = await response.json();
  const files = entries.find(entry => entry.name === folder)?.children ?? [];
  library = files.filter(file => !file.children && supported.test(file.name));
  grid.replaceChildren(...library.map(card => {
    const button = document.createElement('button');
    const thumbnail = new Image();
    thumbnail.loading = 'lazy';
    thumbnail.alt = card.name;
    thumbnail.src = card.path;
    button.append(thumbnail);
    button.onclick = () => study(card);
    const remove = document.createElement('button');
    remove.className = 'deck-remove';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + card.name);
    remove.onclick = () => run(() => removeCard(card));
    const tile = document.createElement('div');
    tile.append(button, remove);
    return tile;
  }));
  const count = library.length;
  status.textContent = message + (count ? count + (count === 1 ? ' card' : ' cards') :
    'Add images to start your first study session.');
}

async function removeCard(card) {
  const headers = {'X-Mimi-Delete-Path': card.path};
  const url = '/api/files/delete';
  const response = await fetch(url, {headers, cache: 'no-store', signal: AbortSignal.timeout(10000)});
  const review = await response.json();
  if (!response.ok || review.kind !== 'file' || review.name !== card.name || !review.token) {
    throw new Error(review.error || 'Could not verify this card. Reload and try again.');
  }
  if (!window.confirm(`Remove "${card.name}"?\n\nThis permanently deletes the original from Files → Memory cards. Existing links will stop working.`)) return;
  const result = await fetch(url, {
    method: 'DELETE',
    headers: {...headers, 'X-Mimi-Delete-Token': review.token, 'X-Mimi-Delete-Confirm': 'confirm'},
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new Error((await result.json()).error || 'Could not remove this card.');
  await refresh('Card removed. ');
}

async function decode(url) {
  const source = new Image();
  source.src = url;
  await source.decode();
  return source;
}

el('add').onclick = () => input.click();
input.onchange = () => run(async () => {
  const files = [...input.files];
  input.value = '';
  const errors = [];
  for (const [i, file] of files.entries()) {
    status.textContent = `Uploading ${i + 1} of ${files.length}...`;
    const url = URL.createObjectURL(file);
    try {
      if (!supported.test(file.name)) throw new Error('Unsupported image format.');
      await decode(url);
      const response = await fetch('/api/files', {
        method: 'POST',
        headers: {'Content-Type': 'application/octet-stream', 'X-Folder-Path': encodeURIComponent(folder),
          'X-File-Name': encodeURIComponent(file.name)},
        body: file, signal: AbortSignal.timeout(120000),
      });
      if (!response.ok) throw new Error((await response.json()).error || 'Upload failed.');
    } catch (error) {
      errors.push(file.name + ': ' + error.message);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  await refresh(errors.length ? errors.join(' ') + ' ' : '');
});

function show() {
  image.alt = order[position].name;
  image.src = order[position].path;
  el('position').textContent = `${position + 1} / ${order.length}`;
  el('prev').disabled = position === 0;
}

function study(first) {
  trigger = document.activeElement;
  order = first ? [first, ...shuffle(library.filter(card => card !== first))] : shuffle(library);
  position = 0;
  view.hidden = false;
  show();
  el('close').focus();
  // Fixed viewport remains available on phones without the Fullscreen API.
  view.requestFullscreen?.().catch(() => {});
}

function close() {
  if (view.hidden) return;
  view.hidden = true;
  if (document.fullscreenElement === view) document.exitFullscreen();
  image.removeAttribute('src');
  trigger?.focus();
}

function move(step) {
  position = Math.max(0, position + step);
  if (position === order.length) {
    const last = order.at(-1);
    order = shuffle(order);
    if (order.length > 1 && order[0] === last) order.push(order.shift());
    position = 0;
  }
  show();
}

el('start').onclick = () => study();
el('prev').onclick = () => move(-1);
el('next').onclick = () => move(1);
el('close').onclick = close;
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) close();
});
view.onkeydown = event => {
  if (event.key === 'Escape') close();
  if (event.key === 'ArrowRight') move(1);
  if (event.key === 'ArrowLeft') move(-1);
};
let start;
image.onpointerdown = event => {
  start = event;
  image.setPointerCapture(event.pointerId);
};
image.onpointerup = event => {
  if (start?.pointerId !== event.pointerId) return;
  const dx = event.clientX - start.clientX;
  if (Math.abs(dx) > Math.max(40, Math.abs(event.clientY - start.clientY))) move(dx < 0 ? 1 : -1);
  start = null;
};

async function render(card, index) {
  status.textContent = `Preparing page ${index + 1} of ${library.length}...`;
  const source = await decode(card.path);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 2048 / Math.max(source.naturalWidth, source.naturalHeight));
  canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
  const ctx = canvas.getContext('2d', {alpha: false});
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.94));
  return {width: canvas.width, height: canvas.height, jpeg};
}

el('export').onclick = () => run(async () => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await cardPdf(shuffle(library), render));
  link.download = 'memory-cards.pdf';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  status.textContent = `PDF ready with ${library.length} shuffled cards.`;
});

new MutationObserver(() => {
  if (panel.hidden) close();
  else run(refresh);
}).observe(panel, {attributes: true, attributeFilter: ['hidden']});
if (!panel.hidden) run(refresh);

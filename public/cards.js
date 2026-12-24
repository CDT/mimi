import {shuffle, cardPdf} from './card-pdf.js';

const el = name => document.getElementById('deck-' + name);
const panel = document.getElementById('mimi-cards');
const grid = el('grid'), input = el('input'), status = el('status');
const view = el('view'), stage = el('stage'), message = el('message');
let displayed, enteredFullscreen = false;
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
    const target = view.hidden ? status : el('error');
    target.textContent = error.message;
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
    thumbnail.decoding = 'async';
    thumbnail.draggable = false;
    thumbnail.fetchPriority = 'low';
    thumbnail.alt = card.name;
    thumbnail.src = card.path;
    button.append(thumbnail);
    card.image = thumbnail;
    card.button = button;
    button.onclick = () => study(card);
    const remove = document.createElement('button');
    remove.className = 'deck-remove';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + card.name);
    remove.onclick = () => run(() => removeCard(card));
    const tile = document.createElement('div');
    card.tile = tile;
    tile.append(button, remove);
    return tile;
  }));
  updateCount(message);
}

function updateCount(message) {
  const count = library.length;
  status.textContent = message + (count ? count + (count === 1 ? ' card' : ' cards') :
    'Add images to start your first study session.');
}

const confirmation = el('confirm');
function confirmRemoval(warning) {
  el('warning').textContent = warning;
  confirmation.returnValue = 'cancel';
  confirmation.showModal();
  return new Promise(resolve => {
    confirmation.onclose = () => resolve(confirmation.returnValue === 'remove');
  });
}

async function removeCard(card) {
  const studying = card === displayed;
  const headers = {'X-Mimi-Delete-Path': card.path};
  const url = '/api/files/delete';
  const response = await fetch(url, {headers, cache: 'no-store', signal: AbortSignal.timeout(10000)});
  const review = await response.json();
  if (studying && view.hidden) return;
  if (!response.ok || review.kind !== 'file' || review.name !== card.name || !review.token) {
    throw new Error(review.error || 'Could not verify this card. Reload and try again.');
  }
  const warning = `Remove "${card.name}"?\n\nThis permanently deletes the original from Files → Memory cards. Existing links will stop working.`;
  const confirmed = studying ? await confirmRemoval(warning) : window.confirm(warning);
  if (!confirmed) return;
  const result = await fetch(url, {
    method: 'DELETE',
    headers: {...headers, 'X-Mimi-Delete-Token': review.token, 'X-Mimi-Delete-Confirm': 'confirm'},
    signal: AbortSignal.timeout(10000),
  });
  if (!result.ok) throw new Error((await result.json()).error || 'Could not remove this card.');
  if (!studying) return refresh('Card removed. ');

  library = library.filter(item => item !== card);
  order.splice(position, 1);
  card.tile.remove();
  updateCount('Card removed. ');
  if (trigger === card.button) trigger = el('start');
  if (!order.length) {
    trigger = el('add');
    close();
  } else if (!view.hidden) {
    position %= order.length;
    show();
  }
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
  let renamed = 0;
  for (const [i, file] of files.entries()) {
    status.textContent = `Uploading ${i + 1} of ${files.length}...`;
    const url = URL.createObjectURL(file);
    try {
      if (!supported.test(file.name)) throw new Error('Unsupported image format.');
      await decode(url);
      const response = await fetch('/api/files', {
        method: 'POST',
        headers: {'Content-Type': 'application/octet-stream', 'X-Folder-Path': encodeURIComponent(folder),
          'X-File-Name': encodeURIComponent(file.name), 'X-File-Conflict': 'rename'},
        body: file, signal: AbortSignal.timeout(120000),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.name) {
        throw new Error(result?.error || `Upload failed (HTTP ${response.status}). Check the card list before retrying.`);
      }
      if (result.name !== file.name) renamed++;
    } catch (error) {
      errors.push(file.name + ': ' + error.message);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const notice = renamed ? `Renamed ${renamed} to keep existing cards. ` : '';
  await refresh(notice + (errors.length ? errors.join(' ') + ' ' : ''));
});

function restoreImage() {
  if (!displayed) return;
  displayed.image.onload = displayed.image.onerror = null;
  displayed.button.append(displayed.image);
  displayed = null;
}

function show() {
  el('error').textContent = '';
  // The grid already uses original files. Reuse the same request and decoded pixels.
  restoreImage();
  displayed = order[position];
  const {image, path} = displayed;
  image.fetchPriority = 'high';
  image.loading = 'eager';
  if (image.complete && !image.naturalWidth) image.src = path;
  message.textContent = image.complete && image.naturalWidth ? '' : 'Loading card…';
  image.onload = () => { message.textContent = ''; };
  image.onerror = () => { message.textContent = 'Could not load card.'; };
  stage.append(image);
  el('position').textContent = `${position + 1} / ${order.length}`;
  el('prev').disabled = position === 0;
  for (const next of order.slice(position + 1, position + 3)) {
    next.image.fetchPriority = 'auto';
    next.image.loading = 'eager';
    next.image.decode().catch(() => {});
  }
}

function study(first) {
  if (!view.hidden || !library.length) return;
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
  if (confirmation.open) confirmation.close('cancel');
  view.hidden = true;
  enteredFullscreen = false;
  if (document.fullscreenElement === view) document.exitFullscreen().catch(() => {});
  restoreImage();
  start = null;
  trigger?.focus();
}

function move(step) {
  if (busy || view.hidden) return;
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
el('remove').onclick = () => run(async () => {
  el('error').textContent = '';
  el('close').focus();
  el('prev').disabled = el('next').disabled = el('remove').disabled = true;
  try {
    await removeCard(displayed);
  } finally {
    el('prev').disabled = position === 0;
    el('next').disabled = el('remove').disabled = false;
  }
});
el('close').onclick = close;
view.addEventListener('fullscreenchange', () => {
  // A delayed exit from the last session can arrive while a new request is pending.
  if (document.fullscreenElement === view) {
    if (view.hidden) document.exitFullscreen().catch(() => {});
    else enteredFullscreen = true;
  } else if (enteredFullscreen) close();
});
view.onkeydown = event => {
  if (confirmation.open) return;
  if (event.key === 'Escape') close();
  if (event.key === 'ArrowRight') move(1);
  if (event.key === 'ArrowLeft') move(-1);
};
let start;
stage.onpointerdown = event => {
  start = event;
  stage.setPointerCapture(event.pointerId);
};
stage.onpointerup = event => {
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

import {createPianoPlayer} from './piano.js?v=1';

const el = name => document.getElementById(`mimi-abc${name ? `-${name}` : ''}`);
const panel = el(), source = el('source'), score = el('score');
const picker = el('tune-picker'), tuneSelect = el('tune');
const play = el('play'), stop = el('stop');
const previewStatus = el('preview-status'), playbackStatus = el('playback-status');
const draftKey = 'mimi.abc.draft';
const piano = createPianoPlayer();
let library, tune, playback, previewTimer, previewRevision = 0;

function loadLibrary() {
  if (!library) {
    library = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/abc/abcjs-basic-6.7.3.min.js';
      script.onload = () => resolve(window.ABCJS);
      script.onerror = () => {
        script.remove();
        reject(new Error('Could not load the score preview.'));
      };
      document.head.append(script);
    }).catch(error => {
      library = undefined;
      throw error;
    });
  }
  return library;
}

function updateControls() {
  play.disabled = !tune || Boolean(playback);
  stop.disabled = !playback;
}

function stopPlayback(message = '') {
  playback?.controller.abort();
  playback = undefined;
  playbackStatus.textContent = message;
  updateControls();
}

async function renderPreview() {
  if (panel.hidden) return;

  const revision = ++previewRevision;
  const abc = source.value;
  tune = undefined;
  score.hidden = true;
  score.replaceChildren();
  updateControls();
  if (!abc.trim()) {
    picker.hidden = true;
    tuneSelect.replaceChildren();
    previewStatus.textContent = 'Paste ABC notation to preview the sheet music.';
    return;
  }

  previewStatus.textContent = 'Preparing sheet music…';
  try {
    const abcjs = await loadLibrary();
    if (revision !== previewRevision || panel.hidden) return;

    const book = new abcjs.TuneBook(abc);
    const selected = Math.min(Number(tuneSelect.value), Math.max(0, book.tunes.length - 1));
    tuneSelect.replaceChildren(...book.tunes.map((entry, index) =>
      new Option(entry.title || `Tune ${index + 1}`, String(index))));
    tuneSelect.value = String(selected);
    picker.hidden = book.tunes.length < 2;

    const [notation] = abcjs.renderAbc(score, abc, {
      startingTune: selected,
      responsive: 'resize',
      staffwidth: 650,
      foregroundColor: '#30283a',
    });
    if (!notation?.lines.some(line => line.staff?.length)) {
      previewStatus.textContent = 'No music found. Check the ABC headers and notes.';
      return;
    }
    tune = notation;
    score.hidden = false;
    previewStatus.textContent = tune.warnings?.length ? 'Some ABC lines could not be read. Check the preview.' : '';
  } catch {
    previewStatus.textContent = 'Could not preview this notation. Check the ABC source and try again.';
  } finally {
    updateControls();
  }
}

source.addEventListener('input', () => {
  try {
    localStorage.setItem(draftKey, source.value);
  } catch {
    // Downloads remain available when browser storage is blocked.
  }
  tune = undefined;
  previewRevision++;
  stopPlayback();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, 180);
});

tuneSelect.addEventListener('change', () => {
  stopPlayback();
  clearTimeout(previewTimer);
  renderPreview();
});

play.addEventListener('click', async () => {
  const notation = tune;
  if (!notation || playback) return;

  const current = {controller: new AbortController()};
  playback = current;
  playbackStatus.textContent = 'Loading piano samples…';
  updateControls();
  try {
    await piano.play(notation, current.controller.signal, () => {
      if (playback === current) stopPlayback('Playback finished.');
    });
    if (playback === current) playbackStatus.textContent = 'Playing grand piano…';
  } catch (error) {
    if (playback === current) stopPlayback(error.message);
  }
});

stop.addEventListener('click', () => stopPlayback('Playback stopped.'));

try {
  source.value = localStorage.getItem(draftKey) ?? '';
} catch {
  // The editor can still work without a saved draft.
}
updateControls();
new MutationObserver(() => {
  clearTimeout(previewTimer);
  if (panel.hidden) stopPlayback();
  else renderPreview();
}).observe(panel, {attributes: true, attributeFilter: ['hidden']});
window.addEventListener('pagehide', () => stopPlayback());
renderPreview();

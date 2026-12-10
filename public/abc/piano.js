// Salamander Grand Piano recordings are spaced across the keyboard. Play
// nearby pitches by changing the speed of the closest recorded note.
const recordings = [
  [21, 'A0'], [24, 'C1'], [30, 'Fs1'], [36, 'C2'], [42, 'Fs2'],
  [48, 'C3'], [54, 'Fs3'], [60, 'C4'], [63, 'Ds4'], [66, 'Fs4'],
  [69, 'A4'], [72, 'C5'], [75, 'Ds5'], [78, 'Fs5'], [81, 'A5'],
  [84, 'C6'], [90, 'Fs6'], [96, 'C7'], [102, 'Fs7'], [108, 'C8'],
];
const release = 0.18;

function nearestRecording(pitch) {
  return recordings.reduce((nearest, sample) =>
    Math.abs(pitch - sample[0]) < Math.abs(pitch - nearest[0]) ? sample : nearest);
}

export function createPianoPlayer() {
  const samples = new Map();
  let context;

  function loadSample(name) {
    if (!samples.has(name)) {
      const sample = fetch(new URL(`./piano/${name}.mp3`, import.meta.url))
        .then(response => {
          if (!response.ok) throw new Error('Sample unavailable');
          return response.arrayBuffer();
        })
        .then(data => context.decodeAudioData(data))
        .catch(() => {
          samples.delete(name);
          throw new Error('Could not load the piano recordings. Try playing again.');
        });
      samples.set(name, sample);
    }
    return samples.get(name);
  }

  async function play(tune, signal, onEnded) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) throw new Error('Audio playback is unavailable in this browser.');
    context ??= new AudioContext();
    await context.resume();
    if (signal.aborted) return;

    const {tempo, tracks, totalDuration} = tune.setUpAudio({});
    const meter = tune.getMeterFraction();
    const secondsPerWholeNote = tune.millisecondsPerMeasure(tempo) / 1000 / (meter.den ? meter.num / meter.den : 1);
    const notes = tracks.flat().filter(note =>
      note.cmd === 'note' && note.duration > 0 && note.volume > 0 && note.instrument !== 128);
    if (!notes.length || !Number.isFinite(secondsPerWholeNote) || secondsPerWholeNote <= 0) {
      throw new Error('This tune has no playable piano notes.');
    }

    const parts = notes.map(note => ({note, sample: nearestRecording(note.pitch)}));
    const names = [...new Set(parts.map(({sample}) => sample[1]))];
    const buffers = new Map(await Promise.all(names.map(async name => [name, await loadSample(name)])));
    if (signal.aborted) return;

    const mix = context.createDynamicsCompressor();
    mix.connect(context.destination);
    const sources = [];
    let endTimer;
    signal.addEventListener('abort', () => {
      clearTimeout(endTimer);
      mix.disconnect();
      for (const source of sources) source.stop();
    }, {once: true});

    const start = context.currentTime + 0.05;
    let end = start + totalDuration * secondsPerWholeNote;
    for (const {note, sample: [pitch, name]} of parts) {
      const source = context.createBufferSource();
      source.buffer = buffers.get(name);
      source.playbackRate.value = 2 ** ((note.pitch - pitch + (note.cents || 0) / 100) / 12);
      const gain = context.createGain();
      const attack = start + Math.max(0, note.start) * secondsPerWholeNote;
      const gap = Math.min(note.gap || 0, note.duration * 2 / 3);
      const keyUp = attack + (note.duration - gap) * secondsPerWholeNote;
      gain.gain.setValueAtTime(note.volume / 127 * 0.65, attack);
      gain.gain.setTargetAtTime(0, keyUp, release / 4);
      source.connect(gain).connect(mix);
      source.start(attack);
      sources.push(source);
      source.stop(keyUp + release);
      end = Math.max(end, keyUp + release);
    }
    endTimer = setTimeout(onEnded, Math.max(0, (end - context.currentTime) * 1000));
  }

  return {play};
}

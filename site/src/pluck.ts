// The strings of the lyre, from low to high: a scale in which any order sounds right.
const NOTES = [196, 246.94, 293.66, 392, 493.88];
const SECONDS = 2.2;

let audio: AudioContext | undefined;
const sounds: AudioBuffer[] = [];

/** A plucked string: noise that goes around a loop as long as the wave, and gets softer. */
function string(context: AudioContext, note: number) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, rate * SECONDS, rate);
  const wave = buffer.getChannelData(0);
  const loop = Math.round(rate / note);
  for (let i = 0; i < loop; i++) wave[i] = Math.random() * 2 - 1;
  for (let i = loop; i < wave.length; i++) wave[i] = 0.498 * (wave[i - loop] + wave[i - loop + 1]);
  // Ends in silence, so that it doesn't click.
  for (let i = 0; i < wave.length; i++) wave[i] *= 1 - i / wave.length;
  return buffer;
}

/** Plays a string, `delay` seconds from now. Browsers only allow it after a click. */
export function pluck(index: number, delay = 0) {
  audio ??= new AudioContext();
  void audio.resume();
  const source = audio.createBufferSource();
  const volume = audio.createGain();
  source.buffer = sounds[index] ??= string(audio, NOTES[index]);
  volume.gain.value = 0.25;
  source.connect(volume).connect(audio.destination);
  source.start(audio.currentTime + delay);
}

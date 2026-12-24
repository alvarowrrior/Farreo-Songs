// Partitura del descubrimiento de la canción del día. La siguen a la vez el sonido
// (aquí) y la escena (components/preview/revealPainter.ts): cada nota suena justo
// cuando cruza el disco. Tiempos en segundos desde el clic.

export interface RevealNote {
  at: number;
  frequency: number;
  /** Línea del pentagrama por la que viaja, de arriba (0) abajo (4). */
  line: number;
}

const [D4, A4, D5, E5, FS5, A5, D6] = [293.66, 440, 587.33, 659.25, 739.99, 880, 1174.66];
export const REVEAL_NOTES: RevealNote[] = [
  { at: 0.3, frequency: D4, line: 4 },
  { at: 0.43, frequency: A4, line: 3 },
  { at: 0.56, frequency: D5, line: 2 },
  { at: 0.75, frequency: FS5, line: 1 },
  { at: 0.88, frequency: E5, line: 2 },
  { at: 1.01, frequency: A5, line: 1 },
  { at: 1.14, frequency: FS5, line: 3 },
  { at: 1.27, frequency: D6, line: 0 },
];
/** Todo empieza a caer hacia el disco. */
export const REVEAL_GATHER = 1.38;
/** El golpe: aparece la canción. */
export const REVEAL_HIT = 2.4;
/** Se apaga la última chispa. */
export const REVEAL_END = 4.1;

const HIT_CHORD = [146.83, 220, 369.99, 554.37, 659.25, 880];

export function playRevealScore(volume: number) {
  if (volume <= 0 || typeof window === "undefined") return;
  const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return;
  const context = new AudioContextClass();
  const start = context.currentTime + 0.02;
  const hit = start + REVEAL_HIT;

  const noise = context.createBuffer(2, context.sampleRate * 2, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = noise.getChannelData(channel);
    for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  }
  const master = context.createGain();
  master.gain.value = Math.min(0.55, Math.max(0.05, volume * 0.5));
  const limiter = context.createDynamicsCompressor();
  const room = context.createConvolver();
  room.buffer = noise;
  const wet = context.createGain();
  wet.gain.value = 0.35;
  master.connect(limiter).connect(context.destination);
  master.connect(room).connect(wet).connect(limiter);

  const voice = (type: OscillatorType, frequency: number, at: number, peak: number, attack: number, decay: number, pan = 0) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const panner = context.createStereoPanner();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
    // Como las notas: de derecha a izquierda.
    panner.pan.setValueAtTime(pan, at);
    panner.pan.linearRampToValueAtTime(-pan, at + attack + decay);
    oscillator.connect(gain).connect(panner).connect(master);
    oscillator.start(at);
    oscillator.stop(at + attack + decay + 0.05);
    return oscillator;
  };

  REVEAL_NOTES.forEach(({ at, frequency }) => {
    voice("triangle", frequency, start + at, 0.5, 0.006, 1.3, 0.7);
    voice("sine", frequency * 2, start + at, 0.16, 0.004, 0.7, 0.7);
  });

  // Todo se aspira hacia el golpe: el acorde crece al revés y el aire se afila.
  const gather = start + REVEAL_GATHER;
  const swell = REVEAL_HIT - REVEAL_GATHER - 0.04;
  HIT_CHORD.slice(1, 5).forEach((frequency) => voice("triangle", frequency, gather, 0.14, swell, 0.05));
  const air = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const airGain = context.createGain();
  air.buffer = noise;
  air.loop = true;
  filter.type = "bandpass";
  filter.Q.value = 1.4;
  filter.frequency.setValueAtTime(280, gather);
  filter.frequency.exponentialRampToValueAtTime(5200, hit);
  airGain.gain.setValueAtTime(0.0001, gather);
  airGain.gain.exponentialRampToValueAtTime(0.3, hit - 0.05);
  airGain.gain.linearRampToValueAtTime(0, hit);
  air.connect(filter).connect(airGain).connect(master);
  air.start(gather);
  air.stop(hit + 0.02);

  voice("sine", 118, hit, 0.5, 0.008, 1.1).frequency.exponentialRampToValueAtTime(44, hit + 0.5);
  HIT_CHORD.forEach((frequency, index) => voice(index < 2 ? "triangle" : "sine", frequency, hit, 0.2, 0.01, 2.6, index % 2 ? 0.4 : -0.4));
  [1174.66, 1479.98, 1760, 2349.32, 2959.96].forEach((frequency, index) => voice("sine", frequency, hit + 0.12 + index * 0.11, 0.09, 0.005, 1.1, 0.8));

  window.setTimeout(() => void context.close(), (REVEAL_END + 1.5) * 1000);
}

import assert from "node:assert";
import {
  buildWordVtt,
  hasWordTimings,
  parseLyrics,
  parseSrt,
  type LyricCue,
  type LyricWord,
} from "../lib/lyrics";

let count = 0;
const test = (name: string, fn: () => void) => {
  fn();
  count += 1;
  console.log(`  ok - ${name}`);
};

const near = (a: number, b: number, tolerance = 0.001) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b} (tol ${tolerance})`);

const word = (start: number, end: number, text: string): LyricWord => ({ start, end, text });

// 1. SRT normal (comma separators) — same results as before, no words.
test("SRT normal de 2 lineas con coma", () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
Hola mundo

2
00:00:03,500 --> 00:00:06,000
Segundo verso
`;
  const cues = parseLyrics(srt);
  assert.strictEqual(cues.length, 2);
  assert.deepStrictEqual(cues[0], { id: "1-3.5-Hola mundo", start: 1, end: 3.5, text: "Hola mundo" });
  assert.deepStrictEqual(cues[1], { id: "3.5-6-Segundo verso", start: 3.5, end: 6, text: "Segundo verso" });
  assert.strictEqual(hasWordTimings(cues), false);
  // parseSrt sigue funcionando igual para SRT
  assert.deepStrictEqual(parseSrt(srt), cues);
});

// 2. VTT normal con cabecera — sin words.
test("VTT normal con cabecera WEBVTT", () => {
  const vtt = `WEBVTT

00:00:12.000 --> 00:00:15.000
Hola mundo bonito

00:00:15.000 --> 00:00:18.000
Otra linea
`;
  const cues = parseLyrics(vtt);
  assert.strictEqual(cues.length, 2);
  assert.strictEqual(cues[0].start, 12);
  assert.strictEqual(cues[0].end, 15);
  assert.strictEqual(cues[0].text, "Hola mundo bonito");
  assert.strictEqual(cues[0].words, undefined);
  assert.strictEqual(hasWordTimings(cues), false);
});

// 3. VTT con marcas por palabra, con y sin <c>.
test("VTT con marcas por palabra (sin <c>)", () => {
  const vtt = `WEBVTT

00:00:12.000 --> 00:00:15.000
<00:00:12.000>Hola <00:00:12.600>mundo <00:00:13.400>bonito
`;
  const cues = parseLyrics(vtt);
  assert.strictEqual(cues.length, 1);
  assert.strictEqual(cues[0].text, "Hola mundo bonito");
  assert.deepStrictEqual(cues[0].words, [
    word(12, 12.6, "Hola"),
    word(12.6, 13.4, "mundo"),
    word(13.4, 15, "bonito"),
  ]);
  assert.strictEqual(hasWordTimings(cues), true);
});

test("VTT con marcas por palabra envueltas en <c>", () => {
  const vtt = `WEBVTT

00:00:12.000 --> 00:00:15.000
<00:00:12.000><c>Hola</c> <00:00:12.600><c.clase>mundo</c> <00:00:13.400><c>bonito</c>
`;
  const cues = parseLyrics(vtt);
  assert.strictEqual(cues.length, 1);
  assert.strictEqual(cues[0].text, "Hola mundo bonito");
  assert.deepStrictEqual(cues[0].words, [
    word(12, 12.6, "Hola"),
    word(12.6, 13.4, "mundo"),
    word(13.4, 15, "bonito"),
  ]);
});

// 4. LRC normal con cabecera, offset y una linea con dos marcas.
test("LRC con cabecera, offset:500 y linea con dos marcas", () => {
  const lrc = `[ar:Farreo]
[ti:Cancion]
[offset:500]
[00:08.00]Hola a todos
[00:10.00][00:20.00]Repetida
`;
  const cues = parseLyrics(lrc);
  // offset positivo de 500 ms adelanta: se resta 0.5 s a todos los tiempos
  assert.strictEqual(cues.length, 3);
  assert.deepStrictEqual(
    cues.map((c) => [c.start, c.end, c.text]),
    [
      [7.5, 9.5, "Hola a todos"],
      [9.5, 19.5, "Repetida"],
      [19.5, 24.5, "Repetida"],
    ],
  );
  assert.strictEqual(hasWordTimings(cues), false);
});

// 5. LRC mejorado con palabras.
test("LRC mejorado con palabras", () => {
  const lrc = `[00:12.00]<00:12.00>Hola <00:12.60>mundo <00:13.40>bonito
[00:16.00]Otra linea
`;
  const cues = parseLyrics(lrc);
  assert.strictEqual(cues.length, 2);
  const first = cues[0];
  assert.strictEqual(first.start, 12);
  assert.strictEqual(first.end, 16);
  assert.strictEqual(first.text, "Hola mundo bonito");
  assert.deepStrictEqual(first.words, [
    word(12, 12.6, "Hola"),
    word(12.6, 13.4, "mundo"),
    word(13.4, 16, "bonito"),
  ]);
  // la ultima palabra termina en el end de la linea
  near(first.words![first.words!.length - 1].end, first.end);
  // la linea sin marcas de palabra no lleva words
  assert.strictEqual(cues[1].words, undefined);
});

// 6. Ida y vuelta: parseLyrics(buildWordVtt(cues)) ~= cues.
test("ida y vuelta parseLyrics(buildWordVtt(cues))", () => {
  const cues: LyricCue[] = [
    {
      id: "12-16-Hola mundo bonito",
      start: 12,
      end: 16,
      text: "Hola mundo bonito",
      words: [word(12, 12.6, "Hola"), word(12.6, 13.4, "mundo"), word(13.4, 16, "bonito")],
    },
    {
      id: "16-20-Sin palabras",
      start: 16,
      end: 20,
      text: "Sin palabras",
    },
  ];
  const vtt = buildWordVtt(cues);
  assert.ok(vtt.startsWith("WEBVTT\n\n"), vtt);
  const parsed = parseLyrics(vtt);
  assert.strictEqual(parsed.length, cues.length);
  parsed.forEach((cue, i) => {
    const original = cues[i];
    near(cue.start, original.start);
    near(cue.end, original.end);
    assert.strictEqual(cue.text, original.text);
    if (original.words) {
      assert.ok(cue.words, "faltan words");
      assert.strictEqual(cue.words!.length, original.words.length);
      cue.words!.forEach((w, j) => {
        near(w.start, original.words![j].start);
        near(w.end, original.words![j].end);
        assert.strictEqual(w.text, original.words![j].text);
      });
    } else {
      assert.strictEqual(cue.words, undefined);
    }
  });
});

// 7. Entrada vacia / null -> [].
test("entrada vacia o null devuelve []", () => {
  assert.deepStrictEqual(parseLyrics(""), []);
  assert.deepStrictEqual(parseLyrics(null), []);
  assert.deepStrictEqual(parseLyrics(undefined), []);
});

console.log(`OK ${count} pruebas`);
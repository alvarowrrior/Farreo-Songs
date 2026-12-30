// Efectos sueltos de las letras gigantes (components/preview/KineticLyrics.tsx). Se deciden de
// una vez para toda la canción, así que en cada escucha salen los mismos y en el mismo sitio.
// Solo saltan con algo que está en la letra (qué dice, qué se repite, qué rima, qué se grita) y
// si caben enteros antes de la frase siguiente. Lo demás entra y sale como siempre.

import { heldVowel, LONG_HOLD, type SungWord } from "@/lib/lyricHolds";

/** Con `false` vuelven las letras de antes, sin tocar nada más. */
export const LYRIC_EFFECTS: boolean = true;

export type WordEffect = "spin" | "flip" | "slam" | "drop" | "fly" | "beat" | "shiver" | "flicker" | "crack" | "burst" | "wave" | "dash" | "swing" | "swell" | "heat" | "melt" | "coin" | "roll" | "steal" | "call" | "type" | "off";
export type ExitEffect = "split" | "fall" | "float" | "widen" | "through" | "fold";
/** Las de diario: el cartel se apaga igual, pero cada vez se marcha un poco hacia otro lado. */
const QUIET_EXITS = ["lift", "back", "aside", "sink", "turn", "part", "trail"] as const;
export type QuietExit = (typeof QUIET_EXITS)[number];

export interface EffectCard {
  words: SungWord[];
  start: number;
  end: number;
  /** Frase a la que pertenece; una larga ocupa varios carteles. */
  line: string;
  last: boolean;
  /** Tiempos por palabra de verdad, no repartidos a ojo. */
  timed: boolean;
}
const COPIES = 4;
const MAX_COPIES = 6;
/** Una vocal que se alarga dentro de una palabra. */
export interface Stretch {
  start: number;
  end: number;
  /** Qué letra es y cuántas veces más puede salir. */
  vowel: number;
  copies: number;
  /** Ya venía escrita alargada. */
  written: boolean;
  /** Cuánto se apaga la voz, de 0 a 1: cada vocal sale más pequeña que la anterior. */
  fade: number;
}
/** Una palabra que se alarga repite su vocal: «calooor», o dos: «miiinaaa». */
export interface HeldWord {
  index: number;
  /** La palabra con esa vocal una sola vez: «RETRASOOOO» empieza en «RETRASO» y las demás van saliendo. */
  text: string;
  /** Sus vocales largas, en orden. La primera no se recoge hasta que acaba la última. */
  stretches: Stretch[];
  /** Cierra la frase con una nota tan larga que sus vocales siguen en las líneas de abajo. */
  runs: boolean;
}
export interface CardEffects {
  word?: { index: number; name: WordEffect; seconds: number };
  /** Las que se alargan, en el orden en que se cantan. */
  held: HeldWord[];
  exit?: ExitEffect;
  /** Cómo se va si no tiene salida especial. */
  leave?: QuietExit;
}

/** Efectos que mueven las letras por separado. */
export const BY_LETTER: ReadonlySet<string> = new Set<WordEffect | ExitEffect>(["burst", "wave", "melt", "coin", "roll", "steal", "type", "float", "widen"]);
/** Los que se hacen con copias de la palabra. */
export const BY_COPY: ReadonlySet<string> = new Set<WordEffect>(["crack", "heat", "call"]);

// Lo que dice la palabra. Sin tildes (la ñ sí) y en minúscula; con * vale cualquier final.
// Fuera las que pueden querer decir otra cosa: «te estrellas», «yo suelo», «a partir de», «poder ir», «ha dado», «te llamas».
const MEANING: [WordEffect, string][] = [
  ["flip", "backflip* voltereta* salta saltar salto saltos saltando brinca* jump*"],
  ["spin", "gira giran girar giro giros girando vuelta vueltas baila bailan bailar bailando baile rueda ruedas tornado remolino marea mareas mareo mareado loco loca locos locas dance dancing"],
  ["burst", "atomo atomos atomiz* explota explotan explotar explosion* bomba bombas nuclear revienta* estalla* polvo ceniza* boom"],
  ["crack", "roto rota rotos rotas rompe* romper* rompi* partio divid* cortar cortan grieta* quiebra* broken break"],
  ["slam", "golpe* martill* dispara* disparo* metal puño puños puñetazo* pum bam zas patada* choca* choque aplasta* fatal"],
  ["drop", "cae caen caer caes caida caidas caido caidos cayo cayendo abajo hunde* hundi* tumba* fall falling down"],
  ["fly", "volar vuela vuelan vuelo volando volare cielo cielos sube suben subir subiendo arriba luna avion aviones aero helicoptero* cohete* angel angeles alas nube nubes fly flying sky"],
  ["beat", "corazon* amor amores late laten latido* alma beso besos love heart"],
  ["shiver", "miedo* frio fria hielo tiembla* temblar* terror susto* panico ring telefono alarma nervios* congela*"],
  ["flicker", "luz luces noche noches sombra* oscur* apaga* electric* rayo rayos laser* neon relampago* fantasma* conectad* error lag glitch* light lights night"],
  ["dash", "corre corren correr corriendo rapido rapida tren trenes renfe avanza* velocidad coche coches moto motos huye* huir run running fast"],
  ["swing", "reloj relojes pendol* pendulo* columpi* campana* tictac hamaca* equilibrio balance"],
  ["wave", "agua mar ola olas humo fuma fuman fumar fumando sueño sueños sueña* duerme* dormir suave viento nadar musica cancion water smoke dream*"],
  ["swell", "grande grandes gran enorme* gigante* crece* crecer gordo gorda infinito big huge"],
  ["heat", "calor calores calent* calient* fuego* quem* arde arden arder ardo ardiendo infierno* lava volcan* fire burn* hot"],
  ["melt", "leche lechita lechit* derrit* derret* gota gotas gotea* llora lloran llorar lloro llores llore llorando lagrima* lluvia llueve sangre sudor sudando sudar aceite cry crying tears rain blood milk"],
  ["coin", "dinero pagar paga pagan pago pague euro euros robux sueldo* cobrar cobro cobran millon* billon* oro hacienda fortuna moneda* rico ricos comprar compra compro comprado loot money cash gold"],
  ["roll", "dados tira tirar tirando bola bolas apuesta* suerte ruleta rodar rodando ronda rondas azar casino"],
  ["steal", "roba roban robar robo robado robaron trampa trampas trampit* tramposo* ladron* escond* escapa* desapare* sigilo secreto* steal stole hide hiding"],
  ["call", "atencion escucha escuchen escuchar escuchad voz voces grita gritan gritar grito gritos gritando avisa* aviso alerta llamada* bienvenid* anuncio anuncios listen attention voice scream*"],
  ["type", "programa* codigo code* coding vibecod* prompt prompts escrib* escrit* tecl* mensaje mensajes gpt chatgpt typing write"],
  ["off", "muere mueren muero morir morire murio muerto muertos muerta muerte mata matan matar mato mataron matado existir cancer suicid* derrota die died dead death kill*"],
];
const EXACT = new Map<string, WordEffect>();
const STEMS: [string, WordEffect][] = [];
MEANING.forEach(([name, list]) => list.split(" ").forEach((word) => {
  if (word.endsWith("*")) STEMS.push([word.slice(0, -1), name]);
  else if (!EXACT.has(word)) EXACT.set(word, name);
}));

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/(?<!n)[\u0300-\u036f]|(?<=n)(?!\u0303)[\u0300-\u036f]/g, "").normalize("NFC").replace(/[^\p{L}\p{N}]/gu, "");
const meaningOf = (word: string) => EXACT.get(word) ?? STEMS.find(([stem]) => word.startsWith(stem))?.[1];
const simple = (text: string) => /^[\p{L}\p{N}'’!?¡¿-]+$/u.test(text);

/** Cuánto dura cada uno a sus anchas y lo mínimo para que se entienda. */
const SECONDS: Record<WordEffect, number> = {
  spin: 1, flip: 0.95, slam: 0.6, drop: 0.9, fly: 1.2, beat: 1.2, shiver: 0.75, flicker: 0.8, crack: 1, burst: 1.1, wave: 1.2, dash: 0.7, swing: 1.5, swell: 0.9,
  heat: 1.4, melt: 1.4, coin: 1.1, roll: 1, steal: 1.3, call: 1.1, type: 0.9, off: 0.85,
};
const FITS = 0.6;
const LEAD = 0.1;
const HOLD = 1.4;
/** Sitio que pide una salida especial, para que no coincida con otras dos frases. */
const EXIT_ROOM = 1.3;

/** Lo que dice la frase también puede decidir cómo se va. */
const EXIT_OF: Partial<Record<WordEffect, ExitEffect>> = { drop: "fall", fly: "float", wave: "float", burst: "widen", crack: "split", slam: "widen", dash: "split", spin: "fold", swing: "fold", heat: "float", melt: "fall", roll: "fall", steal: "split", call: "widen", off: "fold" };

/** Desde la última vocal con lo que le sigue y al menos tres letras: «corazón» y «razón». */
function rhymes(a: string, b: string) {
  if (a === b || a.length < 4 || b.length < 4) return false;
  return a.slice(-3) === b.slice(-3) && /[aeiou]/.test(a.slice(-3));
}

/** `heard`: ya se sabe qué notas se sostienen, así que no hace falta suponerlo por lo que dura cada palabra. */
export function planEffects(cards: EffectCard[], heard = false): CardEffects[] {
  if (!LYRIC_EFFECTS) return cards.map(() => ({ held: [] }));
  const lines = new Map<string, number>();
  cards.forEach((card) => { if (card.last) lines.set(plain(card.line), (lines.get(plain(card.line)) ?? 0) + 1); });
  const all = cards.flatMap((card) => card.words.map((word) => word.text));
  const shouted = (text: string) => /!$/.test(text);
  // Quien lo escribe todo entre exclamaciones no está gritando nada en especial.
  const shoutsCount = all.filter(shouted).length <= all.length * 0.12;

  const plan: CardEffects[] = [];
  let lastWord = -9;
  let lastExit = -9;
  let lastName = "";
  let lastExitName = "";
  let lastLeave = -1;
  let lastRhyme = "";
  cards.forEach((card, i) => {
    const effects: CardEffects = { held: [] };
    plan.push(effects);
    const texts = card.words.map((word) => plain(word.text));
    // Según la letra, y nunca la misma dos veces seguidas.
    const turn = texts.join("").length % QUIET_EXITS.length;
    lastLeave = turn === lastLeave ? (turn + 3) % QUIET_EXITS.length : turn;
    effects.leave = QUIET_EXITS[lastLeave];
    const next = cards[i + 1];
    const leaves = Math.min(next ? next.start - LEAD : Infinity, card.end + HOLD);
    const room = (index: number) => leaves - card.words[index].start;
    const tail = texts[texts.length - 1];

    // De más a menos evidente. Cada uno pide su distancia desde el efecto anterior, para que no cansen.
    const wants: [index: number, name: WordEffect, apart: number][] = [];
    texts.forEach((text, index) => {
      const name = meaningOf(text);
      if (name) wants.push([index, name, name === lastName ? 3 : 2]);
    });
    texts.forEach((text, index) => {
      // «No, no, no»: la última vez da la voltereta.
      if (index > 0 && text.length > 1 && text === texts[index - 1] && text !== texts[index + 1]) wants.push([index, "flip", 3]);
    });
    if (shoutsCount) card.words.forEach((word, index) => { if (shouted(word.text) && texts[index].length > 2) wants.push([index, "slam", 5]); });
    if (card.timed && !heard) card.words.forEach((word, index) => { if (word.end - word.start >= 0.9 && texts[index].length > 2) wants.push([index, "wave", 3]); });
    if (card.last && rhymes(tail, lastRhyme)) wants.push([texts.length - 1, "spin", 4]);
    if (card.last) lastRhyme = tail;

    // Una palabra que se alarga manda sobre lo demás: con otra moviéndose a la vez no se notaría.
    card.words.forEach((word, index) => {
      const vowel = word.held && heldVowel(word);
      if (!word.held || !vowel) return;
      const [start, end] = word.held;
      const letters = Array.from(word.text.normalize("NFC"));
      const written = letters.splice(vowel.from + 1, vowel.to - vowel.from - 1).length;
      const stretches: Stretch[] = [{ start, end, vowel: vowel.from, copies: written ? Math.min(MAX_COPIES, written) : COPIES, written: written > 0, fade: word.fade ?? 0 }];
      if (word.first) stretches.unshift({ start: word.first.held[0], end: word.first.held[1], vowel: word.first.vowel, copies: COPIES, written: false, fade: 0 });
      effects.held.push({ index, text: letters.join(""), stretches, runs: card.last && index === card.words.length - 1 && end - start >= LONG_HOLD });
    });
    const pick = effects.held.length ? undefined : wants.find(([index, name, apart]) => i - lastWord >= apart && room(index) >= Math.max(FITS, SECONDS[name] * 0.6) && (!BY_LETTER.has(name) || simple(card.words[index].text)));
    if (pick) {
      const [index, name] = pick;
      effects.word = { index, name, seconds: Math.min(SECONDS[name], room(index)) };
      lastWord = i;
      lastName = name;
    }

    // La frase de después de la siguiente o, tras un silencio, la siguiente.
    const crowded = !next ? Infinity : leaves < next.start - LEAD ? next.start : cards[i + 2]?.start ?? Infinity;
    if (i - lastExit < 3 || crowded - leaves < EXIT_ROOM) return;
    const silence = !next || next.start - card.end >= 4;
    const said = pick && EXIT_OF[pick[1]];
    const chorus = card.last && texts.length > 1 && (lines.get(plain(card.line)) ?? 0) > 1;
    const reasons = [!next && "widen", said, silence && "through", chorus && "split", /\?$/.test(card.words[card.words.length - 1].text) && "fold"]
      .filter((exit): exit is ExitEffect => Boolean(exit) && (!BY_LETTER.has(exit as string) || card.words.every((word) => simple(word.text))));
    // La misma dos veces casi seguidas pierde la gracia: antes, otra que también venga a cuento.
    const exit = reasons.find((name) => name !== lastExitName) ?? (i - lastExit >= 8 ? reasons[0] : undefined);
    if (!exit) return;
    effects.exit = exit;
    lastExit = i;
    lastExitName = exit;
  });
  return plan;
}

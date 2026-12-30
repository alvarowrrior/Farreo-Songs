// Letras a tinta: cada verso se escribe a mano al ritmo de la voz y la tinta se comporta como tal
// (empapa, mancha, se diluye). Los versos van repartidos por una hoja sin bordes y una cámara
// inclinada la recorre. Todo sale del tiempo de la canción: al pausar se para, al saltar cae en su
// sitio y en cada escucha es igual. El dibujo lo hace un sombreador (WebGL).

import { placeVerses, planCamera, type Pair, type Place } from "@/lib/inkCamera";
import { CELLS, PAPER_SIDE, paperGrain } from "@/lib/inkPaper";

export interface InkWord { text: string; start: number; end: number }
export interface InkCard { words: InkWord[]; start: number; end: number; seed: number }

/** Cómo se va un verso: diluido en agua, bebido por el papel o tragado por la mancha en la que se cala el siguiente. */
type Exit = "wash" | "soak" | "flood";
interface Blot { x: number; y: number; size: number; at: number; tint: number }
export interface Verse extends InkCard {
  /** Va seguido del anterior: se lee debajo, como en una estrofa. Si no, tiene la vista para él solo. */
  joined: boolean;
  /** Le sigue otro de su estrofa. */
  leads: boolean;
  /** Se lee en hueco dentro de una mancha, en vez de escrito. */
  carved: boolean;
  /** Lo que tarda en abrirse su mancha: en un grito cae de golpe. */
  grow: number;
  exit: Exit;
  /** Cuándo empieza a irse y lo que tarda. */
  leave: number;
  out: number;
}

const GROW_SEC = 1.5;
const SPLASH_SEC = 0.55;
const OUT = { min: 0.8, max: 2.6 };
/** Lo que se queda un verso en pantalla en un silencio largo. */
const LINGER = 5;
/** Entra un poco antes de cantarse. */
const LEAD = 0.15;

/** Lo que se tarda en escribir una palabra: lo que dura, sin eternizarse en las notas largas. */
const penTime = ({ text, start, end }: InkWord) => Math.min(end - start, 0.35 + text.length * 0.11);

/** En mayúsculas la letra manuscrita no se lee: el grito lo pone la mancha. */
const calmDown = (card: InkCard): InkCard => {
  const text = card.words.map((word) => word.text).join(" ");
  if (text !== text.toUpperCase() || (text.match(/\p{L}/gu)?.length ?? 0) < 4) return card;
  return { ...card, words: card.words.map((word, index) => ({ ...word, text: index ? word.text.toLowerCase() : word.text.toLowerCase().replace(/\p{L}/u, (letter) => letter.toUpperCase()) })) };
};

export function planVerses(source: InkCard[]): Verse[] {
  const cards = source.map(calmDown);
  const shouts = cards.map((card, index) => card !== source[index] || card.words.some(({ text }) => text.includes("!")));
  const written = cards.map(({ words }) => words[words.length - 1].start + penTime(words[words.length - 1]));
  /** Lo que queda desde que está escrito hasta que empieza el siguiente. */
  const free = (index: number) => (cards[index + 1]?.start ?? Infinity) - written[index];
  let since = 1;
  const carved = cards.map((card, index) => {
    since += 1;
    const [apart, before, after] = shouts[index] ? [3, 0.3, 0.3] : [4, 0.9, 0.9];
    if (!index || since < apart || free(index - 1) < before || free(index) < after || card.end - card.start < (shouts[index] ? 0.8 : 1.4)) return false;
    since = 0;
    return true;
  });
  const joined = cards.map((_, index) => index > 0 && !carved[index] && !carved[index - 1] && free(index - 1) <= 1.5);
  const grow = (index: number) => (shouts[index] ? SPLASH_SEC : GROW_SEC);
  return cards.map((card, index) => {
    const flood = Boolean(carved[index + 1]) && free(index) < LINGER;
    // Solo se pintan dos a la vez: tiene que haberse ido cuando entre el de después del siguiente.
    const until = (cards[index + 2]?.start ?? Infinity) - LEAD;
    const leave = Math.max(written[index] + 0.25, flood ? cards[index + 1].start - grow(index + 1) : Math.min(card.end + LINGER, until - OUT.max, joined[index + 1] ? Infinity : (cards[index + 1]?.start ?? Infinity) - 0.6));
    return {
      ...card, joined: joined[index], leads: Boolean(joined[index + 1]), carved: carved[index], grow: grow(index),
      exit: flood ? "flood" : (card.seed >>> 4) % 5 < 3 ? "wash" : "soak", leave, out: Math.min(OUT.max, Math.max(OUT.min, until - leave)),
    };
  });
}

/** Siempre los mismos números para el mismo verso. */
function* dice(seed: number) {
  let value = seed || 1;
  for (;;) { value = (value * 1664525 + 1013904223) >>> 0; yield value / 4294967296; }
}
const roller = (seed: number) => { const roll = dice(seed); return () => roll.next().value as number; };

const LINE = 1.2;
/** Gotas de una mancha grande. */
const FALLS = 5;
/** Parte de la franja de cada renglón que queda por encima de su línea base. */
const ABOVE = 0.66;
const SPACE = 0.3;
/** Sitio para la rúbrica, y aire alrededor del verso en su hoja. En tamaños de letra. */
const TAIL = 0.3;
const AIR = 0.45;

/** Cómo se parte un verso en renglones y a qué tamaño. */
interface Fit { em: number; cuts: number[]; wide: number[]; rows: number[]; width: number; height: number }
let ruler: CanvasRenderingContext2D | null = null;
function fitVerse({ words, joined, leads, carved }: Verse, width: number, height: number, font: string): Fit {
  ruler ??= document.createElement("canvas").getContext("2d")!;
  ruler.font = `100px ${font}`;
  const wide = words.map(({ text }) => ruler!.measureText(text).width / 100);
  const lineWidth = (from: number, to: number) => wide.slice(from, to).reduce((sum, one) => sum + one, 0) + SPACE * (to - from - 1);
  const alone = !joined && !leads;
  // Al calado hay que dejarle sitio para que su mancha quepa entera.
  const tall = height * (carved ? 0.6 : alone ? 0.8 : 0.5);
  // Los renglones: los que dejan la letra más grande, parecidos de largo y sin una palabra suelta al final.
  let best = { score: -Infinity, em: 40, cuts: [0], rows: [1] };
  const search = (cuts: number[]) => {
    const rows = cuts.map((from, index) => lineWidth(from, cuts[index + 1] ?? words.length));
    const longest = Math.max(...rows);
    const em = Math.min((width * (carved ? 0.78 : 0.9)) / (longest + (cuts.length > 1 ? 0.5 : 0)), tall / (cuts.length * LINE + TAIL), height * (alone && !carved ? 0.4 : 0.32));
    const loose = cuts.filter((from) => from && /^(?:de|del|el|la|los|las|y|a|en|un|una|mi|tu|su|que|the|a|of|to|and)$/i.test(words[from - 1].text)).length;
    const score = em / height - (1 - Math.min(...rows) / longest) * 0.07 - loose * 0.05;
    if (score > best.score) best = { score, em, cuts, rows };
    if (cuts.length < (alone ? 4 : 3)) for (let at = cuts[cuts.length - 1] + 1; at < words.length; at += 1) search([...cuts, at]);
  };
  search([0]);
  const { em, cuts, rows } = best;
  return { em, cuts, wide, rows, width: (Math.max(...rows) + (cuts.length > 1 ? 0.5 : 0)) * em, height: (cuts.length * LINE + TAIL) * em };
}

/** Un verso con todo en su sitio. Las medidas van desde su centro. */
interface Sheet {
  span: number;
  half: Pair;
  pen: Pair;
  blots: Blot[];
  /** Medio tamaño contando sus manchas. */
  zone: Pair;
  path: { time: number; at: Pair }[];
  /** Lo dibuja en un lienzo de datos: rojo, el trazo; azul, en qué momento se escribe. */
  draw(density: number): HTMLCanvasElement;
}

function layVerse(card: Verse, fit: Fit, font: string): Sheet {
  const { em, cuts, wide } = fit;
  const { words } = card;
  const width = fit.width + AIR * 2 * em;
  const height = fit.height + AIR * 2 * em;
  const next = roller(card.seed);

  const last = words[words.length - 1];
  const flourish = Math.max(0.7, Math.min(2.4, last.end - last.start - 0.4));
  const span = Math.max(0.5, last.end - card.start + 0.3 + flourish * 0.6);
  const when = (time: number) => Math.min(1, Math.max(0, (time - card.start) / span));
  const top = AIR * em;
  const total = fit.rows;
  const longest = Math.max(...total);
  const blots: Blot[] = [];
  let pen: Pair = [0, 0];

  const path: Sheet["path"] = [];
  type Pen = CanvasRenderingContext2D;
  const inks: ((context: Pen) => void)[] = [];
  // Cuándo se escribe cada punto: por franjas y, encima, con la forma de cada palabra, que así no pierde ni colas ni tildes.
  const bands: ((times: Pen) => void)[] = [];
  const shapes: ((times: Pen) => void)[] = [];
  const shade = (times: Pen, x: number, w: number, from: number, to: number) => {
    const fill = times.createLinearGradient(x, 0, x + w, 0);
    fill.addColorStop(0, `rgb(0 0 ${Math.round(when(from) * 255)})`);
    fill.addColorStop(1, `rgb(0 0 ${Math.round(when(to) * 255)})`);
    return fill;
  };
  const band = (x: number, y: number, w: number, h: number, from: number, to: number) => {
    bands.push((times) => { times.fillStyle = shade(times, x, w, from, to); times.fillRect(x, y, w, h); });
  };

  cuts.forEach((from, row) => {
    const to = cuts[row + 1] ?? words.length;
    const slack = longest - total[row];
    const shift = cuts.length === 1 ? 0 : row % 2 ? Math.min(slack, 0.5 + slack * 0.6) : slack * 0.15;
    let x = (AIR + shift) * em;
    const base = top + (row * LINE + ABOVE * LINE + 0.1) * em;
    const floor = row ? Math.round(base - ABOVE * LINE * em) : 0;
    const ceil = Math.round(base + (1 - ABOVE) * LINE * em);
    let edge = 0;
    for (let index = from; index < to; index += 1) {
      const word = words[index];
      const w = wide[index] * em;
      const stop = Math.min(word.start + penTime(word), words[index + 1]?.start ?? Infinity);
      const wobble = (next() - 0.5) * 0.09 * em;
      const tilt = (next() - 0.5) * 0.05 - 0.02;
      const at = x;
      const write = (target: Pen, put: () => void) => {
        target.save();
        target.translate(at, base + wobble);
        target.rotate(tilt);
        target.font = `${em}px ${font}`;
        put();
        target.restore();
      };
      inks.push((context) => write(context, () => context.fillText(word.text, 0, 0)));
      path.push({ time: word.start, at: [x, base - em * 0.2] }, { time: stop, at: [x + w, base - em * 0.2] });
      shapes.push((times) => write(times, () => {
        times.fillStyle = times.strokeStyle = shade(times, 0, w, word.start, stop);
        times.lineWidth = em * 0.16;
        times.strokeText(word.text, 0, 0);
        times.fillText(word.text, 0, 0);
      }));
      const end = index === to - 1 ? width : x + w + (SPACE / 2) * em;
      band(edge, floor, x - edge, ceil - floor, word.start, word.start);
      band(x, floor, w, ceil - floor, word.start, stop);
      band(x + w, floor, end - x - w, ceil - floor, stop, stop);
      edge = end;
      // Donde la pluma se detiene, gotea.
      const held = word.end - word.start;
      if (held > 0.75 || next() < 0.22) blots.push({ x: x + w * (0.35 + next() * 0.6), y: base + (next() - 0.35) * 0.4 * em, size: em * (0.28 + Math.min(1.6, held) * 0.42 + next() * 0.2), at: word.start + Math.min(0.5, held * 0.4), tint: 1 });
      pen = [x + w, base];
      x += w + SPACE * em;
    }
    if (row === cuts.length - 1) {
      // La rúbrica, de un solo trazo que engorda y se afina.
      const y = ceil;
      const x1 = pen[0] + 0.12 * em;
      const x0 = Math.max(em * 0.12, x1 - (1.6 + next() * 1.2) * em);
      const dip = (0.13 + next() * 0.08) * em;
      inks.push((context) => {
        const at = (part: number) => [x0 + (x1 - x0) * part, y + 0.1 * em + Math.sin(part * 5.4 + 0.4) * dip * (1 - part * 0.7) * 0.6] as const;
        for (let step = 0; step < 46; step += 1) {
          const part = step / 46;
          context.beginPath();
          context.moveTo(...at(part));
          context.lineTo(...at(part + 1 / 44));
          context.lineCap = "round";
          context.lineWidth = em * (0.012 + 0.034 * Math.sin(part * Math.PI) ** 1.5);
          context.stroke();
        }
      });
      const from = Math.min(last.end, last.start + 0.5);
      band(0, y, x0, height - y, from, from);
      band(x0, y, x1 - x0, height - y, from, from + flourish * 0.8);
      band(x1, y, width - x1, height - y, from + flourish * 0.8, from + flourish * 0.8);
    }
  });
  // Pocas y separadas: las que pisan a otra mayor se quitan.
  blots.sort((a, b) => b.size - a.size);
  for (let index = blots.length - 1; index > 0; index -= 1) if (index >= 3 || blots.slice(0, index).some(({ x, size }) => Math.abs(x - blots[index].x) < size * 1.6)) blots.splice(index, 1);
  // Salpicaduras: unas gotas alrededor de las mayores.
  blots.slice(0, 2).forEach((blot) => {
    const angle = next() * 6.28;
    for (let drop = 0; drop < 3; drop += 1) {
      const far = blot.size * (0.9 + next() * 1.1);
      const way = angle + (next() - 0.5) * 1.5;
      blots.push({ x: blot.x + Math.cos(way) * far, y: blot.y + Math.sin(way) * far * 0.8, size: em * (0.02 + next() * 0.045), at: blot.at + 0.06 + next() * 0.12, tint: 0 });
    }
  });
  const centred = ([x, y]: Pair): Pair => [x - width / 2, y - height / 2];
  const placed = blots.map((blot) => { const [x, y] = centred([blot.x, blot.y]); return { ...blot, x, y }; });
  const reach = (side: "x" | "y", half: number) => Math.max(half, ...placed.map((blot) => Math.abs(blot[side]) + blot.size * 2.6));
  const draw = (density: number) => {
    const [canvas, clock] = [0, 1].map(() => {
      const one = document.createElement("canvas");
      one.width = Math.round(width * density);
      one.height = Math.round(height * density);
      return one;
    });
    const [context, times] = [canvas, clock].map((one) => one.getContext("2d")!);
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    [context, times].forEach((one) => { one.scale(density, density); one.textBaseline = "alphabetic"; one.lineJoin = "round"; });
    context.fillStyle = context.strokeStyle = "#f00";
    inks.forEach((ink) => ink(context));
    bands.forEach((one) => one(times));
    shapes.forEach((shape) => shape(times));
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.globalCompositeOperation = "lighter";
    context.drawImage(clock, 0, 0);
    return canvas;
  };
  return { span, half: [width / 2, height / 2], pen: centred(pen), blots: placed, zone: [reach("x", width / 2), reach("y", height / 2)], path: path.map(({ time, at }) => ({ time, at: centred(at) })), draw };
}

const BLOTS = 9;
const VERTEX = `#version 300 es
in vec2 a;out vec2 uv;void main(){uv=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0.,1.);}`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
out vec4 color;
uniform vec2 size, eye;
uniform mat3 lens;
uniform vec3 ink, wash;
uniform sampler2D sheetA, sheetB;
// Verso que suena (A) y el que se va (B): segundos desde que empieza, cuánto tarda en escribirse, tamaño de letra y semilla.
uniform vec4 verseA, verseB;
// Cuánto se ha ido (0-1), cómo se va (0 agua, 1 papel, 2 mancha) y si está calado.
uniform vec3 goneA, goneB;
// Dónde está en la hoja, y coseno y seno de su giro; medio tamaño de su dibujo.
uniform vec4 placeA, placeB;
uniform vec2 halfA, halfB;
uniform vec4 blotA[${BLOTS}], blotB[${BLOTS}];
uniform float tintA[${BLOTS}], tintB[${BLOTS}];
// La mancha grande: dónde está y su giro; medio tamaño y de dónde sale; segundos creciendo, cuánto se ha secado, letra y semilla.
uniform vec4 pool, flow, falls[${FALLS}];
uniform vec2 reach;
uniform float seed, unit, grain;
// Hasta dónde llega lo de cada verso.
uniform vec2 zoneA, zoneB;

// El grano ya calculado (lib/inkPaper.ts).
uniform sampler2D paper;
float noise(vec2 p){return textureLod(paper,p/${CELLS}.,0.).r;}
float fbm(vec2 p){return textureLod(paper,p/${CELLS}.,0.).g;}
// Una textura leída con curvas en vez de a tramos rectos: muy ampliada no se le ven los cuadros.
vec4 curved(sampler2D from,vec2 at,int level){
  vec2 n=vec2(textureSize(from,level)),x=at*n-.5,f=fract(x);x-=f;
  vec2 g=1.-f,a=g*g*g/6.,d=f*f*f/6.,b=2./3.-.5*f*f*(2.-f),c=1.-a-b-d;
  vec2 u=a+b,v=c+d,lo=(x-.5+b/u)/n,hi=(x+1.5+d/v)/n;
  float l=float(level);
  return (textureLod(from,lo,l)*u.x+textureLod(from,vec2(hi.x,lo.y),l)*v.x)*u.y+(textureLod(from,vec2(lo.x,hi.y),l)*u.x+textureLod(from,hi,l)*v.x)*v.y;
}
vec4 blurred(sampler2D from,vec2 at,float level){
  float low=floor(level);
  return mix(curved(from,at,int(low)),curved(from,at,int(low)+1),level-low);
}
vec2 swirl(vec2 p){return curved(paper,p/${CELLS}.,0).ba;}
vec2 local(vec2 p,vec4 place){p-=place.xy;return vec2(p.x*place.z+p.y*place.w,p.y*place.z-p.x*place.w);}

// Trazo de un verso en este punto: cuánta tinta hay, cómo de cargada, el cerco oscuro y cuánto se ha diluido.
vec4 stroke(sampler2D sheet, vec4 verse, vec3 gone, vec2 half_, vec2 p, float foot, float rough, float fibre){
  float em=verse.z;
  vec2 edge_=abs(p)-half_-em*2.2*gone.x;
  if(verse.x<0.||max(edge_.x,edge_.y)>0.)return vec4(0.);
  // Lo que mide un punto de su dibujo.
  float fine=half_.x*2./float(textureSize(sheet,0).x), lod=log2(max(1.,foot*.6/fine)), left=0.;
  vec2 q=p;
  if(gone.x>0.&&gone.z<.5){
    // Se va en el orden en que se escribió, y cada parte a su aire.
    float turn=curved(sheet,p/half_*.5+.5,5).b;
    left=clamp(gone.x*1.75-turn*.5-noise(p/em*.8+verse.w)*.25,0.,1.);
    float carry=em*(gone.y<.5?1.15:.3)*left*(.35+.65*left);
    for(int i=0;i<6;i++){
      float f=float(i);
      q-=swirl(q/em*(.75+.3*f)+verse.w+vec2(f*3.1,left*.5))*carry*(.34-.035*f);
    }
    q.y+=em*(gone.y<.5?.28:0.)*left*left;
  }
  vec2 at=q/half_*.5+.5;
  // Suavizado: el navegador pinta los degradados con un tramado que en la punta de la pluma se vería a rayas.
  float age=verse.x-curved(sheet,at,2).b*verse.y+(fibre-.5)*.08;
  if(age<=0.)return vec4(0.);
  float soak=1.-exp(-age*1.1), fresh=exp(-age*3.2);
  // Recién puesta se abomba; luego se mete por las fibras del papel, sin llegar a cerrar los huecos de las letras.
  float grit=(rough-.5)*.26*soak+(fibre-.5)*.13*soak+fresh*.1;
  float edge=mix(.6,.5,soak), have=0., field=0.;
  // Cuatro muestras por píxel: el borde sale liso.
  for(int i=0;i<4;i++){
    vec2 off=vec2(i<2?-.125:.125,(i&1)==0?-.375:.375);
    if(i>1)off.y=-off.y*.34;
    vec2 one=textureLod(sheet,at+off*foot*.5/half_,lod).rg;
    float ink_=one.r*.66+one.g*.62+grit;
    field+=ink_*.25;
    have+=smoothstep(edge-.13,edge+.13,ink_)*.25;
  }
  float rim=1.-smoothstep(edge+.02,edge+.42,field);
  have*=mix(.8+rim*.2-(rough-.5)*.3,1.,fresh);
  if(left>0.){
    // Diluida: la misma tinta en más sitio, cada vez más clara. Dos difuminados, que es como se abre una gota.
    // Empieza nítida: primero la arrastra la corriente y luego se abre.
    float size_=log2(em/fine), open=left*left*(3.-2.*left);
    float near=blurred(sheet,at,max(0.,mix(0.,size_-3.4,open))).r, wide=blurred(sheet,at,max(0.,mix(size_-5.,size_-2.2,open))).r;
    // Fuera de su dibujo no hay nada que difuminar.
    vec2 rim_=smoothstep(vec2(0.),vec2(.1),min(at,1.-at));
    near*=rim_.x*rim_.y;wide*=rim_.x*rim_.y;
    float thin=1.-exp(-(near*1.9+wide*2.6)*(1.1+.8*(rough-.5)));
    have=mix(have,thin,smoothstep(.04,.5,left))*pow(1.-left,.85);
  }
  // Y un cerco oscuro alrededor, para que se lea sobre un fondo claro.
  float dusk=textureLod(sheet,at,lod).g*smoothstep(0.,.5,age)*(1.-left)*(1.-left);
  return vec4(have*smoothstep(0.,.16,age),0.,dusk,left);
}

// Las manchas de un verso, sin tocarse los bordes: cada una con su cerco.
vec2 blots(vec4 all[${BLOTS}],float tints[${BLOTS}],vec2 p,float gone,float foot,float rough,float fibre){
  float body=0.,drops=0.;
  for(int i=0;i<${BLOTS};i++){
    vec4 b=all[i];
    if(b.w<=0.)continue;
    vec2 d=p-b.xy;
    float r=b.z*(1.-exp(-b.w*4.5))*(1.+.32*(1.-exp(-b.w*.45)))*(1.+.45*gone);
    float far=length(d);
    if(far>r*2.)continue;
    vec2 way=d/max(far,.001);
    float wild=tints[i]>.5?1.:.35;
    float at=far/r+((noise(way*1.3+b.xy*.031+40.)-.5)*.6+(noise(p/b.z*2.6+b.yx*.07+40.)-.5)*.34+(rough-.5)*.26+(fibre-.5)*.05)*wild;
    float px=1.4*foot/r;
    // Al irse se abre y pierde el borde.
    float in_=1.-smoothstep(1.-px-.02-.6*gone,1.+px,at);
    float ring=smoothstep(.62,.98,at)*in_*(1.-gone);
    if(tints[i]>.5)body=max(body,in_*(.3+.2*(rough-.3)+.34*ring)*mix(1.,.72,1.-exp(-b.w*.5)));
    else drops=max(drops,in_);
  }
  return vec2(body,drops);
}

void main(){
  // Del ojo a la hoja: dónde cae este píxel y cuánto papel abarca.
  vec3 ray=lens*vec3(uv*size-eye,1.);
  if(ray.z<=0.){color=vec4(0.);return;}
  vec2 p=ray.xy/ray.z;
  float foot=unit*max(.6,lens[2].z/ray.z);
  vec2 pa=local(p,placeA), pb=local(p,placeB);
  // Donde no hay nada no se calcula nada: casi toda la hoja.
  vec2 da=abs(pa)-zoneA-verseA.z*2.2*goneA.x, db=abs(pb)-zoneB-verseB.z*2.2*goneB.x;
  bool nearA=verseA.x>=0.&&goneA.x<1.&&max(da.x,da.y)<0., nearB=verseB.x>=0.&&goneB.x<1.&&max(db.x,db.y)<0.;
  vec2 o=local(p,pool), gap=abs(o)-reach*1.9;
  if(!nearA&&!nearB&&(flow.x<=0.||max(gap.x,gap.y)>0.)){color=vec4(0.);return;}
  // El papel es el mismo para todos: si cambiara con el verso, los bordes saltarían.
  float rough=fbm(p/grain*3.1+seed), fibre=noise(p/grain*vec2(26.,19.)+rough*4.);
  vec4 a=nearA?stroke(sheetA,verseA,goneA,halfA,pa,foot,rough,fibre):vec4(0.), b=nearB?stroke(sheetB,verseB,goneB,halfB,pb,foot,rough,fibre):vec4(0.);
  float outA=1.-smoothstep(.1,1.,goneA.x), outB=1.-smoothstep(.1,1.,goneB.x);
  vec2 sa=nearA?blots(blotA,tintA,pa,goneA.x,foot,rough,fibre)*outA:vec2(0.), sb=nearB?blots(blotB,tintB,pb,goneB.x,foot,rough,fibre)*outB:vec2(0.);

  // La mancha grande. Nada se mueve ni se amplía: caen varias gotas en puntos fijos del papel, cada una
  // empapa a su ritmo, se juntan y frenan al llegar a la orilla, que está decidida desde el principio.
  float sea=0.,shore=0.,thin=1.,soaked=0.;
  if(flow.x>0.){
    float em=flow.z, now=flow.x/${GROW_SEC.toFixed(2)};
    vec2 q=o/reach;
    float r=pow(pow(abs(q.x),2.4)+pow(abs(q.y),2.4),1./2.4);
    if(r<1.9){
      float big=fbm(o/em*.75+flow.w*1.7+60.);
      vec2 u=o/em*.62+flow.w*.7+60.;
      u+=(vec2(noise(u*1.5+3.),noise(u*1.5+19.))-.5)*.9;
      float lobes=noise(u)*.7+noise(u*2.6+5.)*.3, grit=(rough-.5)*.09+(fibre-.5)*.014;
      // La orilla, con alguna lengua hacia fuera. Sigue calando muy despacio, y al secarse un poco más.
      float edge=r+(lobes-.5)*.26-.17*smoothstep(.35,.9,noise(u*.95+9.))+grit-.07*(1.-exp(-max(0.,flow.x-${GROW_SEC.toFixed(2)})*.4))-.12*flow.y-1.;
      // Hasta dónde ha llegado el agua: por unas zonas del papel corre más que por otras.
      float slow=.62+.8*lobes+.35*(big-.4), front=9.;
      for(int i=0;i<${FALLS};i++){
        float since=clamp((now-falls[i].z)/(1.-falls[i].z),0.,1.);
        if(since<=0.)continue;
        float one=length((q-falls[i].xy)*vec2(1.,.85))*slow+grit*1.6-falls[i].w*(1.-pow(1.-since,1.55));
        float mix_=clamp(.5+.5*(front-one)/.24,0.,1.);
        front=mix(front,one,mix_)-.24*mix_*(1.-mix_);
      }
      float meet=clamp(.5+.5*(front-edge)/.3,0.,1.);
      float rim=mix(edge,front,meet)+.3*meet*(1.-meet);
      // Mojado avanza difuso; al asentarse se le marca el borde.
      float calm=smoothstep(.45,1.1,now), px=1.6*foot/min(reach.x,reach.y);
      float wet=mix(.2,.025,calm)+.3*flow.y;
      sea=1.-smoothstep(-px-wet,px,rim);
      soaked=smoothstep(.02,.42,-front);
      shore=(smoothstep(-.2,-.01,rim)*.6+smoothstep(-.07,-.005,rim)*.4)*sea*(1.-flow.y)*mix(.35,1.,calm);
      // Aguada: nubes de más y menos pigmento, que el agua empuja hacia el borde.
      thin=.62+.5*(big-.42)+.3*(rough-.4)+.42*shore;
      // Por delante va casi solo agua; el color llega detrás.
      thin*=mix(.5,1.,soaked);
      if(flow.y>0.){
        // Se aclara a nubes, primero donde había menos.
        float dry=flow.y*1.5-.42;
        sea*=smoothstep(dry-.05,dry+.42,big*.6+lobes*.3+rough*.15)*(1.-smoothstep(.75,1.,flow.y));
      }
    }
  }

  float writeA=goneA.z>.5?0.:a.x, writeB=goneB.z>.5?0.:b.x;
  float carve=max(goneA.z>.5?a.x:0.,goneB.z>.5?b.x:0.);
  float body=max(sa.x,sb.x), drops=max(sa.y,sb.y)*.92;
  // Al diluirse, la tinta blanca toma el color de la canción.
  float melt=(writeA*a.w+writeB*b.w)/max(.001,writeA+writeB);
  float line=max(max(writeA,writeB),drops);
  // Fuera de la mancha grande se escribe; dentro, se cala.
  // Lo que ya estaba escrito no se tapa: se deshace según se moja.
  float white=line*(1.-sea*soaked);
  float tinted=max(body*(1.-sea),sea*clamp(thin,.3,1.))*(1.-carve*.96)*(1.-white);
  float dusk=.5*max(goneA.z>.5?0.:a.z,goneB.z>.5?0.:b.z)*(1.-sea)*(1.-white-tinted);
  // El hueco de lo calado es oscuro aunque el fondo no lo sea.
  dusk=max(dusk,.8*min(1.,carve*1.2)*sea);
  color=vec4(mix(ink,wash,.75*smoothstep(.1,.75,melt))*white+wash*tinted,min(1.,white+tinted+dusk));
}`;

// Prepara el dibujo de un verso: le añade en verde el trazo difuminado, primero a lo ancho y luego a lo alto.
const SOFT_VERTEX = `#version 300 es
in vec2 a;out vec2 uv;void main(){uv=a;gl_Position=vec4(a*2.-1.,0.,1.);}`;
const SOFT_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;out vec4 color;
uniform sampler2D from, sharp;
uniform vec2 pace;
uniform float last;
void main(){
  float sum=0.,all=0.;
  for(int i=-7;i<=7;i++){float w=exp(-float(i*i)*.085);sum+=texture(from,uv+pace*float(i)).r*w;all+=w;}
  vec4 s=texture(sharp,uv);
  color=last>.5?vec4(s.r,sum/all,s.b,1.):vec4(sum/all,0.,0.,1.);
}`;

/** Las gotas que forman una mancha grande: dónde caen, cuándo (0-1) y hasta dónde empapan. Medidas en medias manchas. */
function fallsOf(seed: number, pen: Pair) {
  const next = roller(seed ^ 0x5bd1e995);
  const far = Math.max(1, Math.hypot(...pen) / 0.62);
  const drops = [pen[0] / far, pen[1] / far, 0, 1.6];
  const turn = Math.atan2(pen[1], pen[0]);
  for (let index = 1; index < FALLS; index += 1) {
    const way = turn + (index / FALLS) * Math.PI * 2 + (next() - 0.5) * 0.9;
    const out = 0.3 + next() * 0.34;
    drops.push(Math.cos(way) * out, Math.sin(way) * out, 0.1 + ((index * 3) % FALLS) * 0.08 + next() * 0.07, 1.2 + next() * 0.4);
  }
  return drops;
}

/** Lo que puede medir el dibujo de un verso. */
const SHEET_SIDE = 4096;
const SHEET_AREA = 4_500_000;

/** El lienzo entero y, dentro de él, el hueco de la letra. */
export interface InkRoom { width: number; height: number; box: [x: number, y: number, w: number, h: number] }
export interface InkView {
  /** `density`: píxeles del lienzo por cada uno de la página. */
  resize(room: InkRoom, density: number): void;
  /** Cambia solo la finura del lienzo, sin volver a escribir nada. */
  refine(density: number): void;
  /** `beat`: con cuánta fuerza golpea el bajo (0-1). */
  paint(t: number, beat?: number): void;
  dispose(): void;
}

/** Prepara el lienzo, o `null` si este equipo no puede. */
export function createInk(canvas: HTMLCanvasElement, verses: Verse[], font: string, colours: { ink: number[]; wash: number[] }): InkView | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const build = (kind: number, source: string) => {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.warn("FARREO: tinta:", gl.getShaderInfoLog(shader));
    return shader;
  };
  const link = (vertex: string, fragment: string) => {
    const made = gl.createProgram()!;
    gl.attachShader(made, build(gl.VERTEX_SHADER, vertex));
    gl.attachShader(made, build(gl.FRAGMENT_SHADER, fragment));
    gl.bindAttribLocation(made, 0, "a");
    gl.linkProgram(made);
    return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null;
  };
  const [program, soft] = [link(VERTEX, FRAGMENT), link(SOFT_VERTEX, SOFT_FRAGMENT)];
  if (!program || !soft) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 2, 0, 0, 2]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const slots = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => { if (!slots.has(name)) slots.set(name, gl.getUniformLocation(program, name)); return slots.get(name)!; };
  const shape = (name: number, small: number, wrap: number) => [[gl.TEXTURE_WRAP_S, wrap], [gl.TEXTURE_WRAP_T, wrap], [gl.TEXTURE_MIN_FILTER, small], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]].forEach(([key, value]) => gl.texParameteri(name, key, value));
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, PAPER_SIDE, PAPER_SIDE, 0, gl.RGBA, gl.FLOAT, paperGrain());
  shape(gl.TEXTURE_2D, gl.LINEAR, gl.REPEAT);
  gl.uniform1i(at("paper"), 3);
  const softAt = Object.fromEntries(["from", "sharp", "pace", "last"].map((name) => [name, gl.getUniformLocation(soft, name)]));
  const target = gl.createFramebuffer();
  gl.uniform3fv(at("ink"), colours.ink);
  gl.uniform3fv(at("wash"), colours.wash);

  let size: Pair = [0, 0];
  let fits: Fit[] = [];
  let sheets: Sheet[] = [];
  let places: Place[] = [];
  let camera: ReturnType<typeof planCamera> | null = null;
  /** Finura de los versos dibujados, por encima de la del lienzo: la cámara se les acerca. */
  let detail = 3;
  const detailOf = (index: number) => {
    const [w, h] = sheets[index].half;
    return Math.min(detail, SHEET_SIDE / (w * 2), Math.sqrt(SHEET_AREA / (w * h * 4)));
  };

  const textures = new Map<number, WebGLTexture>();
  // Dibujar un verso cuesta varios fotogramas: se hace por partes, una en cada uno.
  let work: { index: number; steps: (() => void)[] } | null = null;
  const start = (index: number) => {
    const sheet = sheets[index];
    let drawn: HTMLCanvasElement;
    const [raw, half, done] = [0, 1, 2].map(() => gl.createTexture()!);
    const bind = (texture: WebGLTexture) => { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, texture); };
    const pass = (from: WebGLTexture, to: WebGLTexture, across: boolean) => {
      const { width, height } = drawn;
      bind(to);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, to, 0);
      gl.viewport(0, 0, width, height);
      gl.useProgram(soft);
      bind(from);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, raw);
      gl.uniform1i(softAt.from, 2);
      gl.uniform1i(softAt.sharp, 4);
      const pace = (fits[index].em * 0.045 * detailOf(index)) / 2.4;
      gl.uniform2f(softAt.pace, across ? pace / width : 0, across ? 0 : pace / height);
      gl.uniform1f(softAt.last, across ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(program);
    };
    work = { index, steps: [
      () => { drawn = sheet.draw(detailOf(index)); },
      () => {
        bind(raw);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawn);
        [raw, half, done].forEach((texture) => { bind(texture); shape(gl.TEXTURE_2D, texture === done ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.CLAMP_TO_EDGE); });
      },
      () => {
        pass(raw, half, true);
        pass(half, done, false);
        // Los tamaños pequeños son el difuminado de la tinta al diluirse.
        bind(done);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.deleteTexture(raw);
        gl.deleteTexture(half);
        textures.set(index, done);
      },
    ] };
  };
  const advance = () => { work?.steps.shift()?.(); if (!work?.steps.length) work = null; };
  const textureOf = (index: number) => {
    if (!textures.has(index)) {
      if (work && work.index !== index) while (work) advance();
      if (!work) start(index);
      while (work) advance();
    }
    return textures.get(index)!;
  };
  const drop = (keep: (index: number) => boolean) => textures.forEach((texture, index) => { if (!keep(index)) { gl.deleteTexture(texture); textures.delete(index); } });
  const goneAt = (verse: Verse, t: number) => Math.min(1, Math.max(0, (t - verse.leave) / verse.out));
  const turnOf = ({ angle }: Place) => [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)] as const;

  const put = (side: "A" | "B", index: number, t: number) => {
    const verse = verses[index];
    const texture = verse ? textureOf(index) : null;
    gl.activeTexture(side === "A" ? gl.TEXTURE0 : gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(at(`sheet${side}`), side === "A" ? 0 : 1);
    const spots = new Float32Array(BLOTS * 4);
    const tints = new Float32Array(BLOTS);
    if (verse) {
      const { span, half, blots, zone } = sheets[index];
      gl.uniform4f(at(`verse${side}`), t < verse.start - LEAD - 0.05 ? -1 : t - verse.start + LEAD, span, fits[index].em, verse.seed % 97);
      gl.uniform3f(at(`gone${side}`), goneAt(verse, t), ["wash", "soak", "flood"].indexOf(verse.exit), verse.carved ? 1 : 0);
      gl.uniform4f(at(`place${side}`), ...places[index].at, ...turnOf(places[index]));
      gl.uniform2f(at(`half${side}`), ...half);
      gl.uniform2f(at(`zone${side}`), ...zone);
      blots.slice(0, BLOTS).forEach((blot, n) => { spots.set([blot.x, blot.y, blot.size, t - blot.at], n * 4); tints[n] = blot.tint; });
    } else gl.uniform4f(at(`verse${side}`), -1, 1, 40, 0);
    gl.uniform4fv(at(`blot${side}[0]`), spots);
    gl.uniform1fv(at(`tint${side}[0]`), tints);
  };

  return {
    resize({ width, height, box: [x, y, w, h] }, density) {
      size = [width, height];
      detail = Math.min(3.2, Math.max(1.5, density * 1.6));
      fits = verses.map((verse) => fitVerse(verse, w, h, font));
      sheets = verses.map((verse, index) => layVerse(verse, fits[index], font));
      const subjects = verses.map(({ start: from, end, seed, joined, carved }, index) => {
        const { em, width: wide, height: tall } = fits[index];
        const air = carved ? em * 0.7 : 0;
        return { start: from, end, seed, joined, carved, half: [wide / 2 + air, tall / 2 + air] as Pair, path: sheets[index].path };
      });
      places = placeVerses(subjects, w, h);
      camera = planCamera(subjects, places, w, h);
      gl.uniform2f(at("size"), width, height);
      gl.uniform2f(at("eye"), x + w / 2, y + h / 2);
      gl.uniform1f(at("grain"), h * 0.3);
      gl.uniform1f(at("seed"), (verses[0]?.seed ?? 0) % 29);
      drop(() => false);
      this.refine(density);
    },
    refine(density) {
      canvas.width = Math.round(size[0] * density);
      canvas.height = Math.round(size[1] * density);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(at("unit"), 1 / density);
    },
    paint(t) {
      if (!camera || !verses.length) return;
      let index = 0;
      while (index + 1 < verses.length && t >= verses[index + 1].start - LEAD) index += 1;
      put("A", index, t);
      put("B", index - 1, t);
      gl.uniformMatrix3fv(at("lens"), false, camera.lensAt(t));
      // La mancha grande es del verso calado: nace al irse el anterior y se seca al irse él.
      const inside = verses[index].carved ? index : verses[index + 1]?.carved && t > verses[index].leave ? index + 1 : verses[index - 1]?.carved && goneAt(verses[index - 1], t) < 1 ? index - 1 : -1;
      if (inside > 0) {
        const [place, last] = [places[inside], places[inside - 1]];
        const [cos, sin] = turnOf(place);
        // Centrada en lo escrito, que con los renglones escalonados no es el centro del verso.
        const across = sheets[inside].path.map(({ at: [x] }) => x);
        const [from, to] = [Math.min(...across), Math.max(...across)];
        const middle = (from + to) / 2;
        const { em, height } = fits[inside];
        const reach: Pair = [(to - from) / 2 + em * 1.35, height / 2 + em * 0.75];
        const spot: Pair = [place.at[0] + middle * cos, place.at[1] + middle * sin];
        // De dónde se levantó la pluma, visto desde la mancha: ahí cae la primera gota.
        const [cosLast, sinLast] = turnOf(last);
        const { pen } = sheets[inside - 1];
        const dx = last.at[0] + pen[0] * cosLast - pen[1] * sinLast - spot[0];
        const dy = last.at[1] + pen[0] * sinLast + pen[1] * cosLast - spot[1];
        gl.uniform4f(at("pool"), ...spot, cos, sin);
        gl.uniform2f(at("reach"), ...reach);
        gl.uniform4fv(at("falls"), fallsOf(verses[inside].seed, [(dx * cos + dy * sin) / reach[0], (dy * cos - dx * sin) / reach[1]]));
        gl.uniform4f(at("flow"), ((t - Math.max(verses[inside - 1].leave, verses[inside].start - verses[inside].grow)) * GROW_SEC) / verses[inside].grow, goneAt(verses[inside], t), em, verses[inside].seed % 89);
      } else gl.uniform4f(at("flow"), 0, 0, 1, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // El siguiente se va dejando escrito con tiempo.
      if (work) advance();
      else if (index + 1 < verses.length && !textures.has(index + 1) && t > verses[index].start + 0.4) start(index + 1);
      drop((one) => Math.abs(one - index) <= 1);
    },
    dispose() { drop(() => false); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

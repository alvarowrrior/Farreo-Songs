// El dibujo de las letras «dentro de la máquina» (lib/lyricCode.ts), con WebGL. Cada letra es un
// cuadradito que mira su contorno en un atlas de distancias: sale nítida a cualquier tamaño y
// desenfocarla según lo lejos que esté no cuesta nada.

import { chance, codeAround, NOISE, planWorld, type CodeCard, type CodeWorld, type Glyph } from "@/lib/lyricCode";
import type { InkView } from "@/lib/lyricInk";
import { EYE, inside, viewFrom, type Pose } from "@/lib/pose";
import type { Rgb } from "@/lib/coverInk";

/** Letra con la que se dibuja el atlas, y aire alrededor: hasta ahí llega el desenfoque. */
const EM = 64;
const AIR = 14;
const COLUMNS = 16;
const FAR = 1e10;

export interface CodeAtlas { canvas: ImageData; signs: Map<string, number>; cell: [number, number]; rows: number; advance: number }

/** Distancia al borde más cercano, por filas y por columnas (Felzenszwalb). */
function spread(grid: Float32Array, width: number, height: number) {
  const most = Math.max(width, height);
  const [line, turns, edges] = [new Float32Array(most), new Uint16Array(most), new Float32Array(most + 1)];
  const pass = (offset: number, stride: number, count: number) => {
    let last = 0;
    turns[0] = 0;
    [edges[0], edges[1]] = [-FAR, FAR];
    line[0] = grid[offset];
    for (let q = 1; q < count; q += 1) {
      line[q] = grid[offset + q * stride];
      let cross = 0;
      do {
        const r = turns[last];
        cross = (line[q] - line[r] + q * q - r * r) / (q - r) / 2;
      } while (cross <= edges[last] && --last > -1);
      last += 1;
      turns[last] = q;
      [edges[last], edges[last + 1]] = [cross, FAR];
    }
    for (let q = 0, k = 0; q < count; q += 1) {
      while (edges[k + 1] < q) k += 1;
      const r = turns[k];
      grid[offset + q * stride] = line[r] + (q - r) ** 2;
    }
  };
  for (let x = 0; x < width; x += 1) pass(x, width, height);
  for (let y = 0; y < height; y += 1) pass(y * width, 1, width);
}

/** Tiempo seguido que se trabaja sin soltar la página. */
const SLICE_MS = 6;

const NEEDED = [...NOISE, ".", ...Array.from({ length: 94 }, (_, code) => String.fromCharCode(code + 33))];
let latest: { key: string; atlas: Promise<CodeAtlas> } | null = null;

/** Los signos que hacen falta para esta letra. Si ya estaban dibujados (al afinarla con el audio, o en otra canción), se aprovechan. */
export function atlasFor(text: string, font: string): Promise<CodeAtlas> {
  const signs = [...new Set([...NEEDED, ...[...new Set(text)].sort()])].filter((sign) => sign.trim());
  const key = font + signs.join("");
  if (latest?.key !== key) latest = { key, atlas: makeAtlas(signs, font) };
  return latest.atlas;
}

/** Los dibuja poco a poco, para no congelar la página. */
async function makeAtlas(list: string[], font: string): Promise<CodeAtlas> {
  const signs = new Map(list.map((sign, index) => [sign, index]));
  const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const face = `700 ${EM}px ${font}`;
  pen.font = face;
  const wide = pen.measureText("0").width;
  const cell: CodeAtlas["cell"] = [Math.ceil(wide) + AIR * 2, Math.ceil(EM * 1.3) + AIR * 2];
  const [w, h] = cell;
  pen.canvas.width = w;
  pen.canvas.height = h;
  pen.font = face;
  pen.textAlign = "center";
  pen.fillStyle = "#fff";
  const rows = Math.ceil(signs.size / COLUMNS);
  const sheet = new ImageData(COLUMNS * w, rows * h);
  const [outer, inner] = [new Float32Array(w * h), new Float32Array(w * h)];
  let since = performance.now();
  for (const [sign, index] of signs) {
    pen.clearRect(0, 0, w, h);
    // Un signo de otro alfabeto puede ser más ancho que la casilla.
    pen.save();
    pen.translate(w / 2, AIR + EM * 0.98);
    pen.scale(Math.min(1, (wide * 1.05) / pen.measureText(sign).width), 1);
    pen.fillText(sign, 0, 0);
    pen.restore();
    const { data } = pen.getImageData(0, 0, w, h);
    for (let i = 0; i < w * h; i += 1) {
      const cover = data[i * 4 + 3] / 255;
      const edge = 0.5 - cover;
      outer[i] = cover >= 1 ? 0 : cover <= 0 ? FAR : Math.max(0, edge) ** 2;
      inner[i] = cover >= 1 ? FAR : cover <= 0 ? 0 : Math.max(0, -edge) ** 2;
    }
    spread(outer, w, h);
    spread(inner, w, h);
    const corner = Math.floor(index / COLUMNS) * h * sheet.width + (index % COLUMNS) * w;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const far = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
      sheet.data[(corner + y * sheet.width + x) * 4] = 255 * (0.5 + far / (2 * AIR));
    }
    if (performance.now() - since > SLICE_MS) { await new Promise((next) => setTimeout(next)); since = performance.now(); }
  }
  for (let i = 3; i < sheet.data.length; i += 4) sheet.data[i] = 255;
  return { canvas: sheet, signs, cell, rows, advance: wide / EM };
}

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 corner;
layout(location=1) in vec4 spot;   // dónde, y cuánto mide
layout(location=2) in vec4 look;   // signo, luz, blanco, dado
uniform vec4 turn; uniform vec3 at;
uniform vec4 lens;                 // aumento, centro, finura del lienzo
uniform vec2 size; uniform vec2 cells; uniform vec2 box; uniform float tall;
uniform float time, live, light, beat;
out vec2 uv; flat out vec4 ink; flat out vec2 edge;
vec3 spin(vec3 p){return p+2.*cross(turn.xyz,cross(turn.xyz,p)+turn.w*p);}
uint mixed(uint v){v^=v>>15;v*=0x2c1b3c6du;v^=v>>12;v*=0x297a2d39u;return v^(v>>15);}
void main(){
  vec3 middle=spin(spot.xyz)+at;
  float deep=-middle.z;
  float sign=look.x,lit=look.y*light;
  if(live>0.){
    // El código está vivo: de vez en cuando un signo cambia, y una marea de luz lo recorre.
    float when=floor(time*(1.5+look.w*2.)+look.w*40.);
    uint dice=mixed(uint(gl_InstanceID)*0x9e3779b9u+uint(when));
    if(dice%29u==0u)sign=float(dice/29u%${NOISE.length}u);
    float tide=.5+.5*sin(spot.x*3.1-time*.7+sin(spot.y*4.3+time*.43)*1.6+spot.z*2.7);
    lit*=.42+.5*tide*tide+.5*beat*(.35+.65*tide);
    // A lo lejos se pierde, y al pasar a su lado también: nada choca con la cámara.
    lit*=smoothstep(5.,2.4,deep);
    // Donde se lee, más tenue.
    vec2 seen=middle.xy/max(deep,.01)*vec2(${EYE.toFixed(2)},${EYE.toFixed(2)}/tall);
    lit*=mix(.45,1.,smoothstep(.2,.62,length(seen)));
  }
  lit*=smoothstep(.1,.42,deep);
  vec2 cell=box*spot.w;
  vec3 p=middle+spin(vec3(corner.x*cell.x,corner.y*cell.y,0.));
  float zoom=lens.x/max(deep,.01);
  // Desenfoque de objetivo: píxeles que se abre un punto según lo lejos que esté de lo que se lee.
  float blur=lens.x*abs(1./max(deep,.01)-1./${EYE.toFixed(2)})*mix(.0035,.0045,live);
  float em=spot.w*zoom;
  float reach=${(AIR / EM).toFixed(4)};
  float open=min(blur/em,reach*.85);
  // Lo que ya no cabe en el desenfoque, o se queda en nada de pequeño, pierde luz.
  lit*=min(1.,1./(1.+max(0.,blur/em-open)*5.))/(1.+open*2.5)*smoothstep(1.5,5.,em*lens.w);
  edge=vec2(open+.55/(em*lens.w),live>0.?.018:0.);
  ink=vec4(look.z,lit,0.,0.);
  vec2 slot=vec2(mod(sign,cells.x),floor(sign/cells.x));
  uv=(slot+corner+.5)/cells;
  float z=max(-p.z,.001);
  vec2 clip=(lens.yz+p.xy/z*lens.x)/size*2.-1.;
  bool off=deep<.1||lit<.004;
  gl_Position=off?vec4(2.,2.,2.,1.):vec4(clip.x*z,-clip.y*z,0.,z);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D atlas; uniform vec3 tint;
in vec2 uv; flat in vec4 ink; flat in vec2 edge;
out vec4 color;
void main(){
  float far=(texture(atlas,uv).r-.5)*${((2 * AIR) / EM).toFixed(4)};
  float a=smoothstep(-edge.x,edge.x,far-edge.y)*ink.y;
  color=vec4(mix(tint,vec3(1.),ink.x)*a,a);
}`;

const FLOATS = 8;
/** Pantallas que se dibujan por delante de la que toca. */
const NEXT = 1;

/** Prepara el lienzo, o `null` si este equipo no puede. */
export function createCode(canvas: HTMLCanvasElement, cards: CodeCard[], atlas: CodeAtlas, wash: Rgb): InkView | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
  if (!gl || !cards.length) return null;
  const program = gl.createProgram()!;
  [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]].forEach(([kind, source]) => {
    const shader = gl.createShader(kind as number)!;
    gl.shaderSource(shader, source as string);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.warn("FARREO: código:", gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  });
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const slots = new Map<string, WebGLUniformLocation | null>();
  const at = (name: string) => { if (!slots.has(name)) slots.set(name, gl.getUniformLocation(program, name)); return slots.get(name)!; };
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, atlas.canvas);
  gl.generateMipmap(gl.TEXTURE_2D);
  [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]].forEach(([key, value]) => gl.texParameteri(gl.TEXTURE_2D, key, value));
  gl.uniform2f(at("cells"), COLUMNS, atlas.rows);
  gl.uniform2f(at("box"), atlas.cell[0] / EM, atlas.cell[1] / EM);
  // Sobre un fondo del mismo color hace falta más luz que en papel.
  gl.uniform3fv(at("tint"), wash.map((value) => value + (1 - value) * 0.32));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const corners = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);
  interface Batch { bundle: WebGLVertexArrayObject; buffer: WebGLBuffer; count: number }
  const batch = (): Batch => {
    const made = { bundle: gl.createVertexArray()!, buffer: gl.createBuffer()!, count: 0 };
    gl.bindVertexArray(made.bundle);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, made.buffer);
    [1, 2].forEach((slot) => {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 4, gl.FLOAT, false, FLOATS * 4, (slot - 1) * 16);
      gl.vertexAttribDivisor(slot, 1);
    });
    return made;
  };
  const fill = (made: Batch, glyphs: Glyph[], use: number) => {
    const values = new Float32Array(glyphs.length * FLOATS);
    glyphs.forEach(({ sign, x, y, z, size, light, white }, n) => values.set([x, y, z, size, atlas.signs.get(sign) ?? 0, light, white, chance(n)], n * FLOATS));
    gl.bindBuffer(gl.ARRAY_BUFFER, made.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, values, use);
    made.count = glyphs.length;
  };
  const draw = ({ bundle, count }: Batch, place: Pose, view: Pose) => {
    const seen = inside(view, place);
    gl.uniform3f(at("at"), ...seen.at);
    gl.uniform4f(at("turn"), ...seen.turn);
    gl.bindVertexArray(bundle);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  };

  const words = batch();
  const blocks = new Map<number, Batch>();
  let size: [number, number] = [0, 0];
  let lens: [number, number, number] = [1, 0, 0];
  let tall = 1;
  let world: CodeWorld | null = null;
  const drop = (keep: (first: number) => boolean) => blocks.forEach(({ bundle, buffer }, first) => {
    if (keep(first)) return;
    gl.deleteVertexArray(bundle);
    gl.deleteBuffer(buffer);
    blocks.delete(first);
  });
  const blockOf = (first: number) => {
    let made = blocks.get(first);
    if (!made) {
      made = batch();
      // Lo que se va a cantar ya estaba escrito en el código de alrededor.
      const text = cards.slice(first, first + 3).map((card) => card.words.map((word) => word.text).join(" ")).join(" ");
      fill(made, codeAround(text, cards[first].seed, world!.hops[first], tall, atlas.advance), gl.STATIC_DRAW);
      blocks.set(first, made);
    }
    return made;
  };

  return {
    resize({ width, height, box: [x, y, w, h] }, density) {
      size = [width, height];
      lens = [w * EYE, x + w / 2, y + h / 2];
      if (!world || Math.abs(tall - h / w) > 0.001) {
        tall = h / w;
        world = planWorld(cards, tall, atlas.advance);
        drop(() => false);
      }
      this.refine(density);
    },
    refine(density) {
      canvas.width = Math.round(size[0] * density);
      canvas.height = Math.round(size[1] * density);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at("size"), ...size);
      gl.uniform4f(at("lens"), ...lens, density);
      gl.uniform1f(at("tall"), tall);
    },
    paint(t, beat = 0) {
      if (!world) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const view = viewFrom(world.camera(t));
      const index = world.indexAt(t);
      const { screens, places } = world;
      const now = screens[index];
      const near = [now ? screens[now - 1] : -1, now];
      for (let ahead = 0, last = now; ahead <= NEXT; ahead += 1) {
        last = screens.lastIndexOf(last) + 1;
        if (last >= cards.length) break;
        near.push(last);
      }
      gl.uniform1f(at("time"), t % 600);
      gl.uniform1f(at("beat"), beat);
      gl.uniform1f(at("live"), 1);
      near.forEach((first) => {
        if (first < 0) return;
        const made = blockOf(first);
        const light = world!.light(first, t);
        if (light < 0.004) return;
        gl.uniform1f(at("light"), light);
        draw(made, places[first], view);
      });
      drop((first) => near.includes(first));
      gl.uniform1f(at("live"), 0);
      gl.uniform1f(at("light"), 1);
      for (let one = Math.max(0, now ? screens[now - 1] : 0); one < Math.min(cards.length, index + 3); one += 1) {
        const glyphs = world.glyphs(one, t);
        if (!glyphs.length) continue;
        fill(words, glyphs, gl.STREAM_DRAW);
        draw(words, places[one], view);
      }
    },
    dispose() { drop(() => false); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

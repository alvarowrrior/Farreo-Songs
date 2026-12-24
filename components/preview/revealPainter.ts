// Dibujo del descubrimiento (RevealScene.tsx). Cada fotograma sale solo del tiempo,
// sin estado: si se pierden fotogramas, la escena sigue en su sitio y con el sonido.

import { REVEAL_END, REVEAL_GATHER, REVEAL_HIT, REVEAL_NOTES } from "@/lib/revealScore";

export interface RevealTarget {
  /** Centro y lado de la funda, sin girar, en píxeles del escenario. */
  x: number;
  y: number;
  size: number;
  angle: number;
}

interface Pixel {
  /** Trozo de la funda: revolotea junto al disco en vez de llegar con la corriente. */
  flake: boolean;
  lift: number;
  spin: number;
  line: number;
  enter: number;
  glide: number;
  restX: number;
  drift: number;
  phase: number;
  gather: number;
  swirl: number;
  weight: number;
  homeX: number;
  homeY: number;
}

const FALL = 0.62;
const GOLD = ["#ffd9a0", "#ffb066", "#ff8f6b", "#ffe9c9", "#e3a6ff"];

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const easeOut = (p: number) => 1 - (1 - p) ** 2.4;
const css = (r: number, g: number, b: number) => `rgb(${r | 0} ${g | 0} ${b | 0})`;

/** El mismo tono, llevado a luz: sobre negro, los píxeles oscuros no se verían volar. */
function glow(r: number, g: number, b: number) {
  const max = Math.max(r, g, b, 1);
  const min = Math.min(r, g, b);
  const boost = (value: number) => {
    const vivid = max - (max - value) * (max - min < 24 ? 1 : 1.5);
    return Math.min(255, 38 + (Math.max(0, vivid) / max) * 217);
  };
  return css(boost(r), boost(g), boost(b));
}

function randomizer(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Colores de la portada, reducida a side × side. Sin ella (o sin permiso para leerla), dorados. */
export function readCover(image: CanvasImageSource | null, side: number) {
  const solid: string[] = [];
  const light: string[] = [];
  let data: Uint8ClampedArray | null = null;
  if (image) {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = side;
      canvas.height = side;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context) {
        context.imageSmoothingQuality = "high";
        const { naturalWidth: w = side, naturalHeight: h = side } = image as HTMLImageElement;
        const crop = Math.min(w, h);
        context.drawImage(image, (w - crop) / 2, (h - crop) / 2, crop, crop, 0, 0, side, side);
        data = context.getImageData(0, 0, side, side).data;
      }
    } catch { data = null; }
  }
  for (let i = 0; i < side * side; i += 1) {
    if (data) {
      const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
      solid.push(css(r, g, b));
      light.push(glow(r, g, b));
    } else {
      solid.push(i % 2 ? "#26262d" : "#1d1d23");
      light.push(GOLD[(i * 7) % GOLD.length]);
    }
  }
  return { solid, light };
}

export type RevealColors = ReturnType<typeof readCover>;

export function createRevealPainter(context: CanvasRenderingContext2D, width: number, height: number, target: RevealTarget, side: number) {
  const random = randomizer(20261223);
  const { x: cx, y: cy, size, angle } = target;
  const tile = size / side;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const gap = size * 0.15;
  const waves = 5.2 / Math.max(width, size * 2.4);

  const pixels: Pixel[] = Array.from({ length: side * side }, (_, index) => {
    const localX = ((index % side) + 0.5) * tile - size / 2;
    const localY = (Math.floor(index / side) + 0.5) * tile - size / 2;
    const weight = random();
    return {
      flake: random() < 0.64,
      // La ola entra por la derecha: los trozos se sueltan en ese orden.
      lift: 0.05 + (0.5 - localX / size) * 0.26 + random() * 0.1,
      spin: (4 + random() * 7) * (random() < 0.5 ? 1 : -1),
      line: Math.floor(random() * 5),
      enter: 0.05 + random() ** 0.8 * 0.9,
      glide: 0.6 + random() * 0.5,
      restX: width * (random() * 1.02 - 0.04),
      drift: (random() + random() - 1) * gap * 1.5,
      phase: random() * Math.PI * 2,
      // La portada se monta de abajo arriba, con algo de desorden.
      gather: REVEAL_GATHER + (1 - localY / size - 0.5) * 0.2 + random() * 0.16,
      swirl: (0.2 + random() * 0.45) * (random() < 0.82 ? 1 : -1),
      weight,
      homeX: cx + localX * cos - localY * sin,
      homeY: cy + localX * sin + localY * cos,
    };
  });
  const embers = Array.from({ length: 150 }, () => ({
    color: Math.floor(random() * side * side), turn: random() * Math.PI * 2, reach: 0.25 + random() * 0.95, life: 0.6 + random() * 1, line: Math.floor(random() * 5), weight: random(),
  }));

  const sway = (line: number, x: number, t: number) => cy
    + (line - 2) * gap * (0.72 + 0.34 * Math.sin(x * waves * 0.7 + t * 0.9))
    + Math.sin(x * waves + t * 2.1 + line * 0.22) * size * 0.12
    + Math.sin(x * waves * 2.7 + t * 3.1 + line * 0.5) * size * 0.03;
  const stringY = (line: number, x: number, t: number) => {
    let y = sway(line, x, t);
    const near = Math.exp(-(((x - cx) / (size * 0.95)) ** 2));
    for (const note of REVEAL_NOTES) {
      const since = t - note.at;
      if (note.line === line && since > 0 && since < 1) y += Math.sin(since * 62) * Math.exp(-since * 5) * size * 0.07 * near;
    }
    const since = t - REVEAL_HIT;
    if (since > 0) y += Math.sin(since * 46 + line - Math.abs(x - cx) * 0.012) * Math.exp(-since * 3.4) * size * 0.2;
    return y;
  };

  const kick = (t: number) => REVEAL_NOTES.reduce((sum, note) => (t > note.at ? sum + Math.exp(-(t - note.at) * 9) * Math.min(1, (t - note.at) * 30) : sum), 0) * 0.13;

  // Punto de un píxel en su viaje: planea hacia la izquierda, flota y cae en espiral a su casilla.
  const at = { x: 0, y: 0 };
  const locate = (pixel: Pixel, t: number) => {
    let x: number;
    let y: number;
    if (pixel.flake) {
      // Se despega de su casilla, gira en torno al disco y salta con cada nota.
      const since = Math.max(0, t - pixel.lift);
      const loose = easeOut(clamp(since / 0.55));
      const turn = since * (0.35 + pixel.weight * 0.9);
      const reach = 1 + loose * (0.14 + pixel.weight * 0.58 + kick(t) * (0.5 + pixel.weight));
      const [dx, dy] = [(pixel.homeX - cx) * reach, (pixel.homeY - cy) * reach];
      x = cx + dx * Math.cos(turn) - dy * Math.sin(turn) + loose * Math.sin(t * 5.2 + pixel.phase) * size * 0.05;
      y = cy + dx * Math.sin(turn) + dy * Math.cos(turn) + loose * Math.sin(t * 6.7 + pixel.phase * 2.3) * size * 0.06;
    } else {
      const p = clamp((t - pixel.enter) / pixel.glide);
      const edge = width + 30;
      x = edge - (edge - pixel.restX) * easeOut(p) - Math.max(0, t - pixel.enter) * 14;
      y = sway(pixel.line, x, t) + pixel.drift + Math.sin(t * 2.4 + pixel.phase) * size * 0.022;
    }
    const fall = clamp((t - pixel.gather) / FALL);
    if (fall === 0) { at.x = x; at.y = y; return; }
    const pull = fall ** 3;
    const curve = Math.sin(fall * Math.PI) * pixel.swirl * (1 - pull);
    const dx = pixel.homeX - x;
    const dy = pixel.homeY - y;
    at.x = x + dx * pull - dy * curve;
    at.y = y + dy * pull + dx * curve * 0.55;
  };

  const spots = new Map<string, HTMLCanvasElement>();
  const spot = (color: string) => {
    const known = spots.get(color);
    if (known) return known;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const c = canvas.getContext("2d")!;
    const light = c.createRadialGradient(32, 32, 0, 32, 32, 32);
    light.addColorStop(0, "#fff");
    light.addColorStop(0.18, color);
    light.addColorStop(1, "transparent");
    c.fillStyle = light;
    c.fillRect(0, 0, 64, 64);
    spots.set(color, canvas);
    return canvas;
  };
  const shine = (color: string, x: number, y: number, radius: number, alpha: number) => {
    context.globalAlpha = clamp(alpha);
    context.drawImage(spot(color), x - radius, y - radius, radius * 2, radius * 2);
  };

  /** `solid`: cuánto se ven aún las casillas; pasa a 0 cuando debajo ya está la portada de verdad. */
  return (t: number, colors: RevealColors, solid: number) => {
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = 1;
    context.clearRect(0, 0, width, height);
    if (t >= REVEAL_END) return;
    const after = t - REVEAL_HIT;
    const accents = [0.12, 0.31, 0.5, 0.69, 0.88].map((part) => colors.light[Math.floor(part * side) * side + Math.floor(((part * 3.7) % 1) * side)]);
    context.globalCompositeOperation = "lighter";
    context.lineCap = "round";
    context.lineJoin = "round";

    // Pentagrama: lo tiende la ola que entra por la derecha y lo suelta el golpe.
    const front = width * (1 - easeOut(clamp((t - 0.02) / 0.55)) * 1.02);
    const strength = after > 0 ? Math.exp(-after * 2.6) : 0.62 - 0.3 * clamp((t - REVEAL_GATHER) / 0.8);
    for (let line = 0; line < 5; line += 1) {
      context.beginPath();
      for (let x = width + 10; x > front - 12; x -= 12) {
        const y = stringY(line, x, t);
        if (x > width) context.moveTo(x, y); else context.lineTo(x, y);
      }
      context.strokeStyle = accents[line];
      context.globalAlpha = strength * 0.16;
      context.lineWidth = size * 0.03;
      context.stroke();
      context.globalAlpha = strength;
      context.lineWidth = 1.4;
      context.stroke();
      if (front > 0) shine(accents[line], front, stringY(line, front, t), size * 0.09, 0.9);
    }

    // Notas: cada una cruza el disco cuando suena, y su cuerda responde.
    const speed = width * 1.05;
    const noteFade = 1 - clamp((t - REVEAL_GATHER) / 0.4);
    for (const note of REVEAL_NOTES) {
      const since = t - note.at;
      const color = accents[note.line];
      const x = cx - speed * since;
      if (noteFade > 0 && x < width + size && x > -size) {
        const y = stringY(note.line, x, t);
        context.strokeStyle = color;
        for (let k = 0; k < 9; k += 1) {
          const [from, to] = [x + k * size * 0.085, x + (k + 1) * size * 0.085];
          context.globalAlpha = noteFade * 0.75 * (1 - k / 9) ** 2;
          context.lineWidth = size * 0.034 * (1 - k / 9) + 0.5;
          context.beginPath();
          context.moveTo(from, stringY(note.line, from, t));
          context.lineTo(to, stringY(note.line, to, t));
          context.stroke();
        }
        shine(color, x, y, size * 0.15, noteFade * 0.8);
        context.globalAlpha = noteFade;
        context.fillStyle = "#fff";
        context.beginPath();
        context.ellipse(x, y, size * 0.036, size * 0.026, -0.4, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "#fff";
        context.lineWidth = Math.max(1.4, size * 0.008);
        context.beginPath();
        context.moveTo(x + size * 0.032, y - size * 0.01);
        context.lineTo(x + size * 0.032, y - size * 0.15);
        context.stroke();
      }
      if (since > 0 && since < 0.7) {
        const p = since / 0.7;
        context.globalAlpha = (1 - p) ** 2 * 0.8;
        context.strokeStyle = color;
        context.lineWidth = 2.5 * (1 - p) + 0.4;
        context.beginPath();
        context.arc(cx, cy, size * (0.5 + easeOut(p) * 0.42), 0, Math.PI * 2);
        context.stroke();
      }
    }

    // Píxeles de la portada en vuelo, con su estela.
    if (after < 0) {
      pixels.forEach((pixel, index) => {
        if (t < (pixel.flake ? pixel.gather : pixel.enter)) return;
        const fall = clamp((t - pixel.gather) / FALL);
        if (fall >= 1) return;
        locate(pixel, t);
        const { x, y } = at;
        const step = (0.018 + pixel.weight * 0.018) * (1 - fall * 0.45);
        context.strokeStyle = colors.light[index];
        // Al juntarse se suman unas a otras: menos luz, para que no se queme a blanco.
        context.globalAlpha = (0.35 + pixel.weight * 0.6) * clamp((t - pixel.enter) * 6) * (1 - fall * 0.68) * (pixel.flake ? Math.min(0.7, fall * 3) : 1);
        context.lineWidth = 0.8 + pixel.weight * 1.9 + fall ** 4 * tile * 0.5;
        context.beginPath();
        context.moveTo(x, y);
        for (let k = 1; k < 6; k += 1) { locate(pixel, Math.max(pixel.enter, t - step * k)); context.lineTo(at.x, at.y); }
        context.stroke();
        if (index % 17 === 0) shine(colors.light[index], x, y, size * 0.035 * (1 + pixel.weight), 0.7);
      });
    }

    // Trozos de la funda: papelitos que giran, primero grises y luego del color de la canción.
    if (after < 0) {
      context.globalCompositeOperation = "source-over";
      pixels.forEach((pixel, index) => {
        if (!pixel.flake) return;
        const fall = clamp((t - pixel.gather) / FALL);
        if (fall >= 1) return;
        const since = Math.max(0, t - pixel.lift);
        const loose = clamp(since / 0.4) * (1 - fall ** 4);
        const flip = Math.cos(since * pixel.spin * loose);
        const tilt = angle + since * pixel.spin * 0.45 * loose;
        const half = (tile / 2 + 0.3) * (1 - loose * (0.1 + pixel.weight * 0.35));
        locate(pixel, t);
        const [ux, uy] = [Math.cos(tilt) * half * Math.max(0.12, Math.abs(flip)), Math.sin(tilt) * half * Math.max(0.12, Math.abs(flip))];
        const [vx, vy] = [-Math.sin(tilt) * half, Math.cos(tilt) * half];
        context.beginPath();
        context.moveTo(at.x - ux - vx, at.y - uy - vy);
        context.lineTo(at.x + ux - vx, at.y + uy - vy);
        context.lineTo(at.x + ux + vx, at.y + uy + vy);
        context.lineTo(at.x - ux + vx, at.y - uy + vy);
        const tint = clamp((since - 0.1 - pixel.weight * 0.35) / 0.4);
        context.globalAlpha = clamp(since * 14);
        context.fillStyle = "#43434d";
        if (tint < 1) context.fill();
        context.globalAlpha = tint;
        context.fillStyle = flip > 0 ? colors.light[index] : colors.solid[index];
        if (tint > 0) context.fill();
        // Destello cuando el papel queda de cara.
        const glint = loose * Math.max(0, flip) ** 14 * 0.75;
        if (glint > 0.05) { context.globalAlpha = glint; context.fillStyle = "#fff"; context.fill(); }
      });
      context.globalCompositeOperation = "lighter";
    }

    // Casillas ya colocadas: la portada, a medio enfocar.
    if (solid > 0) {
      context.globalCompositeOperation = "source-over";
      context.save();
      context.translate(cx, cy);
      context.rotate(angle);
      pixels.forEach((pixel, index) => {
        const landed = t - pixel.gather - FALL;
        if (landed < 0) return;
        const left = (index % side) * tile - size / 2;
        const top = Math.floor(index / side) * tile - size / 2;
        context.globalAlpha = solid;
        context.fillStyle = colors.solid[index];
        context.fillRect(left, top, tile + 0.6, tile + 0.6);
        if (landed < 0.22) {
          context.globalAlpha = solid * (1 - landed / 0.22);
          context.fillStyle = colors.light[index];
          context.fillRect(left, top, tile + 0.6, tile + 0.6);
        }
      });
      context.restore();
      context.globalCompositeOperation = "lighter";
    }

    // La energía que se junta en el disco antes del golpe.
    const charge = clamp((t - REVEAL_GATHER) / (REVEAL_HIT - REVEAL_GATHER));
    if (charge > 0 && after < 0) shine(accents[2], cx, cy, size * (0.5 + charge * 0.7), charge ** 2 * 0.5);

    if (after >= 0) {
      shine("#fff", cx, cy, size * (1.3 + after * 2), Math.exp(-after * 7));
      shine(accents[1], cx, cy, size * (1.5 + after * 1.6), Math.exp(-after * 3) * 0.7);
      [0, 0.09, 0.2].forEach((delay, index) => {
        const p = clamp((after - delay) / 1.15);
        if (p <= 0 || p >= 1) return;
        context.globalAlpha = (1 - p) ** 2 * 0.85;
        context.strokeStyle = index ? accents[index + 1] : "#fff";
        context.lineWidth = size * 0.035 * (1 - p) + 0.5;
        context.beginPath();
        context.arc(cx, cy, size * 0.55 + easeOut(p) * Math.max(width * 0.7, size * 1.6), 0, Math.PI * 2);
        context.stroke();
      });
      // Chispas: salen en todas direcciones y la corriente se las lleva a la izquierda.
      embers.forEach((ember) => {
        const p = after / ember.life;
        if (p >= 1) return;
        const spread = size * 0.5 + easeOut(p) * size * ember.reach;
        const place = (back: number) => {
          const q = Math.max(0, after - back);
          return [cx + Math.cos(ember.turn) * spread - q * q * width * 0.42, cy + Math.sin(ember.turn) * spread + Math.sin(q * 5 + ember.turn) * size * 0.05];
        };
        const [x, y] = place(0);
        const [tx, ty] = place(0.07);
        context.globalAlpha = (1 - p) * 0.95;
        context.strokeStyle = colors.light[ember.color];
        context.lineWidth = 1 + ember.weight * 2.4;
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(tx, ty);
        context.stroke();
      });
    }
    context.globalAlpha = 1;
  };
}

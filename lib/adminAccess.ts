// Quién es administrador, sin publicar sus correos: la web solo lleva la huella
// SHA-256 de cada correo (la calcula next.config.js al compilar). Esto solo decide
// qué se enseña; los permisos de verdad los comprueba el servidor.
const ADMIN_HASHES = new Set(
  (process.env.NEXT_PUBLIC_ADMIN_HASHES || "").split(",").filter(Boolean),
);

const K = new Uint32Array(64);
const H0 = new Uint32Array(8);
(() => {
  const frac = (value: number) => ((value - Math.floor(value)) * 0x100000000) >>> 0;
  let count = 0;
  for (let n = 2; count < 64; n += 1) {
    let prime = true;
    for (let d = 2; d * d <= n; d += 1) if (n % d === 0) { prime = false; break; }
    if (!prime) continue;
    if (count < 8) H0[count] = frac(Math.sqrt(n));
    K[count] = frac(Math.cbrt(n));
    count += 1;
  }
})();

function sha256(text: string): string {
  const input = new TextEncoder().encode(text);
  const data = new Uint8Array((((input.length + 8) >> 6) + 1) << 6);
  data.set(input);
  data[input.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(data.length - 4, input.length * 8);

  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const h = Uint32Array.from(H0);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < data.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((value, i) => { h[i] += value; });
  }
  return Array.from(h, (value) => value.toString(16).padStart(8, "0")).join("");
}

const known = new Map<string, boolean>();

export function isAdminEmail(email?: string | null): boolean {
  const value = email?.trim().toLowerCase();
  if (!value || ADMIN_HASHES.size === 0) return false;
  let result = known.get(value);
  if (result === undefined) {
    result = ADMIN_HASHES.has(sha256(value));
    known.set(value, result);
  }
  return result;
}

'use strict';

/**
 * Farreo backend safety/Firestore-cost layer.
 *
 * Loaded before server.js (see iniciar.sh/package.json) so it can:
 *  - attach Firebase identity to the legacy API without rewriting server.js;
 *  - block unauthenticated admin mutations;
 *  - enforce hard multipart upload limits;
 *  - move private-playlist artwork out of Firestore;
 *  - rate-limit/cache Firestore-heavy public endpoints;
 *  - replace the N+1 song->albums lookup with a persistent in-memory index.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

const PATCH_FLAG = Symbol.for('farreo.safety-preload.installed');
if (globalThis[PATCH_FLAG]) {
  module.exports = globalThis[PATCH_FLAG];
  return;
}

const originalExpress = require('express');
const originalMulter = require('multer');

const stats = {
  startedAt: new Date().toISOString(),
  blockedAdminRequests: 0,
  rateLimitedRequests: 0,
  albumDocsCacheHits: 0,
  albumDocsCacheMisses: 0,
  albumIndexCacheHits: 0,
  albumIndexCacheMisses: 0,
  hiddenSongsCacheHits: 0,
  hiddenSongsCacheMisses: 0,
  responseCacheHits: 0,
  responseCacheMisses: 0,
  migratedPrivateIcons: 0,
  rejectedUploads: 0,
};

const state = {
  albumDocs: { expiresAt: 0, pending: null, items: null },
  albumIndex: { expiresAt: 0, pending: null, bySongId: null },
  hiddenSongs: { expiresAt: 0, pending: null, ids: null },
  userFollows: new Map(),
  userFollowsPending: new Map(),
  progress: new Map(),
  responseCache: new Map(),
  tokenCache: new Map(),
  rateBuckets: new Map(),
  visitorSecret: null,
  adminEmails: { expiresAt: 0, values: null },
  localSongs: { expiresAt: 0, items: null },
  themeDiscovery: {
    public: { expiresAt: 0, body: null, pending: null },
    admin: { expiresAt: 0, body: null, pending: null },
  },
};

const youtubeResolveCache = new Map();

const YOUTUBE_BACKGROUNDS_PATH = path.join(
  __dirname,
  'almacenamiento_compartido',
  'youtube-backgrounds.json',
);

function readYouTubeBackgrounds() {
  try {
    const parsed = JSON.parse(fs.readFileSync(YOUTUBE_BACKGROUNDS_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn('No se pudieron leer youtube-backgrounds.json:', error.message);
    }
    return {};
  }
}

function writeYouTubeBackgrounds(values) {
  fs.mkdirSync(path.dirname(YOUTUBE_BACKGROUNDS_PATH), { recursive: true });
  const temp = `${YOUTUBE_BACKGROUNDS_PATH}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(values, null, 2), 'utf8');
  fs.renameSync(temp, YOUTUBE_BACKGROUNDS_PATH);
}

function songBackgroundEntry(songId) {
  const id = String(songId || '').trim();
  if (!id || id.length > 512) return null;
  const values = readYouTubeBackgrounds();
  const item = values[id];
  if (!item || typeof item.youtubeUrl !== 'string') return null;
  return {
    songId: id,
    youtubeUrl: item.youtubeUrl,
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : null,
  };
}

function normalizeYouTubeVideoUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length > 2048) return null;

  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const allowed = (
      host === 'youtube.com'
      || host.endsWith('.youtube.com')
      || host === 'youtu.be'
      || host === 'youtube-nocookie.com'
      || host.endsWith('.youtube-nocookie.com')
    );
    if (!allowed) return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

async function resolveYouTubeVideoStream(videoUrl, force = false) {
  const normalized = normalizeYouTubeVideoUrl(videoUrl);
  if (!normalized) {
    throw Object.assign(new Error('URL de YouTube no valida.'), { statusCode: 400 });
  }

  const cached = youtubeResolveCache.get(normalized);
  if (!force && cached && cached.expiresAt > Date.now()) return cached.value;

  const ytDlpBinary = String(process.env.YT_DLP_BIN || 'yt-dlp').trim() || 'yt-dlp';
  const format = [
    'bestvideo[protocol^=http][ext=mp4][vcodec^=avc1]',
    'bestvideo[protocol^=http][ext=mp4]',
    'bestvideo[protocol^=http]',
    'bestvideo',
  ].join('/');

  let stdout;
  try {
    ({ stdout } = await execFileAsync(
      ytDlpBinary,
      [
        '--no-playlist',
        '--no-warnings',
        '--no-progress',
        '--dump-single-json',
        '--format', format,
        normalized,
      ],
      {
        timeout: 30_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
    ));
  } catch (error) {
    const notFound = error && (error.code === 'ENOENT' || error.errno === -2);
    const message = notFound
      ? `yt-dlp no esta instalado o no esta en PATH (${ytDlpBinary}).`
      : `yt-dlp no pudo resolver el video: ${String(error?.stderr || error?.message || 'error desconocido').slice(0, 800)}`;
    throw Object.assign(new Error(message), { statusCode: notFound ? 503 : 502 });
  }

  let info;
  try {
    info = JSON.parse(String(stdout || '').trim());
  } catch {
    throw Object.assign(new Error('yt-dlp devolvio una respuesta no valida.'), { statusCode: 502 });
  }

  const directUrl = typeof info?.url === 'string' ? info.url : '';
  if (!/^https?:\/\//i.test(directUrl)) {
    throw Object.assign(new Error('YouTube no devolvio un stream HTTP directo reproducible.'), { statusCode: 502 });
  }

  const value = {
    directUrl,
    videoId: typeof info.id === 'string' ? info.id : null,
    title: typeof info.title === 'string' ? info.title : null,
    formatId: typeof info.format_id === 'string' ? info.format_id : null,
    ext: typeof info.ext === 'string' ? info.ext : null,
    protocol: typeof info.protocol === 'string' ? info.protocol : null,
    width: Number.isFinite(Number(info.width)) ? Number(info.width) : null,
    height: Number.isFinite(Number(info.height)) ? Number(info.height) : null,
    fps: Number.isFinite(Number(info.fps)) ? Number(info.fps) : null,
    vcodec: typeof info.vcodec === 'string' ? info.vcodec : null,
    filesize: Number.isFinite(Number(info.filesize || info.filesize_approx))
      ? Number(info.filesize || info.filesize_approx)
      : null,
    resolvedAt: new Date().toISOString(),
  };

  // Direct YouTube media URLs are temporary. Cache only briefly to avoid
  // repeated yt-dlp work during a test without treating the URL as persistent.
  youtubeResolveCache.set(normalized, {
    value,
    expiresAt: Date.now() + 5 * 60_000,
  });
  if (youtubeResolveCache.size > 50) {
    const first = youtubeResolveCache.keys().next().value;
    if (first) youtubeResolveCache.delete(first);
  }

  return value;
}

function numberFromEnv(name, fallback, min = 1, max = 4096) {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function mb(value) {
  return Math.floor(value * 1024 * 1024);
}

function fileLimitFor(fieldName) {
  if (fieldName === 'lyrics') return mb(numberFromEnv('LYRICS_MAX_MB', 2));
  if (fieldName === 'icon') return mb(numberFromEnv('SONG_ICON_MAX_MB', 8));
  if (fieldName === 'advancedCover') return mb(numberFromEnv('ADVANCED_COVER_MAX_MB', 64));
  if (fieldName === 'file') return mb(numberFromEnv('AUDIO_MAX_MB', 160));
  return mb(numberFromEnv('UPLOAD_MAX_FILE_MB', 160));
}

function cleanupUploadedFiles(files) {
  const all = [];
  if (Array.isArray(files)) all.push(...files);
  else if (files && typeof files === 'object') {
    Object.values(files).forEach((value) => {
      if (Array.isArray(value)) all.push(...value);
    });
  }
  all.forEach((file) => {
    try {
      if (file && file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    } catch {
      // Best effort only; the request is rejected regardless.
    }
  });
}

function validateUploadedFiles(req) {
  const all = [];
  if (req.file) all.push(req.file);
  if (Array.isArray(req.files)) all.push(...req.files);
  else if (req.files && typeof req.files === 'object') {
    Object.values(req.files).forEach((value) => {
      if (Array.isArray(value)) all.push(...value);
    });
  }

  for (const file of all) {
    const limit = fileLimitFor(file.fieldname);
    if (Number(file.size) > limit) {
      const error = new Error(`El archivo ${file.originalname || file.fieldname} supera el limite permitido (${Math.round(limit / 1024 / 1024)} MB).`);
      error.statusCode = 413;
      error.code = 'FARREO_FILE_TOO_LARGE';
      return error;
    }
  }
  return null;
}

function decorateUploadMiddleware(middleware) {
  return (req, res, next) => middleware(req, res, (error) => {
    if (error) {
      if (error.code === 'LIMIT_FILE_SIZE' || error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_PART_COUNT') {
        error.statusCode = 413;
      }
      if (error.statusCode === 413) stats.rejectedUploads += 1;
      cleanupUploadedFiles(req.files || req.file);
      return next(error);
    }

    const validationError = validateUploadedFiles(req);
    if (validationError) {
      stats.rejectedUploads += 1;
      cleanupUploadedFiles(req.files || req.file);
      return next(validationError);
    }
    return next();
  });
}

function copyFunctionProperties(target, source) {
  for (const key of Reflect.ownKeys(source)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue;
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if (!descriptor) continue;
    try { Object.defineProperty(target, key, descriptor); } catch { /* ignore */ }
  }
  return target;
}

// Multer has one fileSize limit for every field. We add a safe global stream
// ceiling and then validate the actual field-specific size after Multer has
// produced the file object. Existing stricter limits (playlist/album icons)
// remain untouched.
function patchedMulter(options = {}) {
  const hardCeiling = mb(numberFromEnv('UPLOAD_MAX_FILE_MB', 160));
  const nextOptions = {
    ...options,
    limits: {
      ...(options.limits || {}),
      fileSize: options.limits?.fileSize || hardCeiling,
      files: options.limits?.files || 8,
    },
  };
  const instance = originalMulter(nextOptions);

  for (const method of ['single', 'array', 'fields', 'any']) {
    if (typeof instance[method] !== 'function') continue;
    const original = instance[method].bind(instance);
    instance[method] = (...args) => decorateUploadMiddleware(original(...args));
  }
  return instance;
}
copyFunctionProperties(patchedMulter, originalMulter);
require.cache[require.resolve('multer')].exports = patchedMulter;

async function getFirebaseAdmin() {
  const admin = require('firebase-admin');
  if (admin.apps.length) return admin;

  let credential = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    credential = admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON));
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
    const serviceAccountPath = path.resolve(process.env.FIREBASE_SERVICE_ACCOUNT_PATH);
    credential = admin.credential.cert(JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8')));
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    credential = admin.credential.applicationDefault();
  }

  if (!credential) {
    throw Object.assign(new Error('Firebase Admin no configurado para la capa de seguridad de Farreo.'), { statusCode: 503 });
  }
  admin.initializeApp({
    credential,
    projectId: process.env.FIREBASE_PROJECT_ID || undefined,
  });
  return admin;
}

async function getDb() {
  return (await getFirebaseAdmin()).firestore();
}

function bearer(req) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : null;
}

async function optionalUser(req) {
  const token = bearer(req);
  if (!token) return null;
  const cached = state.tokenCache.get(token);
  if (cached && cached.expiresAt > Date.now()) return cached.user;

  try {
    const admin = await getFirebaseAdmin();
    const user = await admin.auth().verifyIdToken(token);
    const expMs = Number(user.exp) > 0 ? Number(user.exp) * 1000 : Date.now() + 5 * 60 * 1000;
    state.tokenCache.set(token, {
      user,
      expiresAt: Math.min(expMs, Date.now() + 5 * 60 * 1000),
    });
    if (state.tokenCache.size > 100) {
      const first = state.tokenCache.keys().next().value;
      if (first) state.tokenCache.delete(first);
    }
    return user;
  } catch {
    return null;
  }
}

function loadOrCreateVisitorSecret() {
  if (state.visitorSecret) return state.visitorSecret;
  const secretDir = path.join(__dirname, 'almacenamiento_compartido', 'albums');
  const secretPath = path.join(secretDir, 'visitor-secret');
  fs.mkdirSync(secretDir, { recursive: true });

  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim();
    if (existing.length >= 64) {
      state.visitorSecret = existing;
      return existing;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretPath, generated, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    state.visitorSecret = generated;
    return generated;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    state.visitorSecret = fs.readFileSync(secretPath, 'utf8').trim();
    return state.visitorSecret;
  }
}

function verifyVisitor(token) {
  if (!token || !String(token).includes('.')) return null;
  const secret = loadOrCreateVisitorSecret();
  const [encoded, signature] = String(token).split('.', 2);
  const expected = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const left = Buffer.from(signature || '');
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return typeof payload.id === 'string' && payload.id ? payload : null;
  } catch {
    return null;
  }
}

async function actor(req) {
  const user = await optionalUser(req);
  if (user) return { key: `user:${user.uid}`, user };
  const visitor = verifyVisitor(req.headers['x-farreo-visitor-token']);
  if (visitor) return { key: `visitor:${visitor.id}`, visitor };
  return null;
}

async function getAdminEmails() {
  if (state.adminEmails.values && state.adminEmails.expiresAt > Date.now()) {
    return state.adminEmails.values;
  }

  const local = new Set(
    `${process.env.FARREO_ADMIN_EMAILS || ''},${process.env.NEXT_PUBLIC_ADMIN_EMAILS || ''}`
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );

  const webUrl = String(process.env.FARREO_WEB_URL || 'https://farreo.vercel.app').replace(/\/+$/, '');
  try {
    const response = await fetch(`${webUrl}/api/admins`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
    });
    if (response.ok) {
      const data = await response.json();
      (Array.isArray(data.emails) ? data.emails : []).forEach((value) => {
        const email = String(value).trim().toLowerCase();
        if (email) local.add(email);
      });
    }
  } catch {
    // Local configuration remains a valid fallback.
  }

  state.adminEmails = { values: local, expiresAt: Date.now() + 5 * 60 * 1000 };
  return local;
}

async function adminUser(req) {
  const user = await optionalUser(req);
  if (!user?.email) return null;
  const emails = await getAdminEmails();
  return emails.has(String(user.email).toLowerCase()) ? user : null;
}

function adminMutation(req) {
  if (req.method === 'OPTIONS' || req.method === 'GET' || req.method === 'HEAD') return false;
  const value = req.path || req.url.split('?')[0];
  if (value === '/upload') return true;
  if (value === '/playlist') return true;
  if (value.startsWith('/cancion/')) return true;
  if (value.startsWith('/playlist/')) return true;
  if (value.startsWith('/admin/')) return true;
  return false;
}

function remoteKey(req) {
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function allowRate(req, bucket, max, windowMs) {
  const now = Date.now();
  const key = `${bucket}:${remoteKey(req)}`;
  let entry = state.rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowMs };
    state.rateBuckets.set(key, entry);
  }
  entry.count += 1;
  if (entry.count <= max) return { ok: true, retryAfter: 0 };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

function ratePolicy(req) {
  const value = req.path || req.url.split('?')[0];
  if (value === '/album-session') return { bucket: 'session', max: 30, windowMs: 60_000 };
  if (req.method === 'POST' && value === '/recommendations') return { bucket: 'recommendations', max: 20, windowMs: 5 * 60_000 };
  if (value.startsWith('/recommendations/shared/')) return { bucket: 'shared-rec', max: 30, windowMs: 60_000 };
  if (/^\/songs\/[^/]+\/(albums|similar)$/.test(value)) return { bucket: 'song-discovery', max: 60, windowMs: 5 * 60_000 };
  // Navegar mucho pide la lista y los detalles una y otra vez (barra lateral,
  // biblioteca, cada album): 30 cada 5 min se quedaba corto y los albumes
  // desaparecian. La lista sale de cache (albumDocs y follows), es barata.
  if (req.method === 'GET' && value === '/albums') return { bucket: 'albums', max: 300, windowMs: 5 * 60_000 };
  if (req.method === 'GET' && /^\/albums\/[^/]+$/.test(value)) return { bucket: 'album-detail', max: 150, windowMs: 5 * 60_000 };
  if (req.method === 'POST' && /^\/albums\/[^/]+\/tracks\/[^/]+\/(reveal|first-play)$/.test(value)) return { bucket: 'album-progress', max: 30, windowMs: 5 * 60_000 };
  if (value.includes('user-playlist-url')) return { bucket: 'user-playlist-url', max: 30, windowMs: 60_000 };
  if (value === '/me/listening') return { bucket: 'listening', max: 60, windowMs: 60_000 };
  if (value.startsWith('/me/')) return { bucket: 'me', max: 60, windowMs: 60_000 };
  return null;
}

function iso(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value.toDate === 'function') return value.toDate().toISOString();
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000).toISOString();
  return null;
}

function albumCard(item) {
  const data = item.data || {};
  return {
    id: item.id,
    nombre: String(data.nombre || 'Album sin nombre'),
    iconUrl: typeof data.iconUrl === 'string' ? data.iconUrl : null,
    numCanciones: Number(data.trackCount) || 0,
    scheduledCount: Math.max(0, Number(data.scheduledCount) || 0),
    revelationEnabled: Boolean(data.revelationEnabled),
    revelationVersion: Math.max(1, Number(data.revelationVersion) || 1),
    followerCount: Math.max(0, Number(data.followerCount) || 0),
    createdAt: iso(data.createdAt),
    updatedAt: iso(data.updatedAt),
  };
}

function invalidateAlbumCaches() {
  state.albumDocs.expiresAt = 0;
  state.albumDocs.items = null;
  state.albumIndex.expiresAt = 0;
  state.albumIndex.bySongId = null;
}

function invalidateUserCaches() {
  state.userFollows.clear();
  state.userFollowsPending.clear();
  state.progress.clear();
}

async function loadAlbumDocs() {
  if (state.albumDocs.items && state.albumDocs.expiresAt > Date.now()) {
    stats.albumDocsCacheHits += 1;
    return state.albumDocs.items;
  }
  if (state.albumDocs.pending) {
    stats.albumDocsCacheHits += 1;
    return state.albumDocs.pending;
  }

  stats.albumDocsCacheMisses += 1;
  const request = (async () => {
    const db = await getDb();
    const snap = await db.collection('albums').get();
    const items = snap.docs.map((doc) => ({ id: doc.id, data: doc.data() || {} }));
    state.albumDocs.items = items;
    state.albumDocs.expiresAt = Date.now() + 60_000;
    return items;
  })().finally(() => { state.albumDocs.pending = null; });
  state.albumDocs.pending = request;
  return request;
}

async function loadAlbumSongIndex() {
  if (state.albumIndex.bySongId && state.albumIndex.expiresAt > Date.now()) {
    stats.albumIndexCacheHits += 1;
    return state.albumIndex.bySongId;
  }
  if (state.albumIndex.pending) {
    stats.albumIndexCacheHits += 1;
    return state.albumIndex.pending;
  }

  stats.albumIndexCacheMisses += 1;
  const request = (async () => {
    const db = await getDb();
    const albums = await loadAlbumDocs();
    const albumsById = new Map(albums.map((album) => [album.id, album]));
    const bySongId = new Map();

    // One collection-group scan replaces one tracks query per album. Firestore
    // still bills the track documents that actually exist, but we avoid the
    // extra query/minimum-read overhead of N separate album subcollections.
    const tracks = await db.collectionGroup('tracks').get();
    tracks.docs.forEach((doc) => {
      const albumId = doc.ref.parent.parent?.id;
      const album = albumId ? albumsById.get(albumId) : null;
      if (!album) return;
      const track = { id: doc.id, ...doc.data() };
      const songId = String(track.songId || '');
      if (!songId) return;
      const list = bySongId.get(songId) || [];
      list.push({ album, track });
      bySongId.set(songId, list);
    });
    state.albumIndex.bySongId = bySongId;
    // Album-track membership changes only through admin endpoints, which
    // invalidate this cache immediately. A long TTL avoids recurring N+1 reads.
    state.albumIndex.expiresAt = Date.now() + 30 * 60_000;
    return bySongId;
  })().finally(() => { state.albumIndex.pending = null; });
  state.albumIndex.pending = request;
  return request;
}

async function hiddenSongIds() {
  if (state.hiddenSongs.ids && state.hiddenSongs.expiresAt > Date.now()) {
    stats.hiddenSongsCacheHits += 1;
    return state.hiddenSongs.ids;
  }
  if (state.hiddenSongs.pending) {
    stats.hiddenSongsCacheHits += 1;
    return state.hiddenSongs.pending;
  }

  stats.hiddenSongsCacheMisses += 1;
  const request = (async () => {
    const db = await getDb();
    const snap = await db.collection('hiddenSongs').get();
    const ids = new Set();
    snap.docs.forEach((doc) => {
      ids.add(doc.id);
      const songId = doc.data()?.songId;
      if (songId) ids.add(String(songId));
    });
    state.hiddenSongs.ids = ids;
    state.hiddenSongs.expiresAt = Date.now() + 15_000;
    return ids;
  })().finally(() => { state.hiddenSongs.pending = null; });
  state.hiddenSongs.pending = request;
  return request;
}

async function userAlbumFollows(uid) {
  const cached = state.userFollows.get(uid);
  if (cached && cached.expiresAt > Date.now()) return cached.values;
  const pending = state.userFollowsPending.get(uid);
  if (pending) return pending;

  const request = (async () => {
    const db = await getDb();
    const snap = await db.collection('albumFollows').where('userId', '==', uid).get();
    const values = new Map(snap.docs.map((doc) => [String(doc.data().albumId), doc.data()]));
    state.userFollows.set(uid, { expiresAt: Date.now() + 60_000, values });
    return values;
  })().finally(() => state.userFollowsPending.delete(uid));
  state.userFollowsPending.set(uid, request);
  return request;
}

function progressId(actorKey, albumId, version) {
  return crypto.createHash('sha256').update(`${actorKey}\u0000${albumId}\u0000${version}`).digest('hex');
}

async function revealedEntries(actorKey, albumId, version) {
  if (!actorKey) return new Set();
  const key = `${actorKey}:${albumId}:${version}`;
  const cached = state.progress.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.revealed;
  const db = await getDb();
  const snap = await db.collection('albumRevealProgress').doc(progressId(actorKey, albumId, version)).get();
  const data = snap.exists ? snap.data() || {} : {};
  const revealed = new Set(Array.isArray(data.revealedEntryIds) ? data.revealedEntryIds.map(String) : []);
  state.progress.set(key, { expiresAt: Date.now() + 15_000, revealed });
  return revealed;
}

function responseCachePolicy(req) {
  if (req.method !== 'GET') return null;
  const value = req.path || req.url.split('?')[0];
  if (/^\/songs\/[^/]+\/similar$/.test(value)) return 30_000;
  return null;
}

function responseCacheKey(req) {
  return `${req.method}:${req.originalUrl || req.url}`;
}

function managedPrivateIconPath(iconUrl, directory) {
  if (typeof iconUrl !== 'string' || !iconUrl.startsWith('/private-playlist-icons/')) return null;
  try {
    const fileName = path.basename(new URL(iconUrl, 'https://farreo.invalid').pathname);
    const resolved = path.resolve(directory, fileName);
    return resolved.startsWith(path.resolve(directory) + path.sep) ? resolved : null;
  } catch {
    return null;
  }
}


function getBaseName(fileName) {
  return path.parse(fileName).name;
}

function readLocalLyrics(baseDir, metadata) {
  if (!metadata?.lyricsFile) return null;
  try {
    const filePath = path.resolve(path.join(baseDir, 'lyrics'), String(metadata.lyricsFile));
    const root = path.resolve(path.join(baseDir, 'lyrics'));
    if (!filePath.startsWith(root + path.sep) || !fs.existsSync(filePath)) return null;
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function readLocalSongMetadata(baseDir, audioFile) {
  const metadataPath = path.join(baseDir, 'canciones', `${getBaseName(audioFile)}.json`);
  const fallback = { nombre: audioFile.replace(/^\d+_/, ''), variantes: [], themeIds: [] };
  if (!fs.existsSync(metadataPath)) return fallback;
  try {
    const data = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    return {
      ...fallback,
      ...data,
      nombre: data.nombre || fallback.nombre,
      variantes: Array.isArray(data.variantes) ? data.variantes : [],
      themeIds: Array.isArray(data.themeIds) ? data.themeIds.map(String) : [],
    };
  } catch {
    return fallback;
  }
}

async function localSongEntries() {
  if (state.localSongs.items && state.localSongs.expiresAt > Date.now()) return state.localSongs.items;
  const baseDir = path.join(__dirname, 'almacenamiento_compartido');
  const audiosDir = path.join(baseDir, 'audios');
  if (!fs.existsSync(audiosDir)) return [];

  const validThemeIds = new Set(readThemeCatalog().map((theme) => theme.id));
  const entries = fs.readdirSync(audiosDir)
    .filter((file) => /\.(mp3|mpeg|wav)$/i.test(file))
    .map((file) => {
      const metadata = readLocalSongMetadata(baseDir, file);
      metadata.themeIds = (metadata.themeIds || []).filter((id) => validThemeIds.has(id));
      let statsValue = null;
      try { statsValue = fs.statSync(path.join(audiosDir, file)); } catch { /* ignore */ }
      const iconFile = metadata.manualIconFile || metadata.embeddedIconFile || null;
      return {
        song: {
          id: file,
          name: metadata.nombre,
          variantes: metadata.variantes || [],
          url: `/audio/${file}`,
          iconUrl: iconFile ? `/song-icons/${iconFile}` : null,
          advancedCoverUrl: metadata.advancedCoverFile ? `/song-advanced-covers/${metadata.advancedCoverFile}` : null,
          advancedCoverType: metadata.advancedCoverMime || null,
          lyricsUrl: metadata.lyricsFile ? `/lyrics/${metadata.lyricsFile}` : null,
          lyricsFileName: metadata.lyricsOriginalName || null,
          lyricsSrt: readLocalLyrics(baseDir, metadata),
          staticLyrics: metadata.staticLyrics || null,
          duration: typeof metadata.duration === 'number' && Number.isFinite(metadata.duration) ? metadata.duration : null,
          createdAt: {
            seconds: Math.floor((statsValue?.birthtimeMs || statsValue?.mtimeMs || Date.now()) / 1000),
            nanoseconds: 0,
          },
        },
        themeIds: metadata.themeIds || [],
      };
    })
    .sort((a, b) => (b.song.createdAt?.seconds || 0) - (a.song.createdAt?.seconds || 0));

  state.localSongs.items = entries;
  state.localSongs.expiresAt = Date.now() + 30_000;
  return entries;
}

async function localPublicSongEntries() {
  const [entries, hidden] = await Promise.all([localSongEntries(), hiddenSongIds()]);
  return entries.filter((entry) => !hidden.has(entry.song.id));
}

/**
 * Catalogo para recomendar: a los admins tambien se les recomiendan las
 * ocultas; a los demas nunca se les ensenan.
 */
function recommendableEntries(includeHidden) {
  return includeHidden ? localSongEntries() : localPublicSongEntries();
}

function discoverySongSummary(baseDir, audiosDir, file, validThemeIds, isHidden = false) {
  const metadata = readLocalSongMetadata(baseDir, file);
  const themeIds = (metadata.themeIds || []).filter((id) => validThemeIds.has(id));
  let statsValue = null;
  try { statsValue = fs.statSync(path.join(audiosDir, file)); } catch { /* ignore */ }
  const iconFile = metadata.manualIconFile || metadata.embeddedIconFile || null;
  return {
    id: file,
    name: metadata.nombre,
    variantes: metadata.variantes || [],
    themeIds,
    hidden: Boolean(isHidden),
    url: `/audio/${file}`,
    iconUrl: iconFile ? `/song-icons/${iconFile}` : null,
    duration: typeof metadata.duration === 'number' && Number.isFinite(metadata.duration) ? metadata.duration : null,
    createdAt: {
      seconds: Math.floor((statsValue?.birthtimeMs || statsValue?.mtimeMs || Date.now()) / 1000),
      nanoseconds: 0,
    },
  };
}

async function themeDiscoveryPayload(includeHidden = false) {
  // Never share this cache between roles. An admin payload may contain hidden
  // songs and therefore must not be reusable by a normal visitor.
  const cache = includeHidden ? state.themeDiscovery.admin : state.themeDiscovery.public;
  if (cache.body && cache.expiresAt > Date.now()) return cache.body;
  if (cache.pending) return cache.pending;

  cache.pending = (async () => {
    const baseDir = path.join(__dirname, 'almacenamiento_compartido');
    const audiosDir = path.join(baseDir, 'audios');
    const themes = readThemeCatalog();
    const validThemeIds = new Set(themes.map((theme) => theme.id));
    const hidden = await hiddenSongIds();

    const songs = fs.existsSync(audiosDir)
      ? fs.readdirSync(audiosDir)
        .filter((file) => /\.(mp3|mpeg|wav)$/i.test(file) && (includeHidden || !hidden.has(file)))
        .map((file) => discoverySongSummary(baseDir, audiosDir, file, validThemeIds, hidden.has(file)))
        .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))
      : [];

    const counts = new Map(themes.map((theme) => [theme.id, 0]));
    songs.forEach((song) => {
      song.themeIds.forEach((id) => counts.set(id, (counts.get(id) || 0) + 1));
    });

    const body = {
      generatedAt: new Date().toISOString(),
      isAdmin: includeHidden,
      themes: themes.map((theme) => ({ ...theme, count: counts.get(theme.id) || 0 })),
      songs,
    };

    cache.body = body;
    cache.expiresAt = Date.now() + 15_000;
    return body;
  })().finally(() => {
    cache.pending = null;
  });

  return cache.pending;
}

function invalidateThemeDiscovery() {
  for (const cache of Object.values(state.themeDiscovery)) {
    cache.expiresAt = 0;
    cache.body = null;
    cache.pending = null;
  }
}

function seededRandom(seed) {
  const digest = crypto.createHash('sha256').update(String(seed)).digest();
  let randomState = digest.readUInt32LE(0) || 1;
  return () => {
    randomState += 0x6D2B79F5;
    let value = randomState;
    value = Math.imul(value ^ value >>> 15, value | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function shuffled(values, random) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [copy[index], copy[target]] = [copy[target], copy[index]];
  }
  return copy;
}

function readThemeCatalog() {
  const filePath = path.join(__dirname, 'almacenamiento_compartido', 'song-themes.json');
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const themes = Array.isArray(parsed) ? parsed : parsed.themes;
    return Array.isArray(themes)
      ? themes.filter((theme) => theme && typeof theme.id === 'string' && typeof theme.name === 'string')
        .map((theme) => ({ id: theme.id, name: theme.name.trim(), kind: theme.kind === 'estilo' ? 'estilo' : 'tema' }))
        .filter((theme) => theme.name)
      : [];
  } catch {
    return [];
  }
}

function buildTastePlaylist(entries, seed, index) {
  const random = seededRandom(`${seed}:taste:${index}`);
  const themes = readThemeCatalog().filter((theme) => entries.some((entry) => entry.themeIds.includes(theme.id)));
  if (themes.length === 0) {
    return {
      id: `weekly-${crypto.createHash('sha1').update(`${seed}:${index}`).digest('hex').slice(0, 12)}`,
      name: 'Seleccion semanal',
      songs: shuffled(entries.map((entry) => entry.song), random).slice(0, 16),
      themeNames: [],
    };
  }

  const shuffledThemes = shuffled(themes, random);
  const chosenCount = Math.min(shuffledThemes.length, 1 + Math.floor(random() * 3));
  const chosen = shuffledThemes.slice(0, chosenCount);
  const candidateCount = () => {
    const ids = new Set(chosen.map((theme) => theme.id));
    return entries.filter((entry) => entry.themeIds.some((id) => ids.has(id))).length;
  };
  while (chosen.length < shuffledThemes.length && candidateCount() < 8) {
    chosen.push(shuffledThemes[chosen.length]);
  }

  const chosenIds = new Set(chosen.map((theme) => theme.id));
  const scoredCandidates = entries
    .map((entry) => ({
      ...entry,
      score: entry.themeIds.filter((id) => chosenIds.has(id)).length,
      random: random(),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.random - right.random);
  const selectedIds = new Set(scoredCandidates.map((entry) => entry.song.id));
  const filler = shuffled(entries.filter((entry) => !selectedIds.has(entry.song.id)), random)
    .map((entry) => ({ ...entry, score: 0, random: random() }));
  const candidates = [...scoredCandidates, ...filler]
    .slice(0, Math.min(16, entries.length))
    .map((entry) => entry.song);
  const names = chosen.map((theme) => theme.name);
  const name = names.length === 1
    ? `Sobre ${names[0]}`
    : names.length === 2
      ? `Sobre ${names[0]} y ${names[1]}`
      : `Sobre ${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
  return {
    id: `weekly-${crypto.createHash('sha1').update(`${seed}:${index}`).digest('hex').slice(0, 12)}`,
    name,
    songs: candidates,
    themeNames: names,
  };
}

function recommendationToken(clientSeed, weekKey, index) {
  return Buffer.from(JSON.stringify({ seed: clientSeed, week: weekKey, index }), 'utf8').toString('base64url');
}

function isoWeekKey(date = new Date()) {
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

// --- Gustos del usuario: perfil (lo usan /me/taste y las recomendaciones) ---

const ownPlaylistCache = new Map(); // uid -> { expiresAt, lists }

/** Canciones de cada playlist propia del usuario (Firestore, cacheado 5 min). */
async function ownPlaylistSongIds(uid) {
  const cached = ownPlaylistCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) return cached.lists;
  let lists = [];
  try {
    const db = await getDb();
    const snap = await db.collection('privatePlaylists').where('ownerId', '==', uid).get();
    lists = snap.docs.map((doc) => {
      const data = doc.data() || {};
      const ids = new Set(Array.isArray(data.songIds) ? data.songIds.map(String) : []);
      if (Array.isArray(data.songEntries)) {
        for (const entry of data.songEntries) if (entry && entry.songId) ids.add(String(entry.songId));
      }
      return [...ids];
    });
  } catch (error) {
    console.warn('[gustos] No se pudieron leer las playlists del usuario:', error.message);
    if (cached) return cached.lists;
  }
  ownPlaylistCache.set(uid, { expiresAt: Date.now() + 5 * 60_000, lists });
  if (ownPlaylistCache.size > 500) ownPlaylistCache.delete(ownPlaylistCache.keys().next().value);
  return lists;
}

const tasteProfileCache = new Map(); // uid -> { key, expiresAt, value }

async function tasteProfileFor(uid, includeHidden = false) {
  const taste = require('./tasteProfiles').getTasteProfiles();
  let analysis = null;
  try { analysis = require('./songAnalysis').getSongAnalysis(); } catch { /* opcional */ }
  const [entries, playlists] = await Promise.all([recommendableEntries(includeHidden), ownPlaylistSongIds(uid)]);
  const analyzed = analysis && analysis.hasEntries() ? analysis.status().analyzed : 0;
  const key = `${includeHidden ? 'all' : 'public'}|${taste.revisionOf(uid)}|${entries.length}|${analyzed}|${playlists.map((list) => list.length).join(',')}`;
  const cached = tasteProfileCache.get(uid);
  if (cached && cached.key === key && cached.expiresAt > Date.now()) return cached.value;

  const themes = readThemeCatalog();
  const songs = entries.map((entry) => ({ id: entry.song.id, themeIds: entry.themeIds }));
  let styleTags;
  let vectors;
  if (analyzed) {
    styleTags = analysis.styleTags(themes, new Map(songs.map((song) => [song.id, song.themeIds]))).tags;
    vectors = analysis.centeredVectors();
  }
  const value = taste.profile(uid, { songs, themes, playlistSongIds: playlists, styleTags, vectors });
  tasteProfileCache.set(uid, { key, expiresAt: Date.now() + 10 * 60_000, value });
  if (tasteProfileCache.size > 200) tasteProfileCache.delete(tasteProfileCache.keys().next().value);
  return value;
}

async function noRecommendResponse(uid) {
  const taste = require('./tasteProfiles').getTasteProfiles();
  const byId = new Map((await localSongEntries()).map((entry) => [entry.song.id, entry.song]));
  return taste.noRecommendList(uid).map(({ songId, at }) => {
    const song = byId.get(songId);
    return { songId, at, song: song ? { id: song.id, name: song.name, iconUrl: song.iconUrl } : null };
  });
}

// --- Recomendaciones personales (fase 3) -----------------------------------

function analysisVectors() {
  try {
    const analysis = require('./songAnalysis').getSongAnalysis();
    return analysis.hasEntries() ? analysis.centeredVectors() : null;
  } catch {
    return null;
  }
}

const tasteTagLabel = (tag) => (tag.kind === 'tema' ? tag.name : String(tag.name).split('---').pop());

function lyricsVectors() {
  try {
    const lyrics = require('./lyricsAnalysis').getLyricsAnalysis();
    return lyrics.hasEntries() ? lyrics.vectors() : null;
  } catch {
    return null;
  }
}

/** Recomendadas para una playlist propia (con ocultas si es admin). */
async function playlistSuggestions(uid, playlistId, songIds, limit, { includeHidden = false } = {}) {
  const taste = require('./tasteProfiles').getTasteProfiles();
  const engine = require('./recommendationEngine');
  const [profileValue, entries] = await Promise.all([tasteProfileFor(uid, includeHidden), recommendableEntries(includeHidden)]);
  const byId = new Map(entries.map((entry) => [entry.song.id, entry.song]));
  const exclude = new Set([...profileValue.excluded, ...taste.dismissedForPlaylist(uid, playlistId)]);
  // Cambia al dia y cuando cambia la playlist, no en cada recarga.
  const day = new Date().toISOString().slice(0, 10);
  const ids = engine.suggestForPlaylist({
    playlistSongIds: songIds,
    candidates: [...byId.keys()],
    tagsOf: profileValue.tagsOf,
    vectors: analysisVectors(),
    // Significado de las letras (lyricsAnalysis.js); sin el, temas y audio.
    lyrics: lyricsVectors(),
    profile: profileValue.stats.positiveSongs > 0 ? profileValue : null,
    exclude,
    limit,
    seed: `${uid}:${playlistId}:${day}`,
  });
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

// Enlaces de las semanales personales: token -> usuario.
const weeklySharesFile = path.join(__dirname, 'almacenamiento_compartido', 'taste-profiles', 'weekly-shares.json');
let weeklyShares = null;
function readWeeklyShares() {
  if (weeklyShares) return weeklyShares;
  try {
    weeklyShares = JSON.parse(fs.readFileSync(weeklySharesFile, 'utf8')) || {};
  } catch {
    weeklyShares = {};
  }
  return weeklyShares;
}
function registerWeeklyShare(token, uid) {
  const shares = readWeeklyShares();
  shares[token] = { uid, at: Date.now() };
  // Se guardan unas 8 semanas de enlaces.
  const cutoff = Date.now() - 8 * 7 * 24 * 3600 * 1000;
  for (const [key, value] of Object.entries(shares)) if (!value || value.at < cutoff) delete shares[key];
  fs.mkdirSync(path.dirname(weeklySharesFile), { recursive: true });
  const temporary = `${weeklySharesFile}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(shares));
  fs.renameSync(temporary, weeklySharesFile);
}

function weeklyResponse(list, byId) {
  return {
    id: `weekly-${list.token}`,
    name: `Sobre ${list.label}`,
    songs: list.songIds.map((id) => byId.get(id)).filter(Boolean),
    themeNames: [list.label],
    shareToken: list.token,
    personal: true,
  };
}

/**
 * Semanales personales: cada una sale de una etiqueta elegida al azar segun su
 * afinidad; se rellenan sobre todo por etiquetas y despues por audio, y las
 * canciones que ya ha escuchado (o saltado) se cambian por otras nuevas.
 * Devuelve null si aun no hay gusto suficiente (se usan las de siempre).
 */
async function personalWeekly(uid, weekKey, count, { includeHidden = false } = {}) {
  const taste = require('./tasteProfiles').getTasteProfiles();
  const engine = require('./recommendationEngine');
  // Sin recomendaciones personalizadas: se quedan las semanales de temas al azar.
  if (!taste.isPersonalized(uid)) return null;
  const profileValue = await tasteProfileFor(uid, includeHidden);
  if (profileValue.stats.positiveSongs < 5) return null;
  // Admin: tambien ocultas. Si deja de serlo, las ocultas que tuviera salen
  // de sus listas al renovarlas (byId no las tiene).
  const entries = await recommendableEntries(includeHidden);
  const byId = new Map(entries.map((entry) => [entry.song.id, entry.song]));
  const candidates = [...byId.keys()].filter((id) => !profileValue.excluded.has(id));
  const vectors = analysisVectors();
  const state = taste.getWeekly(uid) || {};
  let current = state.current;
  let changed = false;

  // Se generan una vez por semana (o si ahora se piden mas de las que se hicieron).
  if (!current || current.weekKey !== weekKey || (current.requested || current.lists.length) < count) {
    if (current) {
      // Los enlaces de las anteriores siguen funcionando.
      state.past = [{ weekKey: current.weekKey, lists: current.lists.map(({ token, tag, label, songIds }) => ({ token, tag, label, songIds })) }, ...(state.past || [])].slice(0, 4);
    }
    const random = engine.seededRandom(`${uid}:${weekKey}:weekly`);
    const tags = engine.drawTags(engine.weeklyTags(profileValue, entries.length), count, random);
    if (!tags.length) return null;
    const used = new Set();
    const lists = tags.map((tag) => {
      const songIds = engine.fillWeekly({ tag, profile: profileValue, candidates, tagsOf: profileValue.tagsOf, vectors, exclude: new Set(), avoid: used, count: engine.WEEKLY_SIZE, random });
      songIds.forEach((id) => used.add(id));
      const token = `p.${crypto.randomBytes(9).toString('base64url')}`;
      registerWeeklyShare(token, uid);
      return { token, tag: tag.tag, label: tasteTagLabel(tag), size: songIds.length, songIds, shown: [...songIds] };
    });
    current = { weekKey, createdAt: Date.now(), requested: count, lists };
    changed = true;
  } else {
    // Renovar: fuera lo escuchado o saltado desde que se crearon, dentro otras.
    const heard = taste.heardSince(uid, current.createdAt);
    const tagsById = new Map(profileValue.tags.map((tag) => [tag.tag, tag]));
    const inUse = new Set(current.lists.flatMap((list) => list.songIds));
    const random = engine.seededRandom(`${uid}:${weekKey}:${Date.now()}`);
    for (const list of current.lists) {
      const keep = list.songIds.filter((id) => !heard.has(id) && !profileValue.excluded.has(id) && byId.has(id));
      if (keep.length === list.songIds.length) continue;
      const tag = tagsById.get(list.tag) || { tag: list.tag, affinity: 0 };
      const exclude = new Set([...list.shown, ...inUse, ...heard]);
      const extra = engine.fillWeekly({ tag, profile: profileValue, candidates, tagsOf: profileValue.tagsOf, vectors, exclude, count: Math.max(0, (list.size || engine.WEEKLY_SIZE) - keep.length), random });
      list.songIds = [...keep, ...extra];
      list.shown = [...new Set([...list.shown, ...extra])].slice(-300);
      extra.forEach((id) => inUse.add(id));
      changed = true;
    }
  }
  if (changed) {
    state.current = current;
    taste.setWeekly(uid, state);
  }
  return current.lists.slice(0, count).map((list) => weeklyResponse(list, byId));
}

/**
 * Enlace compartido de una semanal personal (la ve cualquiera con el enlace).
 * viewer: { uid, isAdmin } de quien la abre. Las ocultas solo se ensenan a
 * admins: si un admin comparte una semanal con ocultas, los demas no las ven.
 */
async function sharedPersonalWeekly(token, viewer = null) {
  const viewerUid = viewer && typeof viewer === 'object' ? viewer.uid : viewer;
  const viewerIsAdmin = Boolean(viewer && typeof viewer === 'object' && viewer.isAdmin);
  const share = readWeeklyShares()[token];
  if (!share) return null;
  const state = require('./tasteProfiles').getTasteProfiles().getWeekly(share.uid);
  if (!state) return null;
  // Su dueño la abre: se renueva con lo que ha escuchado desde la ultima vez.
  const current = state.current;
  if (viewerUid && viewerUid === share.uid && current && current.lists.some((item) => item.token === token)) {
    const lists = await personalWeekly(share.uid, current.weekKey, current.requested || current.lists.length, { includeHidden: viewerIsAdmin });
    const renewed = lists && lists.find((item) => item.shareToken === token);
    if (renewed) return renewed;
  }
  const lists = [...(state.current ? state.current.lists : []), ...(state.past || []).flatMap((week) => week.lists)];
  const list = lists.find((item) => item.token === token);
  if (!list) return null;
  const byId = new Map((await recommendableEntries(viewerIsAdmin)).map((entry) => [entry.song.id, entry.song]));
  return weeklyResponse(list, byId);
}

// Las usa recommendationSnapshotsPreload (se carga antes que este archivo).
globalThis.__farreoPersonalWeekly = personalWeekly;
globalThis.__farreoSharedPersonalWeekly = sharedPersonalWeekly;

function installSafety(app) {
  if (app.__farreoSafetyInstalled) return;
  app.__farreoSafetyInstalled = true;

  const privateIconDir = path.join(__dirname, 'almacenamiento_compartido', 'private-playlist-icons');
  fs.mkdirSync(privateIconDir, { recursive: true });
  const profilePhotoDir = path.join(__dirname, 'almacenamiento_compartido', 'profile-photos');
  fs.mkdirSync(profilePhotoDir, { recursive: true });

  // CORS headers are emitted here because several safety routes run before the
  // cors() middleware declared later in server.js.
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Farreo-Visitor-Token,X-Ritmo-Player,Range');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  // Very small response cache for routes that otherwise repeat the same
  // Firestore-backed computation. User-specific album routes are optimized
  // separately below and are not cached here.
  app.use((req, res, next) => {
    const ttl = responseCachePolicy(req);
    if (!ttl) return next();
    const key = responseCacheKey(req);
    const cached = state.responseCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      stats.responseCacheHits += 1;
      return res.status(cached.status).json(cached.body);
    }
    stats.responseCacheMisses += 1;
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        state.responseCache.set(key, { expiresAt: Date.now() + ttl, status: res.statusCode, body });
        if (state.responseCache.size > 500) {
          const first = state.responseCache.keys().next().value;
          if (first) state.responseCache.delete(first);
        }
      }
      return originalJson(body);
    };
    return next();
  });

  app.use(async (req, res, next) => {
    const policy = ratePolicy(req);
    if (policy) {
      const rate = allowRate(req, policy.bucket, policy.max, policy.windowMs);
      if (!rate.ok) {
        stats.rateLimitedRequests += 1;
        res.setHeader('Retry-After', String(rate.retryAfter));
        return res.status(429).json({ error: 'Demasiadas peticiones. Reintenta en unos segundos.' });
      }
    }

    if (!adminMutation(req) || process.env.FARREO_DISABLE_ADMIN_GUARD === 'true') return next();
    try {
      const user = await adminUser(req);
      if (!user) {
        stats.blockedAdminRequests += 1;
        return res.status(bearer(req) ? 403 : 401).json({ error: bearer(req) ? 'Permisos de administrador requeridos.' : 'Autenticacion requerida.' });
      }
      req.farreoAdmin = user;
      return next();
    } catch (error) {
      return next(error);
    }
  });

  // Invalidate persistent caches immediately after successful mutations.
  // Reads stay cached; writes never do. Song metadata/themes are local files,
  // while album/follow state is Firestore-backed.
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();

    res.on('finish', () => {
      if (res.statusCode < 200 || res.statusCode >= 400) return;
      const routePath = req.path || req.url.split('?')[0];

      if (routePath === '/upload' || routePath.startsWith('/cancion/')) {
        // Canciones nuevas o cambiadas: el analisis de audio las recoge ya.
        try { require('./songAnalysis').getSongAnalysis().scan(); } catch { /* opcional */ }
        state.localSongs.expiresAt = 0;
        state.localSongs.items = null;
        invalidateThemeDiscovery();
        state.responseCache.clear();
      }

      if (routePath.startsWith('/admin/song-themes')) {
        state.localSongs.expiresAt = 0;
        state.localSongs.items = null;
        invalidateThemeDiscovery();
        state.responseCache.clear();
      }

      if (routePath.startsWith('/albums/')) {
        invalidateUserCaches();
        if (routePath.includes('/follow')) invalidateAlbumCaches();
      }

      if (routePath.startsWith('/admin/albums')) {
        invalidateAlbumCaches();
        invalidateUserCaches();
        state.responseCache.clear();
      }
    });
    next();
  });

  // Song-bound YouTube video backgrounds.
  //
  // Only administrators can create/change associations. Playback resolution is
  // public, but callers can only resolve a URL already assigned to a Farreo
  // song; this deliberately avoids exposing a public arbitrary yt-dlp service.
  app.get('/youtube-backgrounds/:songId', (req, res) => {
    const entry = songBackgroundEntry(req.params.songId);
    res.setHeader('Cache-Control', 'no-store');
    return res.json(entry || {
      songId: String(req.params.songId || ''),
      youtubeUrl: null,
      updatedAt: null,
    });
  });

  app.get('/youtube-backgrounds/:songId/stream', async (req, res, next) => {
    try {
      const rate = allowRate(req, 'youtube-video-playback', 30, 60_000);
      if (!rate.ok) {
        res.setHeader('Retry-After', String(rate.retryAfter));
        return res.status(429).json({ error: 'Demasiadas resoluciones de videoclip.' });
      }

      const entry = songBackgroundEntry(req.params.songId);
      if (!entry) {
        return res.status(404).json({ error: 'Esta cancion no tiene videoclip de fondo.' });
      }

      const force = String(req.query?.fresh || '') === '1';
      const stream = await resolveYouTubeVideoStream(entry.youtubeUrl, force);
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        ...stream,
        youtubeUrl: entry.youtubeUrl,
        songId: entry.songId,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/admin/youtube-backgrounds', async (req, res, next) => {
    try {
      const user = req.farreoAdmin || await adminUser(req);
      if (!user) {
        return res.status(403).json({ error: 'Permisos de administrador requeridos.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json(readYouTubeBackgrounds());
    } catch (error) {
      return next(error);
    }
  });

  app.put(
    '/admin/youtube-backgrounds/:songId',
    originalExpress.json({ limit: '32kb' }),
    async (req, res, next) => {
      try {
        const user = req.farreoAdmin || await adminUser(req);
        if (!user) {
          return res.status(403).json({ error: 'Permisos de administrador requeridos.' });
        }

        const songId = String(req.params.songId || '').trim();
        if (!songId || songId.length > 512) {
          return res.status(400).json({ error: 'Cancion no valida.' });
        }

        const rawUrl = String(req.body?.youtubeUrl || '').trim();
        const values = readYouTubeBackgrounds();

        if (!rawUrl) {
          delete values[songId];
          writeYouTubeBackgrounds(values);
          return res.json({ songId, youtubeUrl: null, updatedAt: null });
        }

        const youtubeUrl = normalizeYouTubeVideoUrl(rawUrl);
        if (!youtubeUrl) {
          return res.status(400).json({ error: 'Introduce una URL valida de YouTube.' });
        }

        const updatedAt = new Date().toISOString();
        values[songId] = { youtubeUrl, updatedAt };
        writeYouTubeBackgrounds(values);

        // Do not let an older yt-dlp URL survive an admin reassignment.
        youtubeResolveCache.delete(youtubeUrl);

        return res.json({ songId, youtubeUrl, updatedAt });
      } catch (error) {
        return next(error);
      }
    },
  );

  // Experimental YouTube background-video probe.
  //
  // This endpoint resolves metadata/direct media URL only. The media bytes do
  // NOT flow through the Farreo Linux backend: the browser connects to the
  // returned googlevideo URL itself. It is intentionally admin-only while we
  // verify whether those temporary URLs remain usable from a client whose
  // public IP differs from the resolver machine.
  app.post(
    '/admin/youtube-video/resolve',
    originalExpress.json({ limit: '32kb' }),
    async (req, res, next) => {
      try {
        const user = req.farreoAdmin || await adminUser(req);
        if (!user) {
          return res.status(403).json({ error: 'Permisos de administrador requeridos.' });
        }

        const rate = allowRate(req, 'youtube-video-resolve', 12, 60_000);
        if (!rate.ok) {
          res.setHeader('Retry-After', String(rate.retryAfter));
          return res.status(429).json({ error: 'Demasiadas resoluciones. Reintenta en unos segundos.' });
        }

        const videoUrl = normalizeYouTubeVideoUrl(req.body?.url);
        if (!videoUrl) {
          return res.status(400).json({ error: 'Introduce una URL valida de YouTube.' });
        }

        res.setHeader('Cache-Control', 'no-store');
        return res.json(await resolveYouTubeVideoStream(videoUrl));
      } catch (error) {
        return next(error);
      }
    },
  );

  // Public theme-discovery data for Statistics and sidebar search filters.
  // This intentionally contains only compact list metadata: lyrics and advanced
  // cover payloads are fetched lazily for the single song the user decides to
  // play. Hidden songs are removed server-side before this response is built.
  app.get('/theme-discovery', async (req, res, next) => {
    try {
      const isAdmin = Boolean(await adminUser(req));
      res.setHeader('Cache-Control', 'no-store');
      return res.json(await themeDiscoveryPayload(isAdmin));
    } catch (error) {
      return next(error);
    }
  });

  app.get('/theme-discovery/song/:songId', async (req, res, next) => {
    try {
      const songId = String(req.params.songId || '');
      if (!songId) return res.status(404).json({ error: 'Cancion no encontrada.' });
      const isAdmin = Boolean(await adminUser(req));
      const hidden = await hiddenSongIds();
      const entries = isAdmin ? await localSongEntries() : await localPublicSongEntries();
      const entry = entries.find((item) => item.song.id === songId);
      if (!entry) return res.status(404).json({ error: 'Cancion no encontrada.' });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        ...entry.song,
        themeIds: entry.themeIds,
        hidden: hidden.has(songId),
      });
    } catch (error) {
      return next(error);
    }
  });

  // Similar songs are computed entirely from the Linux song metadata. The only
  // Firebase input is the tiny cached hiddenSongs set, avoiding one full
  // hiddenSongs query for every track change.
  app.get('/songs/:songId/similar', async (req, res, next) => {
    try {
      // Un admin tambien ve canciones ocultas (las revisa antes de publicarlas).
      const isAdmin = req.headers.authorization ? Boolean(await adminUser(req)) : false;
      const viewer = req.headers.authorization ? await optionalUser(req) : null;
      const allEntries = isAdmin ? await localSongEntries() : await localPublicSongEntries();
      const source = allEntries.find((entry) => entry.song.id === String(req.params.songId || ''));
      // «No recomendar» del usuario (solo con sesion; sin ella filtra el cliente).
      const excluded = viewer ? require('./tasteProfiles').getTasteProfiles().excludedSet(viewer.uid) : null;
      const entries = excluded && excluded.size ? allEntries.filter((entry) => !excluded.has(entry.song.id)) : allEntries;
      if (viewer) res.setHeader('Cache-Control', 'no-store');
      if (!source) return res.json([]);
      const sourceThemes = new Set(source.themeIds);
      const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));
      const sharedThemes = (entry) => entry.themeIds.filter((id) => sourceThemes.has(id)).length;

      const byTheme = () => (source.themeIds.length === 0 ? [] : entries
        .filter((entry) => entry.song.id !== source.song.id)
        .map((entry) => ({ entry, sharedThemeCount: sharedThemes(entry), random: Math.random() }))
        .filter((item) => item.sharedThemeCount > 0)
        .sort((left, right) => right.sharedThemeCount - left.sharedThemeCount || left.random - right.random)
        .map((item) => item.entry.song));

      // Con analisis de audio: lo que mas se parece por la huella, con un
      // pequeno extra por temas compartidos. Mientras el catalogo no esta
      // analizado del todo, lo que falte se completa por temas.
      let analysis = null;
      try { analysis = require('./songAnalysis').getSongAnalysis(); } catch { /* opcional */ }
      const byId = new Map(entries.map((entry) => [entry.song.id, entry]));
      const near = analysis ? analysis.nearest(source.song.id, [...byId.keys()], limit * 3) : null;
      if (near && near.length) {
        const ranked = near
          .map(({ songId, score }) => {
            const entry = byId.get(songId);
            return { song: entry.song, score: score + sharedThemes(entry) * 0.04 + Math.random() * 0.02 };
          })
          .sort((left, right) => right.score - left.score)
          .slice(0, limit)
          .map((item) => item.song);
        if (ranked.length < limit) {
          const seen = new Set(ranked.map((song) => song.id));
          for (const song of byTheme()) {
            if (ranked.length >= limit) break;
            if (!seen.has(song.id)) ranked.push(song);
          }
        }
        return res.json(ranked);
      }

      return res.json(byTheme().slice(0, limit));
    } catch (error) {
      return next(error);
    }
  });

  // Recommendations also use the local music/theme catalogue. Firestore album
  // cards and hidden IDs are read through the caches above, so repeated Home
  // renders/tabs do not fan out into fresh database scans.
  app.post('/recommendations', originalExpress.json({ limit: '1mb' }), async (req, res, next) => {
    try {
      const clientSeed = String(req.body?.clientSeed || '').slice(0, 128) || crypto.randomUUID();
      const heardIds = new Set(Array.isArray(req.body?.heardSongIds)
        ? req.body.heardSongIds.slice(0, 10_000).map(String)
        : []);
      const now = new Date();
      const requestedDayKey = String(req.body?.dayKey || '');
      const requestedWeekKey = String(req.body?.weekKey || '');
      const dayKey = /^\d{4}-\d{2}-\d{2}$/.test(requestedDayKey)
        ? requestedDayKey
        : now.toISOString().slice(0, 10);
      const weekKey = /^\d{4}-\d{2}-\d{2}$/.test(requestedWeekKey)
        ? requestedWeekKey
        : isoWeekKey(now);

      const isAdmin = Boolean(await adminUser(req));
      const entries = isAdmin ? await localSongEntries() : await localPublicSongEntries();
      const dailyPool = entries.filter((entry) => !heardIds.has(entry.song.id));
      const dailyCandidates = dailyPool.length > 0 ? dailyPool : entries;
      const dailyRandom = seededRandom(`${clientSeed}:${dayKey}:daily`);
      const dailySong = dailyCandidates.length > 0
        ? dailyCandidates[Math.floor(dailyRandom() * dailyCandidates.length)].song
        : null;

      const frozenWeekly = req.farreoRecommendationWeeklySnapshot;
      let weeklyPlaylists;
      let weeklyAlbum;

      if (
        frozenWeekly
        && frozenWeekly.weekKey === weekKey
        && Array.isArray(frozenWeekly.weeklyPlaylists)
      ) {
        // The preload already validated this snapshot against uid + week +
        // public/admin scope. Reuse it verbatim: no album Firestore read and no
        // theme-playlist generation on daily refreshes during the same week.
        weeklyPlaylists = frozenWeekly.weeklyPlaylists;
        weeklyAlbum = frozenWeekly.weeklyAlbum || null;
      } else {
        let albums = [];
        try {
          const albumDocs = await loadAlbumDocs();
          albums = albumDocs.map((item) => ({
            id: item.id,
            nombre: String(item.data?.nombre || 'Album sin nombre'),
            iconUrl: typeof item.data?.iconUrl === 'string' ? item.data.iconUrl : null,
            numCanciones: Math.max(0, Number(item.data?.trackCount) || 0),
            revelationEnabled: Boolean(item.data?.revelationEnabled),
            followerCount: Math.max(0, Number(item.data?.followerCount) || 0),
          }));
        } catch (error) {
          console.warn('No se pudo elegir el album semanal:', error.message);
        }

        const weeklyCount = albums.length > 0 ? 2 : 3;
        weeklyPlaylists = Array.from({ length: weeklyCount }, (_, index) => {
          const playlist = buildTastePlaylist(entries, `${clientSeed}:${weekKey}`, index);
          return { ...playlist, shareToken: recommendationToken(clientSeed, weekKey, index) };
        });
        const albumRandom = seededRandom(`${clientSeed}:${weekKey}:album`);
        weeklyAlbum = albums.length > 0 ? albums[Math.floor(albumRandom() * albums.length)] : null;
      }

      return res.json({
        dayKey,
        weekKey,
        dailySong,
        dailySongUnheard: dailyPool.length > 0,
        weeklyPlaylists,
        weeklyAlbum,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/recommendations/shared/:token', async (req, res, next) => {
    try {
      const payload = JSON.parse(Buffer.from(String(req.params.token || ''), 'base64url').toString('utf8'));
      if (!payload || typeof payload.seed !== 'string' || typeof payload.week !== 'string' || !Number.isInteger(payload.index)) {
        return res.status(400).json({ error: 'Recomendacion no valida.' });
      }
      const isAdmin = Boolean(await adminUser(req));
      const entries = isAdmin ? await localSongEntries() : await localPublicSongEntries();
      return res.json(buildTastePlaylist(entries, `${payload.seed}:${payload.week}`, payload.index));
    } catch (error) {
      if (error instanceof SyntaxError) return res.status(400).json({ error: 'Recomendacion no valida.' });
      return next(error);
    }
  });

  // Optimized album cards: one cached albums query plus one small follows query
  // per user, instead of re-reading the full collection every page load.
  app.get('/albums', async (req, res, next) => {
    try {
      const albums = await loadAlbumDocs();
      const user = await optionalUser(req);
      const follows = user ? await userAlbumFollows(user.uid) : new Map();
      const result = albums.map((item) => {
        const card = albumCard(item);
        const follow = follows.get(item.id);
        return {
          ...card,
          isFollowing: Boolean(follow),
          followedAt: follow ? iso(follow.createdAt) : null,
          lastOpenedAt: follow ? iso(follow.lastOpenedAt) : null,
        };
      }).sort((left, right) => {
        if (left.revelationEnabled !== right.revelationEnabled) return left.revelationEnabled ? -1 : 1;
        return new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime();
      });
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  // Replaces the expensive N+1 implementation. The first discovery request
  // builds songId -> album/track in RAM. Every later song lookup uses that
  // index until an admin changes album membership.
  app.get('/songs/:songId/albums', async (req, res, next) => {
    try {
      const songId = String(req.params.songId || '');
      if (!songId) return res.json([]);
      if ((await hiddenSongIds()).has(songId)) return res.json([]);

      const bySongId = await loadAlbumSongIndex();
      const matches = bySongId.get(songId) || [];
      if (matches.length === 0) return res.json([]);

      const currentActor = await actor(req);
      const follows = currentActor?.user ? await userAlbumFollows(currentActor.user.uid) : new Map();
      const output = [];
      for (const { album, track } of matches) {
        const data = album.data || {};
        const releaseAt = iso(track.releaseAt);
        if (releaseAt && new Date(releaseAt).getTime() > Date.now()) continue;

        if (data.revelationEnabled) {
          const version = Math.max(1, Number(data.revelationVersion) || 1);
          const revealed = await revealedEntries(currentActor?.key || null, album.id, version);
          if (!revealed.has(track.id)) continue;
        }

        const follow = currentActor?.user ? follows.get(album.id) : null;
        output.push({
          ...albumCard(album),
          isFollowing: Boolean(follow),
          followedAt: follow ? iso(follow.createdAt) : null,
        });
      }
      output.sort((left, right) => new Date(right.createdAt || 0).getTime() - new Date(left.createdAt || 0).getTime());
      res.json(output);
    } catch (error) {
      next(error);
    }
  });

  // Private playlist artwork lives on the Linux machine, not inside a
  // Firestore document. The route also migrates existing Base64 icons when the
  // frontend encounters them.
  app.use('/private-playlist-icons', originalExpress.static(privateIconDir, {
    maxAge: '1y',
    immutable: true,
  }));

  const uploadPrivateIcon = originalMulter({
    storage: originalMulter.memoryStorage(),
    limits: { fileSize: mb(2), files: 1 },
    fileFilter: (req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) return cb(new Error('El icono debe ser una imagen.'));
      cb(null, true);
    },
  });

  app.post('/private-playlists/:id/icon', decorateUploadMiddleware(uploadPrivateIcon.single('icon')), async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      if (!req.file?.buffer) return res.status(400).json({ error: 'Falta el icono.' });

      const db = await getDb();
      const ref = db.collection('privatePlaylists').doc(String(req.params.id || ''));
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'Playlist no encontrada.' });
      const data = snap.data() || {};
      if (String(data.ownerId || '') !== user.uid) return res.status(403).json({ error: 'No puedes editar esta playlist.' });

      const sharp = require('sharp');
      const fileName = `${crypto.createHash('sha1').update(ref.id).digest('hex')}.webp`;
      const output = path.join(privateIconDir, fileName);
      await sharp(req.file.buffer, { animated: false })
        .rotate()
        .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(output);

      const oldPath = managedPrivateIconPath(data.iconUrl, privateIconDir);
      if (oldPath && oldPath !== output && fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch { /* best effort */ }
      }

      const iconUrl = `/private-playlist-icons/${fileName}?v=${Date.now()}`;
      const admin = await getFirebaseAdmin();
      await ref.set({
        iconUrl,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      }, { merge: true });
      stats.migratedPrivateIcons += 1;
      res.json({ iconUrl });
    } catch (error) {
      if (error?.code === 'LIMIT_FILE_SIZE') error.statusCode = 413;
      next(error);
    }
  });

  // Fotos de perfil propias: se guardan en esta maquina (una por cuenta, el
  // nombre no deja ver el uid) y la web pone su direccion en photoURL.
  app.use('/profile-photos', originalExpress.static(profilePhotoDir, {
    maxAge: '1y',
    immutable: true,
  }));

  const uploadProfilePhoto = originalMulter({
    storage: originalMulter.memoryStorage(),
    limits: { fileSize: mb(5), files: 1 },
    fileFilter: (req, file, cb) => {
      if (!file.mimetype?.startsWith('image/')) return cb(new Error('La foto debe ser una imagen.'));
      cb(null, true);
    },
  });

  app.post('/profile/photo', decorateUploadMiddleware(uploadProfilePhoto.single('photo')), async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      if (!req.file?.buffer) return res.status(400).json({ error: 'Falta la foto.' });

      const sharp = require('sharp');
      const fileName = `${crypto.createHash('sha1').update(`profile:${user.uid}`).digest('hex')}.webp`;
      const temporary = path.join(profilePhotoDir, `${fileName}.${process.pid}.${Date.now()}.tmp`);
      try {
        await sharp(req.file.buffer, { animated: false })
          .rotate()
          .resize({ width: 320, height: 320, fit: 'cover', position: 'attention' })
          .webp({ quality: 84 })
          .toFile(temporary);
      } catch {
        try { fs.unlinkSync(temporary); } catch { /* best effort */ }
        return res.status(400).json({ error: 'No se pudo leer la imagen.' });
      }
      fs.renameSync(temporary, path.join(profilePhotoDir, fileName));
      res.json({ path: `/profile-photos/${fileName}?v=${Date.now()}` });
    } catch (error) {
      if (error?.code === 'LIMIT_FILE_SIZE') error.statusCode = 413;
      next(error);
    }
  });

  // --- Gustos del usuario (recomendaciones) ---------------------------------
  // Escuchas, «No recomendar» y el perfil calculado. Fuera de las rutas de
  // administracion: cada usuario solo toca lo suyo.
  const taste = require('./tasteProfiles').getTasteProfiles();

  app.post('/me/listening', originalExpress.json({ limit: '64kb' }), async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      // Sin recomendaciones personalizadas no se guarda lo que escucha.
      if (!taste.isPersonalized(user.uid)) return res.json({ accepted: 0, personalized: false });
      const known = new Set((await localSongEntries()).map((entry) => entry.song.id));
      const result = taste.recordListens(user.uid, req.body?.events, (songId) => known.has(songId) || /^youtube:[\w-]{6,20}$/.test(songId));
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.get('/me/no-recommend', async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      res.setHeader('Cache-Control', 'no-store');
      res.json(await noRecommendResponse(user.uid));
    } catch (error) {
      next(error);
    }
  });

  const setNoRecommend = (on) => async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      taste.setNoRecommend(user.uid, req.params.songId, on);
      res.setHeader('Cache-Control', 'no-store');
      res.json(await noRecommendResponse(user.uid));
    } catch (error) {
      if (!error.statusCode && /no valida/.test(error.message)) error.statusCode = 400;
      next(error);
    }
  };
  app.put('/me/no-recommend/:songId', setNoRecommend(true));
  app.delete('/me/no-recommend/:songId', setNoRecommend(false));

  // Opcion del perfil «Recomendaciones personalizadas» (activada por defecto).
  const recommendationSettings = (uid) => ({ personalized: taste.isPersonalized(uid) });
  app.get('/me/recommendation-settings', async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      res.setHeader('Cache-Control', 'no-store');
      res.json(recommendationSettings(user.uid));
    } catch (error) {
      next(error);
    }
  });
  app.put('/me/recommendation-settings', originalExpress.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      if (typeof req.body?.personalized !== 'boolean') return res.status(400).json({ error: 'Falta personalized (true o false).' });
      taste.setPersonalized(user.uid, req.body.personalized);
      res.setHeader('Cache-Control', 'no-store');
      res.json(recommendationSettings(user.uid));
    } catch (error) {
      next(error);
    }
  });

  app.get('/me/taste', async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      res.setHeader('Cache-Control', 'no-store');
      if (!taste.isPersonalized(user.uid)) return res.json({ personalized: false, stats: null, tags: [], audio: null });
      const value = await tasteProfileFor(user.uid, Boolean(await adminUser(req)));
      res.json({
        personalized: true,
        stats: value.stats,
        tags: value.tags.filter((tag) => tag.weight > 0).slice(0, 30),
        audio: value.audio ? {
          songs: value.audio.songs,
          centers: value.audio.centers.map((center) => ({ share: center.share, songIds: center.songIds })),
        } : null,
      });
    } catch (error) {
      next(error);
    }
  });

  // Recomendadas al final de una playlist propia, y su «−» (solo esa playlist).
  const ownPlaylistDoc = async (uid, playlistId) => {
    const db = await getDb();
    const snap = await db.collection('privatePlaylists').doc(String(playlistId || '')).get();
    if (!snap.exists) return { status: 404, error: 'Playlist no encontrada.' };
    const data = snap.data() || {};
    if (String(data.ownerId || '') !== uid) return { status: 403, error: 'No es tu playlist.' };
    const ids = new Set(Array.isArray(data.songIds) ? data.songIds.map(String) : []);
    if (Array.isArray(data.songEntries)) for (const entry of data.songEntries) if (entry && entry.songId) ids.add(String(entry.songId));
    return { songIds: [...ids] };
  };

  app.get('/me/playlist-suggestions/:playlistId', async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      const playlist = await ownPlaylistDoc(user.uid, req.params.playlistId);
      if (playlist.error) return res.status(playlist.status).json({ error: playlist.error });
      res.setHeader('Cache-Control', 'no-store');
      if (!taste.isPersonalized(user.uid)) return res.json({ songs: [], personalized: false });
      const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 5));
      const includeHidden = Boolean(await adminUser(req));
      res.json({ songs: await playlistSuggestions(user.uid, String(req.params.playlistId), playlist.songIds, limit, { includeHidden }) });
    } catch (error) {
      next(error);
    }
  });

  app.post('/me/playlist-suggestions/:playlistId/dismiss', originalExpress.json({ limit: '4kb' }), async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      const playlist = await ownPlaylistDoc(user.uid, req.params.playlistId);
      if (playlist.error) return res.status(playlist.status).json({ error: playlist.error });
      taste.dismissForPlaylist(user.uid, String(req.params.playlistId), req.body?.songId);
      res.setHeader('Cache-Control', 'no-store');
      if (!taste.isPersonalized(user.uid)) return res.json({ songs: [], personalized: false });
      const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 5));
      const includeHidden = Boolean(await adminUser(req));
      res.json({ songs: await playlistSuggestions(user.uid, String(req.params.playlistId), playlist.songIds, limit, { includeHidden }) });
    } catch (error) {
      if (!error.statusCode && /no valida/.test(error.message)) error.statusCode = 400;
      next(error);
    }
  });

  app.delete('/private-playlists/:id/icon', async (req, res, next) => {
    try {
      const user = await optionalUser(req);
      if (!user) return res.status(401).json({ error: 'Autenticacion requerida.' });
      const db = await getDb();
      const ref = db.collection('privatePlaylists').doc(String(req.params.id || ''));
      const snap = await ref.get();
      if (!snap.exists) return res.status(404).json({ error: 'Playlist no encontrada.' });
      const data = snap.data() || {};
      if (String(data.ownerId || '') !== user.uid) return res.status(403).json({ error: 'No puedes editar esta playlist.' });

      const oldPath = managedPrivateIconPath(data.iconUrl, privateIconDir);
      if (oldPath && fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch { /* best effort */ }
      }
      // Also remove the deterministic file in case Firestore still contains an
      // older Base64 icon while a previous migration partially completed.
      const deterministic = path.join(privateIconDir, `${crypto.createHash('sha1').update(ref.id).digest('hex')}.webp`);
      if (fs.existsSync(deterministic)) {
        try { fs.unlinkSync(deterministic); } catch { /* best effort */ }
      }

      const admin = await getFirebaseAdmin();
      await ref.set({ iconUrl: null, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
      res.json({ iconUrl: null });
    } catch (error) {
      next(error);
    }
  });

  app.get('/admin/farreo-safety/stats', async (req, res, next) => {
    try {
      const user = await adminUser(req);
      if (!user) return res.status(403).json({ error: 'Permisos de administrador requeridos.' });
      res.json({
        ...stats,
        uptimeSeconds: Math.floor(process.uptime()),
        caches: {
          albumDocs: state.albumDocs.items?.length || 0,
          indexedSongs: state.albumIndex.bySongId?.size || 0,
          hiddenSongs: state.hiddenSongs.ids?.size || 0,
          responseEntries: state.responseCache.size,
          userFollowEntries: state.userFollows.size,
          progressEntries: state.progress.size,
          themeDiscoverySongsPublic: state.themeDiscovery.public.body?.songs?.length || 0,
          themeDiscoverySongsAdmin: state.themeDiscovery.admin.body?.songs?.length || 0,
        },
      });
    } catch (error) {
      next(error);
    }
  });
}

function patchedExpress(...args) {
  const app = originalExpress(...args);
  installSafety(app);
  return app;
}
copyFunctionProperties(patchedExpress, originalExpress);
require.cache[require.resolve('express')].exports = patchedExpress;

globalThis[PATCH_FLAG] = {
  stats,
  invalidateAlbumCaches,
  invalidateUserCaches,
};
module.exports = globalThis[PATCH_FLAG];

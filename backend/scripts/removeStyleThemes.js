#!/usr/bin/env node
'use strict';

// Quita de los temas de Farreo las etiquetas que son estilos musicales: ahora
// los estilos los pone el analisis de audio (songAnalysis.js).
//
// Antes de tocar nada guarda un backup en
// almacenamiento_compartido/backups/style-themes-<fecha>.json con cada
// etiqueta y las canciones que la tenian.
//
//   node scripts/removeStyleThemes.js            -> solo muestra lo que haria
//   node scripts/removeStyleThemes.js --apply    -> backup + borrado
//   node scripts/removeStyleThemes.js --restore <backup.json>
//                                                -> vuelve a poner etiquetas y canciones
//
// Opcional: --storage <carpeta> para usar otro almacenamiento.

const fs = require('fs');
const path = require('path');

const STYLE_THEMES = [
    // Estilos claros
    'lofi', 'dembow', 'cumbia', 'trap', 'rap', 'hip-hop', 'rock', 'pop', 'reggaeton',
    'tropical', 'jazz', 'metal', 'samba', 'electronica', 'balada', 'country',
    'electro-swing', 'phonk', 'psychedelic', 'flamenco',
    // Elegidos por el propietario (2026-12-08)
    'opera', 'orquesta', 'seashanty', 'mexicana',
    'acapella', 'nightcore', 'doble tempo', 'beatbox', 'deep',
];

const normalize = (value) => String(value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

const args = process.argv.slice(2);
const option = (name) => {
    const index = args.indexOf(name);
    return index === -1 ? null : (args[index + 1] || '');
};
const storage = path.resolve(option('--storage') || path.join(__dirname, '..', 'almacenamiento_compartido'));
const catalogPath = path.join(storage, 'song-themes.json');
const songsDir = path.join(storage, 'canciones');
const backupsDir = path.join(storage, 'backups');

const plural = (count) => `${count} ${count === 1 ? 'canción' : 'canciones'}`;

function writeJsonAtomic(filePath, value) {
    const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(value, null, 4), 'utf8');
    fs.renameSync(temporary, filePath);
}

function readCatalog() {
    if (!fs.existsSync(catalogPath)) throw new Error(`No existe ${catalogPath}`);
    const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const themes = Array.isArray(raw) ? raw : raw.themes;
    if (!Array.isArray(themes)) throw new Error('song-themes.json no tiene una lista de temas.');
    return { raw, themes };
}

function saveCatalog(raw, themes) {
    writeJsonAtomic(catalogPath, Array.isArray(raw) ? themes : { ...raw, themes });
}

function songFiles() {
    if (!fs.existsSync(songsDir)) return [];
    return fs.readdirSync(songsDir).filter((name) => name.endsWith('.json'));
}

function readSong(fileName) {
    return JSON.parse(fs.readFileSync(path.join(songsDir, fileName), 'utf8'));
}

function remove(apply) {
    const { raw, themes } = readCatalog();
    const wanted = new Set(STYLE_THEMES.map(normalize));
    const targets = themes.filter((theme) => theme && wanted.has(normalize(theme.name)));
    const targetIds = new Set(targets.map((theme) => String(theme.id)));
    const found = new Set(targets.map((theme) => normalize(theme.name)));
    const missing = STYLE_THEMES.filter((name) => !found.has(normalize(name)));

    const songsByTheme = new Map(targets.map((theme) => [String(theme.id), []]));
    const touched = [];
    for (const fileName of songFiles()) {
        let metadata;
        try {
            metadata = readSong(fileName);
        } catch (error) {
            console.error(`  ! No se pudo leer ${fileName}: ${error.message}`);
            continue;
        }
        const ids = Array.isArray(metadata.themeIds) ? metadata.themeIds.map(String) : [];
        const hits = ids.filter((id) => targetIds.has(id));
        if (!hits.length) continue;
        for (const id of hits) songsByTheme.get(id).push({ file: fileName, name: metadata.nombre || fileName });
        touched.push({ fileName, metadata, ids });
    }

    console.log(`Almacenamiento: ${storage}`);
    console.log(`Etiquetas a quitar: ${targets.length} de ${themes.length}`);
    for (const theme of targets) {
        console.log(`  - ${theme.name} (${plural(songsByTheme.get(String(theme.id)).length)})`);
    }
    if (missing.length) console.log(`No existen (se ignoran): ${missing.join(', ')}`);
    console.log(`Canciones afectadas: ${touched.length}`);

    if (!apply) {
        console.log('\nSolo vista previa. Para hacerlo de verdad: node scripts/removeStyleThemes.js --apply');
        return;
    }
    if (!targets.length) {
        console.log('Nada que quitar.');
        return;
    }

    fs.mkdirSync(backupsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(backupsDir, `style-themes-${stamp}.json`);
    const backup = {
        createdAt: new Date().toISOString(),
        reason: 'Etiquetas de estilo musical quitadas de los temas de Farreo',
        themes: targets.map((theme) => ({ ...theme, songs: songsByTheme.get(String(theme.id)) })),
        // Copia exacta del catalogo y de los themeIds anteriores de cada cancion.
        previousCatalog: raw,
        previousSongThemeIds: Object.fromEntries(touched.map(({ fileName, ids }) => [fileName, ids])),
    };
    writeJsonAtomic(backupPath, backup);
    console.log(`\nBackup guardado en ${backupPath}`);

    let failed = 0;
    for (const { fileName, metadata, ids } of touched) {
        try {
            metadata.themeIds = ids.filter((id) => !targetIds.has(id));
            writeJsonAtomic(path.join(songsDir, fileName), metadata);
        } catch (error) {
            failed += 1;
            console.error(`  ! No se pudo actualizar ${fileName}: ${error.message}`);
        }
    }
    saveCatalog(raw, themes.filter((theme) => !targetIds.has(String(theme && theme.id))));
    console.log(`Hecho: ${targets.length} etiquetas quitadas de ${touched.length - failed} canciones${failed ? ` (${failed} con error)` : ''}.`);
}

function restore(backupFile) {
    const backup = JSON.parse(fs.readFileSync(path.resolve(backupFile), 'utf8'));
    if (!Array.isArray(backup.themes)) throw new Error('El archivo no es un backup de este script.');
    const { raw, themes } = readCatalog();
    const existing = new Set(themes.map((theme) => String(theme.id)));
    const restoredThemes = backup.themes
        .filter((theme) => !existing.has(String(theme.id)))
        .map(({ songs, ...theme }) => theme);
    saveCatalog(raw, [...themes, ...restoredThemes]);

    const restoredIds = new Set(backup.themes.map((theme) => String(theme.id)));
    let songs = 0;
    for (const [fileName, previousIds] of Object.entries(backup.previousSongThemeIds || {})) {
        const filePath = path.join(songsDir, path.basename(fileName));
        if (!fs.existsSync(filePath)) continue;
        const metadata = readSong(path.basename(fileName));
        const ids = Array.isArray(metadata.themeIds) ? metadata.themeIds.map(String) : [];
        const add = previousIds.map(String).filter((id) => restoredIds.has(id) && !ids.includes(id));
        if (!add.length) continue;
        metadata.themeIds = [...ids, ...add];
        writeJsonAtomic(filePath, metadata);
        songs += 1;
    }
    console.log(`Restauradas ${restoredThemes.length} etiquetas en ${songs} canciones.`);
}

try {
    const restoreFile = option('--restore');
    if (restoreFile !== null) {
        if (!restoreFile) throw new Error('Falta la ruta del backup tras --restore.');
        restore(restoreFile);
    } else {
        remove(args.includes('--apply'));
    }
} catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
}

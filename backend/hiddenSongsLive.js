'use strict';

// Canciones ocultas (coleccion hiddenSongs) para todo el servidor, con UNA
// sola escucha en vivo (onSnapshot) por proceso. Antes cada modulo releia la
// coleccion entera cada 15 s: ~25 lecturas cada vez, todo el dia. Con la
// escucha, Firestore cobra los documentos una vez al conectar y despues solo
// los que cambian (ocultar/mostrar una cancion = 1 lectura).
//
// Si Firestore falla y aun no hay datos, el error se propaga: nunca se trata
// una cancion como visible por defecto. Si la escucha se cae, se sigue con la
// ultima lista conocida y se reintenta.

const RETRY_MS = 30_000;

function idsFromSnapshot(snap) {
    const ids = new Set();
    snap.docs.forEach((doc) => {
        ids.add(doc.id);
        const songId = doc.data()?.songId;
        if (songId) ids.add(String(songId));
    });
    return ids;
}

function createHiddenSongsLive() {
    const state = { ids: null, ready: null, unsubscribe: null, retryTimer: null, reads: 0, changes: 0 };

    function start(getDb) {
        if (state.ready) return state.ready;
        state.ready = new Promise((resolve, reject) => {
            let first = true;
            Promise.resolve(getDb()).then((db) => {
                state.unsubscribe = db.collection('hiddenSongs').onSnapshot(
                    (snap) => {
                        state.ids = idsFromSnapshot(snap);
                        // Documentos cobrados: todos la primera vez, luego solo los cambiados.
                        const changed = first ? snap.size : snap.docChanges().length;
                        state.reads += changed;
                        if (!first) state.changes += 1;
                        if (first) {
                            first = false;
                            resolve(state.ids);
                        }
                    },
                    (error) => {
                        console.warn('[ocultas] La escucha de hiddenSongs se ha cortado:', error.message);
                        state.unsubscribe = null;
                        state.ready = null;
                        if (first) reject(error);
                        clearTimeout(state.retryTimer);
                        state.retryTimer = setTimeout(() => start(getDb).catch(() => undefined), RETRY_MS);
                        state.retryTimer.unref?.();
                    },
                );
            }, (error) => {
                state.ready = null;
                reject(error);
            });
        });
        return state.ready;
    }

    /** Ids ocultos (Set). La primera llamada abre la escucha y espera la primera lista. */
    async function hiddenSongIds(getDb) {
        if (state.ids && state.unsubscribe) return state.ids;
        try {
            return await start(getDb);
        } catch (error) {
            // Escucha caida pero con datos anteriores: mejor la ultima lista que fallar.
            if (state.ids) return state.ids;
            throw error;
        }
    }

    const stats = () => ({ live: Boolean(state.unsubscribe), hidden: state.ids ? state.ids.size : null, reads: state.reads, changes: state.changes });

    return { hiddenSongIds, stats };
}

// Un solo estado por proceso aunque lo carguen el preload, server.js y songThemes.
function getHiddenSongsLive() {
    if (!globalThis.__farreoHiddenSongsLive) globalThis.__farreoHiddenSongsLive = createHiddenSongsLive();
    return globalThis.__farreoHiddenSongsLive;
}

module.exports = { getHiddenSongsLive, idsFromSnapshot };

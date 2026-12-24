# Auditoría de interfaz y lógica de Farreo (22/12/2026)

Los números de línea son los de `a4e40ba`.

## Estado

El rediseño es la interfaz de todos desde el 24/12/2026. El código de la anterior ya no está: el servidor pinta el rediseño desde el primer HTML. `html[data-preview]` sigue marcando todas las páginas menos `/login` y `/offline`, porque de esa marca cuelgan los estilos nuevos. En estas notas, «Actual» es la interfaz anterior.

## Hecho

| Cambio | PC | Móvil |
| --- | --- | --- |
| Botón «Descargar» en playlists y álbumes, con progreso, cancelar y deshacer | Sí | Sí |
| Lo descargado suena desde el archivo local en el reproductor de siempre | Sí | Solo en el navegador; la APK, en fase 2 |
| La descarga se pone al día al abrir la lista: baja lo nuevo y borra lo retirado | Sí | Al abrir la lista |
| Si el servidor cae, la playlist global abre su copia descargada | Sí | No |
| Buscador con canciones, playlists, álbumes, temas, páginas y enlaces de YouTube | Ctrl+K | Se añaden playlists y álbumes |
| Biblioteca siempre visible, con filtro de descargas | Sí | No aplica |
| Cola en un panel a la derecha | Sí | No aplica |
| Portada nueva: escenario con un protagonista, muro con todas las portadas (filtro por tema y sorteo) y estantería de álbumes y playlists | Sí | No |
| «Seguir escuchando» en la portada | Sí | No |
| Letras gigantes de fondo en la portada con la canción que suena, al ritmo de los golpes de graves de la canción | Sí | No |
| Reproductor inferior nuevo: progreso en el borde, fondo con los colores de la portada y línea de letra grande | Sí | No |
| Panel de la canción nuevo: portada a sangre y letra grande sin minutos | Sí | No aplica |
| Playlists, álbumes y selecciones semanales con cabecera grande, funda y vinilo | Sí | No |
| Estadísticas, Herramientas y Perfil, solo retoques para que encajen | Sí | No |
| Menú contextual de canción en el buscador y en el muro | Sí | Ya existía manteniendo pulsado |
| Marca de descargada gris, en su propia columna junto a la fecha | Sí | Gris, junto a la duración |
| Estadísticas y Herramientas como iconos en la última fila del menú | Sí | No aplica |
| Cola de la radio: siguiente, subir, bajar, quitar, mezclar y vaciar con confirmación | Ya existía | Sí |
| Meter una playlist o un álbum entero en la radio | Ya existía | Sí, manteniendo pulsado |
| Canciones ocultas fuera de la cola de la radio | Ya existía | Sí |
| El contenido ya no queda debajo de la barra ni de los paneles al abrir el de la canción | Sí, desde 1400 px de ancho; por debajo, solo la barra | No aplica |

Los archivos ya se compartían entre playlists. Lo nuevo es que se ve: al descargar se avisa de cuántas canciones ya estaban y cuánto espacio se ahorra, y al quitar, de cuánto se libera de verdad.

### Segunda ronda

- **Inicio, elemento elegido:** al poner algo con un clic pasa a ser el elegido. Si la cola avanza sola, solo cambia si el elegido era la canción que acababa de sonar (`lib/playPicks.ts`).
- **Inicio, ocultas:** quien no es admin no las ve en recomendaciones, «Sigue escuchando», muro ni buscador, aunque se ocultaran después de recomendarse o escucharse.
- **Letra del reproductor:** más pequeña, sin caja ni recortes, y centrada con el botón de reproducir con cualquier panel abierto o cerrado.
- **Ritmo:** solo fondo y colores del menú. No cambian la disposición, los botones ni la partida; en móvil sigue como estaba.
- **Radio:** estudio en perspectiva (`components/preview/RadioStudio.tsx`). Tocadiscos cuyo brazo sigue la canción, consola con agujas y fader de pitch, y caja con lo que viene: un clic pone el disco el siguiente y llevarlo al plato lo hace sonar ya. `RadioPage.tsx` conserva toda la lógica y sirve a las dos interfaces.
- **Pitch al añadir en la radio:** la elección se guarda en el navegador, también en la interfaz actual (`lib/radioPitch.ts`).

### Tercera ronda: el móvil

Todo cuelga de la misma marca (`data-preview`) y solo cambia la web: no hace falta APK nueva.

- **Barra inferior:** lo que suena y las pestañas, en una pieza. De lado cambia de canción; hacia arriba abre el reproductor.
- **Inicio:** carteles que se pasan con el dedo, tus listas como una pila de discos, Ritmo y el muro.
- **Reproductor a pantalla completa:** Portada, Cartel (la letra gigante de PC) y Letra (entera; se toca una línea para saltar). Recuerda la última vista.
- **Listas, álbumes, Buscar y Cuenta:** mismos tonos y títulos que en PC. Al bajar por una lista quedan fijos su nombre y el botón de reproducir.
- **Radio:** tocadiscos de pie y caja de discos. Se mantiene pulsado un disco para cogerlo: al plato suena ya y a la papelera se quita de la cola. Deslizar encima solo mueve la página. «Pon algo» usa el mismo selector que PC.
- **Ritmo:** el menú lleva el rediseño y las tarjetas ya no recortan su texto. La pantalla de juego no cambia.
- En PC, el espacio siempre pausa o reanuda en la página de la radio, también con el fader o el buscador vacío enfocados.

- En PC, la mesa del estudio tiene la misma papelera (`RadioBin.tsx`), para los discos de la caja y las filas de la cola. Si la mesa no se ve, sube otra junto a la cola.
- Tecla con una flecha de vuelta para devolver el pitch a 1 en la radio de PC, la de móvil y el reproductor del móvil. Solo sale cuando el pitch no es 1.
- El panel de más información del móvil comparte estilos con el de PC.
- **Clic derecho en PC:** un solo menú para canciones y listas (`useItemMenu.tsx`), en la portada y sus carteles, «Sigue por donde ibas», el muro, la estantería, el buscador, la biblioteca, la radio (plato, caja, cola y «Pon algo»), el reproductor de abajo y el panel derecho. La canción del día sin descubrir no tiene, para no destriparla.
- Los menús contextuales se cierran si se desplaza lo que tienen debajo (`useCloseOnScroll.ts`).
- **Descubrir la canción del día:** escena de unos 4 s en PC y móvil (`RevealScene.tsx`, dibujo en `revealPainter.ts`). Un pentagrama y cientos de estelas cruzan de derecha a izquierda y arrancan la funda a trozos, que revolotean junto al vinilo y saltan con cada nota. Todos son los píxeles de la portada escondida: caen sobre el disco y la montan; en el golpe sale nítida, con el título. Sonido y dibujo leen la misma partitura (`lib/revealScore.ts`). Con movimiento reducido se revela sin escena.
- **Panel derecho:** entra y sale deslizándose, y la página se recoloca con la misma curva (`--panel-time`). Se pliega desde un tirador que ocupa todo su borde izquierdo, con un clic o arrastrando; también arrastrando la portada o la cabecera (`usePanelDrag.ts`).
- **Portada repetida:** si el panel está abierto y enseña la misma portada que Inicio, la funda se mete debajo del panel y deja el sitio al título y a la letra. Con el panel cerrado, o con la cola encima, vuelve.
- **Colores que se funden:** todos los fondos teñidos por una portada usan `CoverGlow.tsx`: la nueva se funde sobre la anterior al cargar. El disco 3D espera a apagarse para cambiar de portada.
- **Efectos de la letra gigante** (`lib/lyricEffects.ts`): 14 de palabra y 6 salidas especiales de frase, según lo que dice la letra, si se repite, si rima o si se grita. Siempre los mismos en cada canción. `LYRIC_EFFECTS = false` los quita todos.
- **Tono de los efectos:** nada de letras sueltas que se desarman y salen disparadas (quedaba infantil): se abren rectas desde el centro, como un título de cine. Las palabras enteras sí pueden lanzarse a los lados o caer.
- **Salidas normales de la letra gigante:** 7 discretas (sube, se aleja, se aparta, baja, gira un poco, se separan las filas, se apaga por palabras) que se reparten las frases sin repetir dos seguidas. Cada frase sigue en pantalla hasta apagarse del todo, aunque lleguen otras, se salte por la canción o se cambie a otra.
- **Letra gigante en listas:** en playlists, álbumes y selecciones de PC, junto al título, si lo que suena sale de esa lista (`ListHero.tsx`). Al bajar vuelve la línea del reproductor. Se oculta por debajo de 1100 px, o de 1440 px con el panel de la canción abierto.
- **Carga:** `lib/previewBoot.ts` marca `<html>` antes de pintar y `_preview-boot.scss` enseña fondo oscuro y logo hasta que React arranca. Hace falta aunque el HTML ya sea el del rediseño: la barra, el reproductor y el panel derecho dependen de lo guardado en el navegador, y sin la pantalla de carga se verían saltar.
- **Escenario de Inicio al recargar:** espera a tener catálogo, álbumes y recomendaciones (2,5 s como mucho) y elige una sola vez, para no enseñar una canción y cambiarla enseguida (`useStageActs.ts`). Las ocultas se dan por desconocidas hasta saber quién eres (`useHiddenSongs.ts`).

Las piezas están en `components/preview/mobile/` y se alimentan de lo que suena de verdad, sea el reproductor web o el nativo.

## Gasto de Firestore (hecho, para las dos interfaces)

Abrir una playlist propia o seguida, y añadir, quitar, ordenar o renombrar, tiraba la caché y volvía a leer la biblioteca entera. Ahora el cambio se aplica en la caché. Con 12 playlists propias y 8 seguidas, contado con un Firestore simulado y la caché cargada:

| Acción | Lecturas antes | Lecturas ahora |
| --- | --- | --- |
| Abrir una propia | 12 | 0 |
| Abrir una seguida | 8 | 0 |
| Añadir, quitar u ordenar una canción | 12 | 0 |

Reabrir la misma lista antes de 10 minutos tampoco escribe. Abrir un álbum ya no obliga al servidor a releer todos los álbumes. La caché sigue caducando al minuto, así que los cambios de otro dispositivo llegan igual que antes.

## Propuestas, por orden de valor

1. **Sonido desde el archivo local en la APK (necesita APK nueva).** El reproductor nativo tiene su propia cola y sigue yendo a la red.
2. **Copia descargada también para playlists propias y álbumes (solo web)**, y en la interfaz móvil.
3. **Opción «Descargar solo con wifi» (solo web en Android; la APK puede necesitar cambios).** Ahora la puesta al día no mira qué conexión hay.
4. **Retirar la página «Sin conexión» como aplicación aparte (solo web).** Tiene reproductor y buscador propios. Conviene conservar `public/offline-app.html` para abrir la app sin red.
5. **Cola personal y «Reproducir a continuación» en móvil (necesita APK nueva).**
6. **Estadísticas (solo web).** La tarta de 56 porciones no se lee: mejor barras con los 12 temas principales. En móvil no existe.
7. **Preferencias de perfil en móvil (solo web):** disco, portada y vídeo de YouTube.
8. **Crear una playlist desde la portada de PC (solo web)**, como en móvil.
9. **Tildes (solo web):** corregidas en el panel de la canción y en las selecciones semanales. También las de móvil. Quedan «Cancion del dia», «Seleccion semanal» y «Sin conexion» en la interfaz actual de PC.
10. **Avisos propios en vez de `alert` y `confirm` (solo web)**, con «Deshacer» al borrar.
11. **Tarjetas que sean enlaces de verdad (solo web):** hoy no admiten clic central ni teclado.
12. **Álbum inexistente con botón de vuelta (solo web).**
13. **«Herramientas»: ocultar lo que solo puede usar un admin (solo web, `ToolsPage.tsx:161`).**
14. **Temporizador para dormir (solo web en PC; la APK necesita versión nueva).** No existe en ningún lado.

## Deuda técnica

- `songToTrack` y añadir listas a la radio ya están en un solo sitio (`lib/sourceTracks.ts`, `lib/radioLists.ts`). Quedan copias de `mapSongToTrack`, del modal de compartir y del editor de playlist.
- El menú contextual de canción existe todavía en `PlaylistSongTable` y `AlbumPlayer`, además del nuevo (`components/preview/useItemMenu.tsx`), que puede sustituirlos.
- 13 archivos inyectan interfaz buscando elementos del DOM (`querySelector`, `MutationObserver`). Se rompen al cambiar el marcado.

## Qué se ha probado

- PC, a 1600 × 900: descargar, compartir archivos entre dos listas, quitar, deshacer, puesta al día, paso automático a la canción siguiente, recarga a mitad de canción, servidor caído (simulado), buscador, cola y vuelta a la interfaz actual.
- Móvil, a 375 × 812 en el navegador: descargar, sonar desde el archivo local, buscar, volver a la interfaz actual y toda la gestión de la cola.
- Las órdenes a la radio, en PC y en móvil, se probaron contra un servidor simulado para no tocar la radio real.
- Letras gigantes: canción real con letra por líneas; letra por palabras, frases de una palabra y líneas muy largas, inyectadas en el navegador; pausa y modo radio (servidor simulado).
- Reproductor, panel y listas nuevos a 1000, 1420 y 1920 px, y vuelta a la interfaz actual.
- Estudio de la radio contra un servidor simulado: reproducir, fader, clic en la caja, arrastre al plato, reordenar la cola, añadir y pedir confirmación antes de vaciar; a 820, 1180, 1366 y 1920 px. El interruptor de ocultas solo sale con sesión de admin y no se ha podido ver.
- Móvil nuevo a 375 × 812 y 360 × 640: Inicio, listas, reproductor, radio (servidor simulado) y una partida de Ritmo. El camino de la APK, solo con un reproductor nativo simulado en el navegador.
- Inicio por bloques (álbumes en revelación, «Sigue por donde ibas» y «Esta semana») a 1200, 1420, 1600 y 1920 px y en móvil, con álbumes simulados de 4, 12 y 37 canciones: precintadas, programadas, ocultas, fallo del servidor al descubrir y primera escucha.
- Letra sincronizada tras saltar en la canción: medida contra el audio real a tres velocidades (`lib/lyricSync.ts`). El reproductor nativo de la APK queda fuera.
- Fundido al pausar y reproducir (`lib/audioFade.ts`), en PC, móvil web y radio simulada: pulsaciones seguidas, volumen y cambio de canción a medio fundido. No llega al reproductor nativo de la APK ni a iPhone y iPad, que no dejan tocar el volumen.
- Barra izquierda e isla de la radio, a cámara lenta y midiendo cada paso: nada cambia de línea ni de sitio al abrirse o quitarse.
- **Rejillas al mover los paneles** (muro, temas, cartel, «Sigue por donde ibas» y buscador de la radio): mismas columnas y mismos cortes de línea en los cuatro estados de los paneles. Inicio, de 1300 a 2560 px; Radio, a 1600 y 1920. A mitad del muro la vista no se va de sitio (`useSteadyScroll.ts`).
- **Arrastrar canciones a la cola** (`lib/songDrag.ts`, `components/preview/SongDragLayer.tsx`), en PC a 1600 px: desde playlist, álbum, muro, buscador, estadísticas, radio y reproductor de abajo; soltar en un puesto, al final y sobre «Sonando»; Escape, soltar fuera y perder el foco; cola cerrada (se asoma y se esconde) y abierta (se queda). La radio, con las órdenes interceptadas. Reordenar una playlist propia, forzando el permiso.
- **Pitch de la radio** (`lib/useRadioPitchDraft.ts`): valor leído cada 4 ms tras soltar, con el servidor simulado tardando 350-400 ms, en PC y móvil.
- **Efectos de la letra gigante:** medidos en las 35 canciones con letra (14 % de los carteles con efecto de palabra, 13 % con salida especial) y vistos en Inicio, una playlist y el móvil; 25 saltos seguidos por la canción y vuelta atrás con el interruptor. Sin ver en la radio ni en un teléfono de verdad.
- **Latido de la letra** (`lib/bassHits.ts`, `lib/songHits.ts`): el archivo se analiza una vez en el navegador, así que no depende del volumen. Comparado con la rejilla de Ritmo en 16 canciones y con el audio real en una (desfase de 0-10 ms); en PC y móvil, en silencio y sin poder leer el archivo.
- `tsc` y `npm run build` sin errores.

Sin probar: la APK, abrir la app sin red (el service worker solo funciona en producción) y todo lo que exige sesión iniciada, como las playlists propias y las seguidas.

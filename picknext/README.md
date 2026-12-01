# PickNext

Proyecto independiente para controlar video y audio disponible en páginas web.

## Funciones

- Detecta elementos `video` y `audio`, incluso dentro de marcos.
- Guarda el progreso local por código IMDb (`tt...`) cuando está disponible.
- Reanuda el mismo contenido en otra página que exponga el mismo código.
- Envía Play, Pausa o Reiniciar a todas las pestañas con ese contenido.
- Abre la fuente multimedia en un reproductor nativo de la extensión.
- Usa Remote Playback para compartir en TV cuando el navegador y la fuente lo permiten.
- Guarda películas y series en una biblioteca visual.
- Completa fichas desde el JSON estructurado público de IMDb: imagen, sinopsis, año, duración, géneros, valoración, reparto y dirección.
- Combina esa ficha con el catálogo local de TMDB de PickNext para usar póster, fondo, sinopsis en español, reparto y ambas valoraciones cuando están disponibles.
- Muestra **Continuar viendo** y **Mi lista** tanto en el popup como en la biblioteca completa.
- Permite activar o desactivar desde el popup el AdBlocker independiente, sin integrar su motor dentro de PickNext.
- En fichas de IMDb y TMDB comprueba la disponibilidad real en PlayLatinSRC y muestra **Reproducir en PickNext** sólo cuando existen fuentes.
- Reconoce películas por `/movie/{IMDbId}` y series por `/serial/{IMDbId}`; en TMDB también resuelve automáticamente el ID numérico al código IMDb.
- Abre esas fuentes dentro de una pestaña propia de PickNext, con pantalla completa y guardado de progreso.
- El reproductor de catálogo incluye **Ver en Samsung TV**: captura el video activo, genera HLS H.264/AAC con buffer local y selecciona automáticamente el televisor Samsung detectado por DLNA.
- El selector de transmisión incluye **Volumen de envío** entre 100% y 250%; recuerda el último valor y amplifica el audio antes de enviarlo a Samsung TV, Chromecast o AirPlay.
- Usa el código IMDb como identidad única: elimina duplicados de sesiones, historial y Mi lista, conservando episodios distintos de una serie.
- Sólo detecta contenido multimedia cuando la página o su URL contienen un código IMDb `tt…`; selecciona el video principal por tamaño, duración, reproducción y avance, e ignora clips cortos.
- En cualquier web compatible, el popup ofrece accesos directos a la ficha correspondiente de IMDb y TMDB.
- Todos los accesos **Ver en PickNext** priorizan ahora la fuente PlayLatinSRC derivada del IMDb; la captura y el buffer local quedan únicamente como respaldo cuando el catálogo no tiene fuentes.
- Incluye la lista **Quiero mirarlo**: en fichas de IMDb/TMDB con fecha de estreno aparece **Avisame**, se comprueba PlayLatin cada 30 minutos y se genera una notificación única cuando el IMDb obtiene fuentes.
- Conserva un registro visible de avisos de disponibilidad tanto en el popup como en la biblioteca completa.
- Incluye un botón en la extensión para abrir la biblioteca en una pestaña propia.
- Guarda el segundo exacto, el sitio de origen y el estado de reproducción.
- Muestra una sección **Continuar viendo** con acceso directo al reproductor.
- Para series conserva temporada, episodio, título del capítulo y el último capítulo visto.
- Mantiene una lista de páginas donde funcionó cada título.
- Registra calidad, idioma, dominio, avance alcanzado y última fecha de uso por fuente.
- Incluye PickNext Cast Bridge para transmitir a televisores Samsung mediante DLNA en H.264/AAC 1080p, con HLS y buffer aproximado de 24 segundos.
- Ofrece reproductor normal, modo flotante y pantalla completa con una interfaz oscura y sobria.
- Cuando una página usa una fuente temporal `blob:`, puede capturarla mediante Cast Bridge y abrirla en una pestaña PickNext propia con HLS, sin anuncios y con progreso absoluto guardado por IMDb.
- Conserva las sesiones activas y sus metadatos en el almacenamiento de sesión de Chrome aunque el service worker se suspenda.
- Inicia Cast Bridge automáticamente mediante el host nativo de Chrome `com.cineshield.castbridge`; el lanzador manual queda sólo como respaldo.

La extensión no descarga, descifra ni busca fuentes multimedia. Trabaja únicamente con medios que la página ya expone al navegador.

## Pruebas

```powershell
node tests/validate.mjs
```

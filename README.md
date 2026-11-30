# PickNext Browser Suite

PickNext reúne tu biblioteca, el progreso de películas y series, el reproductor y el envío a TV. AstraBlock es su bloqueador de anuncios opcional y funciona como una extensión independiente.

## Instalación rápida en Chrome

1. Descargá la última versión desde **Releases** y descomprimila.
2. Ejecutá `INSTALAR-PICKNEXT.cmd`.
3. En `chrome://extensions`, activá **Modo de desarrollador**.
4. Pulsá **Cargar descomprimida** y elegí primero la carpeta `picknext`.
5. Repetí el paso anterior con la carpeta `astrablock`.

El instalador abre Chrome y deja ambas carpetas listas para elegir. Los identificadores son estables, por lo que PickNext reconoce AstraBlock sin configuración adicional.

## Compartir en TV

La extensión básica no necesita dependencias. Para habilitar el puente de transmisión local:

1. Instalá [Node.js LTS](https://nodejs.org/) y [.NET 8](https://dotnet.microsoft.com/download/dotnet/8.0).
2. Ejecutá `PREPARAR-TV.cmd`.
3. Mantené la PC y el televisor en la misma red.

## Proyectos incluidos

- `picknext/`: biblioteca, reproductor, progreso, integración con IMDb/TMDB y transmisión.
- `astrablock/`: bloqueo de anuncios, rastreadores y ventanas invasivas por sitio.

## Validación

```powershell
node --check picknext/popup.js
node picknext/tests/validate.mjs
node --check astrablock/background.js
node astrablock/tests/validate.mjs
```

## Privacidad

El progreso y las listas se guardan localmente en Chrome. El puente para TV funciona dentro de la red local.


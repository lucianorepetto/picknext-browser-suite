# PickNext Cast Bridge

Puente local para transmitir desde PickNext a televisores Samsung compatibles con DLNA.

## Funcionamiento

- Recibe exclusivamente una captura iniciada desde la extensión local.
- Convierte el medio a H.264 High Profile y audio AAC estéreo.
- Limita la salida a 1080p con una tasa objetivo de 8 Mbps y un máximo de 10 Mbps.
- Genera HLS en segmentos de dos segundos y conserva aproximadamente 24 segundos de buffer.
- Descubre reproductores DLNA en la red local y prioriza dispositivos Samsung.
- Publica los segmentos sólo en la red local. Las sesiones de ingreso requieren un token de un solo uso solicitado desde `127.0.0.1`.

## Uso normal

El host nativo registrado como `com.cineshield.castbridge` permite que Chrome inicie el puente automáticamente. Sólo hay que reproducir el video y pulsar `TV` o `Ver en PickNext`.

`INICIAR-CINECAST.ps1` permanece disponible únicamente como inicio manual de emergencia.

Windows puede pedir permiso de firewall la primera vez que se transmite a la TV. Debe permitirse únicamente en redes privadas para que la TV pueda leer el stream.

No funciona con contenido protegido mediante DRM ni con páginas que impidan `captureStream()`.

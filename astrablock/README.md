# AstraBlock

Bloqueador Manifest V3 centrado en anuncios, rastreadores, carteles invasivos y ventanas emergentes. Su política de seguridad funcional excluye recursos `media`, videos, audios y controles del reproductor.

## Capas de protección

- Reglas de red para redes publicitarias y rastreadores conocidos.
- Cierre selectivo de pop-ups y pop-unders, con protección reforzada para Repelis y sus servidores.
- Limpieza visual conservadora basada en carteles conocidos y marcos publicitarios.
- Pausa global y excepción por sitio.
- Estadísticas separadas para red, ventanas y carteles.
- Lista local de sitios permitidos; no transmite historial ni datos.

## Desarrollo

Ejecutar las validaciones con:

```powershell
node tests/validate.mjs
```

## Instalación local

1. Abrir `chrome://extensions`.
2. Activar el modo de desarrollador.
3. Elegir **Cargar extensión sin empaquetar**.
4. Seleccionar esta carpeta.

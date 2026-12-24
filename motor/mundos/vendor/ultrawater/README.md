# Ultra Water (copia local parcial)

Copia de https://github.com/Humpalumps/Ultra-Water (commit 30ea65ecb0a66b137aa200d099965634bdd84d51), licencia MIT (ver LICENSE y THIRD_PARTY_NOTICES.md).

- `water/OceanSim.js` y `engine/fullscreen.js`, **sin cambios**: el oleaje FFT de Tessendorf (4 cascadas de 600 / 85 / 12 / 2,1 m a 256², espectro JONSWAP de viento + mar de fondo, espuma por el jacobiano).
- Lo usa `js/mar-oceanico.js` (modo «Mar oceánico» del agua general, `terreno.agua.oceano`). La malla polar centrada en la cámara y el sombreado de pendientes, varianza y espuma de `js/mar-oceanico.js` están adaptados de `src/water/OceanSurface.js` del mismo repositorio.
- No se incluyen las rompientes de orilla (shoreMap), la refracción, la reflexión plana, las cáusticas, la vista submarina, los objetos flotantes ni el postprocesado: dependen de su propio pipeline de render.
- Necesita WebGL2 con `EXT_color_buffer_float` (texturas de coma flotante como destino de render); sin eso el motor usa el agua clásica.

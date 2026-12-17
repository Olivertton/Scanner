# Requisitos, diseño y auditoría

Resumen del trabajo previo a construir la app: un experto en apps de escaneo, un experto en UI/UX y un auditor que cerró el alcance (diciembre de 2026).

## 1. Qué ofrece el mercado

| App | Gratis | De pago |
|---|---|---|
| CamScanner | Escaneo y filtros básicos, **con marca de agua y anuncios** | Quitar marca de agua, OCR, firma, Word (≈ 9,99 $/mes o 59,99 $/año) |
| Adobe Scan | Escaneo, modo tarjeta, OCR limitado; **exige cuenta** | Combinar, exportar a Office, contraseña (≈ 9,99 $/mes) |
| Microsoft Lens | Retirada en 2026; su sustituto (OneDrive) no guarda los escaneos en local | — |
| Genius Scan | Casi todo: multipágina, filtros, OCR | Face ID, contraseña, nube |
| Google Drive / Apple Notas | Gratis, pero atadas a su ecosistema | — |

Quejas habituales de las versiones gratuitas: marca de agua, anuncios que interrumpen, muros de pago engañosos, funciones básicas bloqueadas (combinar, firma), límites y cuenta o nube obligatorias (un problema de privacidad con el DNI).

## 2. Principios de UX

- Flujo: **Inicio → Cámara → Revisión → Exportar**. El recorte y el filtro se aplican solos; editar es opcional.
- DNI anverso + reverso → PDF en **5 toques como máximo**.
- Cámara oscura a pantalla completa; acciones principales en la zona del pulgar (disparador de 76 px, «Listo», pila de miniaturas con contador).
- Modo DNI: marco con proporción ID‑1 (1,586:1) y fuera oscurecido; la píldora pasa de «Anverso» a «Reverso» con vibración.
- Recorte con tiradores de 48 px, lupa ×2,5 por encima del dedo y control con teclado.
- «Deshacer» en lugar de «¿Seguro?». El permiso de cámara se pide al pulsar «Escanear», nunca al arrancar.
- Paleta: primario `#1F6FEB` / `#4C8DFF` (oscuro); fuente del sistema; respeta `prefers-color-scheme` y `prefers-reduced-motion`.

## 3. Decisiones de la auditoría

| Riesgo | Decisión |
|---|---|
| OpenCV.js pesa 8–30 MB y rompe el modo sin conexión | Detección propia y ligera (Sobel + Otsu + relleno de fondo, y umbral de brillo como alternativa) más ajuste manual |
| `ImageCapture` no existe en Safari | Fotograma del vídeo a canvas, más el botón «Cámara del sistema» (`<input capture>`) |
| El filtro B/N destroza la foto del DNI | DNI → **Original** por defecto; Documento → **Mejorado** |
| Safari borra IndexedDB; guardar el DNI es un riesgo | v1 **solo en memoria**; la biblioteca queda para v2 |
| Límite de canvas en iOS (16,7 Mpx) | Lado largo ≤ 3000 px; cada página se guarda como un único JPEG y se procesa bajo demanda |
| Orientación EXIF y GPS | Se aplica la orientación y se recodifica (se elimina el EXIF y el GPS) |
| Marca de agua que se pueda quitar | Se graba en los píxeles antes de codificar |
| `navigator.share` pierde el gesto del usuario | Primero «Crear archivo» y después «Compartir» |

## 4. Criterios de aceptación (v1)

- **DNI**: PDF A4 de 595,28 × 841,89 pt; cada cara mide 242,65 × 153,01 pt (85,6 × 53,98 mm), centrada.
- **PDF** válido según `qpdf --check`, sin `/Info` ni metadatos.
- **Detección**: esquinas a menos del 2 % de la diagonal en fotos de folio sobre mesa oscura; en torno a 35 ms con 512 px.
- **Privacidad**: cero peticiones a terceros (CSP `default-src 'self'`, sin CDN ni analíticas).
- **Sin conexión**: tras una visita, la app carga en modo avión.

### Resultado de las pruebas automáticas (Chrome headless, cámara simulada)

- Detección: 10/10 fotos sintéticas con un error de 0,4–0,5 % de la diagonal (unos 35 ms cada una).
- DNI: el PDF coloca las caras a 242,65 × 153,01 pt, con la marca de agua grabada.
- `qpdf --check` sin errores en el PDF A4, el ajustado y el del DNI.
- Sin conexión: carga correcta. Peticiones externas: ninguna. Errores de consola: ninguno.

## 5. v2

Captura automática, biblioteca en IndexedDB, quitar sombras avanzado, OCR, firma, PDF con contraseña, linterna, reordenar arrastrando, procesado en Web Worker y ráfaga.

# Scanner

Escáner de documentos para el móvil, gratis y privado. Es una web app (PWA) que funciona en el navegador y se puede instalar en la pantalla de inicio.

- **Varias páginas en un PDF**: haz una foto, luego otra, y otra… todas van al mismo documento.
- **Modo DNI / tarjeta**: anverso y reverso en una sola hoja A4, **a tamaño real** (85,6 × 54 mm). Imprime al 100 %.
- **Recorte automático** del documento y corrección de perspectiva, con ajuste manual de esquinas y lupa.
- **Filtros**: Mejorado (quita sombras y blanquea el papel), Original, Grises y B/N.
- **Marca de agua opcional** («Copia para … · fecha»), grabada en la imagen para que no se pueda quitar. Recomendable al enviar el DNI.
- **Exporta** a PDF (A4 o ajustado) o JPG, y lo comparte o lo guarda.
- **Sin anuncios, sin marcas de agua, sin cuenta, sin límites.**
- **Nada sale del dispositivo**: no hay servidor, ni analíticas, ni librerías externas. La CSP bloquea cualquier conexión a terceros. Las fotos viven solo en memoria y se borran al cerrar.
- Funciona **sin conexión** después de la primera visita.

## Uso

1. Abre la web (por HTTPS: GitHub Pages ya lo da) y, si quieres, «Añadir a pantalla de inicio».
2. Elige **Documento**, **DNI o tarjeta** o **Importar fotos**.
3. Revisa las páginas: recorta, cambia el filtro, gira, borra (con «Deshacer») o reordénalas.
4. **Exportar** → **Crear archivo** → **Compartir** o **Guardar**.

Si el navegador no deja usar la cámara dentro de la web, el botón de la cámara (arriba a la derecha) abre la **cámara del sistema**, y también se puede elegir de la galería.

## Publicar con GitHub Pages

Settings → Pages → *Deploy from a branch* → `main` / `(root)`. La app quedará en `https://<usuario>.github.io/Scanner/`.

## Estructura

| Archivo | Qué hace |
|---|---|
| `index.html` | Pantallas, iconos SVG y CSP |
| `styles.css` | Diseño (claro/oscuro automático) |
| `js/app.js` | Flujo: cámara, revisión, recorte, filtros, exportar |
| `js/imaging.js` | Detección de bordes, perspectiva, filtros, marca de agua |
| `js/pdf.js` | Generador de PDF propio (JPEG incrustado, sin metadatos) |
| `sw.js` | Modo sin conexión (solo cachea el código, nunca tus fotos) |

No hay que compilar nada ni instalar dependencias. Para probar en local: `python3 -m http.server` y abrir `http://localhost:8000`.

## Hoja de ruta (v2)

Captura automática al estabilizar, biblioteca de documentos guardada (IndexedDB), OCR (Tesseract.js bajo demanda), firma, PDF con contraseña, linterna, reordenar arrastrando.

Los requisitos, el diseño y la auditoría están en [`docs/REQUISITOS.md`](docs/REQUISITOS.md).

# Scanner

Escáner de documentos para el móvil (PWA). Sin dependencias ni compilación. Requisitos y decisiones en `docs/REQUISITOS.md`.

## Criterios
- Privacidad: nada sale del dispositivo, sin librerías externas; las fotos solo en memoria. No relajar la CSP de `index.html`.
- DNI a tamaño real (85,6 x 54 mm); el PDF va sin metadatos.

## Dónde está cada cosa
| Tema | Archivo |
|---|---|
| Pantallas, iconos, CSP | `index.html` |
| Estilos | `styles.css` |
| Cámara, revisión, recorte, exportar | `js/app.js` |
| Bordes, perspectiva, filtros, marca de agua | `js/imaging.js` |
| Generación del PDF | `js/pdf.js` |
| Sin conexión | `sw.js` |

## Al cambiar código
- Sube `VERSION` en `sw.js`; los archivos nuevos van en `ASSETS`.
- Probar en local: `python3 -m http.server`.

// Generador de PDF mínimo (PDF 1.4) que incrusta JPEG directamente (DCTDecode).
// Sin dependencias y sin metadatos (/Info) para no filtrar datos personales.

export const PT_PER_MM = 72 / 25.4;
export const A4 = { w: 595.28, h: 841.89 };

const enc = new TextEncoder();
const num = v => (Math.round(v * 100) / 100).toString();

// sheets: [{ w, h, bg?: [r,g,b], images: [{ bytes: Uint8Array, pxW, pxH, x, y, dw, dh }] }]
// Coordenadas en puntos, origen abajo-izquierda (convención PDF).
export function buildPdf(sheets) {
  const chunks = [];
  const offsets = [];
  let pos = 0;
  const write = data => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    pos += bytes.length;
  };

  // Reservamos números de objeto: 1 catálogo, 2 árbol de páginas, luego por hoja: página, contenido, imágenes.
  let next = 3;
  const plan = sheets.map(sheet => {
    const pageId = next++;
    const contentId = next++;
    const imageIds = sheet.images.map(() => next++);
    return { sheet, pageId, contentId, imageIds };
  });
  const total = next - 1;

  const obj = (id, body) => {
    offsets[id] = pos;
    write(`${id} 0 obj\n`);
    if (typeof body === 'function') body(); else write(body);
    write('\nendobj\n');
  };

  write('%PDF-1.4\n');
  write(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));

  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${plan.map(p => `${p.pageId} 0 R`).join(' ')}] /Count ${plan.length} >>`);

  for (const { sheet, pageId, contentId, imageIds } of plan) {
    const xobj = imageIds.map((id, i) => `/Im${i} ${id} 0 R`).join(' ');
    obj(pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(sheet.w)} ${num(sheet.h)}] ` +
      `/Resources << /XObject << ${xobj} >> >> /Contents ${contentId} 0 R >>`);

    const bg = sheet.bg ? [`${sheet.bg.map(v => num(v / 255)).join(' ')} rg 0 0 ${num(sheet.w)} ${num(sheet.h)} re f`] : [];
    const ops = bg.concat(sheet.images.map((im, i) =>
      `q ${num(im.dw)} 0 0 ${num(im.dh)} ${num(im.x)} ${num(im.y)} cm /Im${i} Do Q`)).join('\n');
    const content = enc.encode(ops);
    obj(contentId, () => {
      write(`<< /Length ${content.length} >>\nstream\n`);
      write(content);
      write('\nendstream');
    });

    sheet.images.forEach((im, i) => {
      obj(imageIds[i], () => {
        write(`<< /Type /XObject /Subtype /Image /Width ${im.pxW} /Height ${im.pxH} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
        write(im.bytes);
        write('\nendstream');
      });
    });
  }

  const xrefPos = pos;
  let xref = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= total; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  write(xref);
  write(`trailer\n<< /Size ${total + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  return new Blob(chunks, { type: 'application/pdf' });
}

// Coloca una imagen ajustada (contain) y centrada en una página con margen.
export function fitInto(pxW, pxH, pageW, pageH, margin = 0) {
  const aw = pageW - 2 * margin, ah = pageH - 2 * margin;
  const s = Math.min(aw / pxW, ah / pxH);
  const dw = pxW * s, dh = pxH * s;
  return { x: (pageW - dw) / 2, y: (pageH - dh) / 2, dw, dh };
}

// Hoja A4 con 1 o 2 tarjetas ID-1 a tamaño real (85,6 × 53,98 mm), centradas.
export function idSheetLayout(cards) {
  const CW = 85.6 * PT_PER_MM, CH = 53.98 * PT_PER_MM; // 242.65 × 153.01 pt
  const top = 170, gap = 40;
  let yTop = top;
  return cards.map(c => {
    const portrait = c.pxH > c.pxW;
    const dw = portrait ? CH : CW, dh = portrait ? CW : CH;
    const place = { x: (A4.w - dw) / 2, y: A4.h - yTop - dh, dw, dh };
    yTop += dh + gap;
    return place;
  });
}

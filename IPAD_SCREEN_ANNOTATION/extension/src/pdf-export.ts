import {
  BoardTheme,
  StrokeEngine,
  ViewportRect,
  renderStrokeEngine,
} from '@inkbridge/shared';
import { ImageCache } from './image-cache';

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] ?? '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function drawPageBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  theme: BoardTheme
): void {
  ctx.fillStyle = theme === 'dark' ? '#0f172a' : '#ffffff';
  ctx.fillRect(0, 0, width, height);

  if (theme === 'grid') {
    const step = 24 * dpr;
    ctx.fillStyle = '#cbd5e1';
    for (let x = step; x < width; x += step) {
      for (let y = step; y < height; y += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.2 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export function renderSinglePageDataUrl(
  engine: StrokeEngine,
  pageId: string,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  imageCache: ImageCache,
  mime: 'image/png' | 'image/jpeg' = 'image/png'
): { dataUrl: string; pxWidth: number; pxHeight: number } {
  const pxWidth = Math.max(200, Math.round(cssWidth * dpr));
  const pxHeight = Math.max(200, Math.round(cssHeight * dpr));

  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d')!;

  drawPageBackground(ctx, pxWidth, pxHeight, dpr, engine.getBoardTheme());

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const frame: ViewportRect = { x: 0, y: 0, width: cssWidth, height: cssHeight };
  renderStrokeEngine(ctx, engine, frame, Date.now(), {
    pageId,
    resolveImage: (item) => imageCache.resolve(item, () => {}),
  });
  ctx.restore();

  const dataUrl =
    mime === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 0.92) : canvas.toDataURL('image/png');
  return { dataUrl, pxWidth, pxHeight };
}

/**
 * Builds a valid multi-page PDF containing every page in the StrokeEngine.
 */
export function buildMultiPagePdfBlob(
  engine: StrokeEngine,
  cssWidth: number,
  cssHeight: number,
  imageCache: ImageCache
): Blob {
  const pages = engine.getPages();
  const encoder = new TextEncoder();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  // Use landscape/portrait point dimensions matching canvas aspect ratio (base width 792pt)
  const ptWidth = 792;
  const ptHeight = Math.round((ptWidth * cssHeight) / Math.max(1, cssWidth));

  const parts: Uint8Array[] = [];
  let byteLen = 0;
  const pushBytes = (bytes: Uint8Array) => {
    parts.push(bytes);
    byteLen += bytes.length;
  };
  const pushText = (text: string) => pushBytes(encoder.encode(text));

  pushText('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const offsets: number[] = [0]; // 1-based object numbers
  const beginObj = (objNum: number) => {
    offsets[objNum] = byteLen;
    pushText(`${objNum} 0 obj\n`);
  };
  const endObj = () => pushText('\nendobj\n');

  // Object 1: Catalog, Object 2: Pages
  // Each page uses 3 objects: Page (3 + i*3), Contents (4 + i*3), Image (5 + i*3)
  const pageObjIds = pages.map((_, i) => 3 + i * 3);

  beginObj(1);
  pushText('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  pushText(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  endObj();

  pages.forEach((page, i) => {
    const pageIdNum = 3 + i * 3;
    const contentIdNum = 4 + i * 3;
    const imageIdNum = 5 + i * 3;

    const { dataUrl, pxWidth, pxHeight } = renderSinglePageDataUrl(
      engine,
      page.id,
      cssWidth,
      cssHeight,
      dpr,
      imageCache,
      'image/jpeg'
    );
    const jpegBytes = dataUrlToUint8Array(dataUrl);
    const contentStream = `q ${ptWidth} 0 0 ${ptHeight} 0 0 cm /Im0 Do Q`;

    beginObj(pageIdNum);
    pushText(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptWidth} ${ptHeight}] /Resources << /XObject << /Im0 ${imageIdNum} 0 R >> >> /Contents ${contentIdNum} 0 R >>`
    );
    endObj();

    beginObj(contentIdNum);
    pushText(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);
    endObj();

    beginObj(imageIdNum);
    pushText(
      `<< /Type /XObject /Subtype /Image /Width ${pxWidth} /Height ${pxHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushText('\nendstream');
    endObj();
  });

  const xrefStart = byteLen;
  const totalObjects = offsets.length;
  pushText(`xref\n0 ${totalObjects}\n`);
  pushText('0000000000 65535 f \n');
  for (let id = 1; id < totalObjects; id++) {
    pushText(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushText(
    `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );

  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}

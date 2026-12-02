/**
 * Removes light/white paper background from a signature image (Blob or URL)
 * while preserving original ink strokes, color, proportions, and aspect ratio.
 */
export async function processTransparentSignature(
  source: string | Blob,
): Promise<{ dataUrl: string; blob: Blob; width: number; height: number } | null> {
  try {
    let imgSrc: string;
    let revokeAfter = false;

    if (source instanceof Blob) {
      imgSrc = URL.createObjectURL(source);
      revokeAfter = true;
    } else if (source.startsWith('data:')) {
      imgSrc = source;
    } else {
      const res = await fetch(source);
      if (!res.ok) return null;
      const blob = await res.blob();
      imgSrc = URL.createObjectURL(blob);
      revokeAfter = true;
    }

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load signature image'));
        el.src = imgSrc;
      });

      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (w === 0 || h === 0) return null;

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      let minX = w;
      let minY = h;
      let maxX = 0;
      let maxY = 0;

      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          const a = data[i + 3]!;
          if (a === 0) continue;

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const sat = maxC - minC;

          // Strip white / light-grey paper background while preserving colored or dark ink
          if (lum > 225 && sat < 35) {
            data[i + 3] = 0;
          } else if (lum > 195 && sat < 35) {
            const factor = (225 - lum) / 30;
            data[i + 3] = Math.round(a * Math.max(0, Math.min(1, factor)));
          }

          if (data[i + 3]! > 10) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }

      ctx.putImageData(imageData, 0, 0);

      // Trim excess transparent border (keep 4px padding)
      const pad = 4;
      const cropX = maxX >= minX ? Math.max(0, minX - pad) : 0;
      const cropY = maxY >= minY ? Math.max(0, minY - pad) : 0;
      const cropW = maxX >= minX ? Math.min(w - cropX, maxX - minX + 1 + pad * 2) : w;
      const cropH = maxY >= minY ? Math.min(h - cropY, maxY - minY + 1 + pad * 2) : h;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = cropW;
      outCanvas.height = cropH;
      const outCtx = outCanvas.getContext('2d');
      if (!outCtx) return null;

      outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

      const dataUrl = outCanvas.toDataURL('image/png');
      const outBlob = await new Promise<Blob | null>((resolve) =>
        outCanvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (!outBlob) return null;

      return { dataUrl, blob: outBlob, width: cropW, height: cropH };
    } finally {
      if (revokeAfter) URL.revokeObjectURL(imgSrc);
    }
  } catch {
    return null;
  }
}

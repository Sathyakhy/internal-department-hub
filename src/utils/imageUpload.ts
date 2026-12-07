export interface OptimizeImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  preserveTransparency?: boolean;
  squareCoverCrop?: boolean;
  trimBorder?: boolean;
}

function isNearWhiteOrTransparent(r: number, g: number, b: number, a: number): boolean {
  if (a <= 24) return true;
  return r >= 244 && g >= 244 && b >= 244;
}

/**
 * Detects uniform white or transparent padding margins around an image,
 * trims them safely, and renders a tight 1:1 square cover crop (top-biased for portraits)
 * so no white borders or letterboxing appear inside avatar/org-chart frames.
 */
export function renderFittedSquarePortrait(
  img: HTMLImageElement,
  targetSize = 0,
  options: {
    trimBorder?: boolean;
    quality?: number;
    outputMime?: 'image/jpeg' | 'image/png' | 'image/webp';
    skipIfAlreadyCleanSquare?: boolean;
  } = {}
): string | null {
  const {
    trimBorder = true,
    quality = 0.94,
    outputMime = 'image/webp',
    skipIfAlreadyCleanSquare = false,
  } = options;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (srcW <= 0 || srcH <= 0) return null;

  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;
  let borderTrimmed = false;

  if (trimBorder) {
    try {
      // Sample on a manageable offscreen canvas (max 256px) for fast border detection
      const probeScale = Math.min(1, 256 / Math.max(srcW, srcH));
      const pw = Math.max(1, Math.round(srcW * probeScale));
      const ph = Math.max(1, Math.round(srcH * probeScale));
      const probeCanvas = document.createElement('canvas');
      probeCanvas.width = pw;
      probeCanvas.height = ph;
      const pCtx = probeCanvas.getContext('2d', { willReadFrequently: true });
      if (pCtx) {
        pCtx.drawImage(img, 0, 0, pw, ph);
        const { data } = pCtx.getImageData(0, 0, pw, ph);

        const rowIsBlank = (y: number): boolean => {
          let blankCount = 0;
          const rowOffset = y * pw * 4;
          for (let x = 0; x < pw; x++) {
            const idx = rowOffset + x * 4;
            if (isNearWhiteOrTransparent(data[idx], data[idx + 1], data[idx + 2], data[idx + 3])) {
              blankCount++;
            }
          }
          return blankCount / pw >= 0.985;
        };

        const colIsBlank = (x: number, yStart: number, yEnd: number): boolean => {
          const span = Math.max(1, yEnd - yStart + 1);
          let blankCount = 0;
          for (let y = yStart; y <= yEnd; y++) {
            const idx = (y * pw + x) * 4;
            if (isNearWhiteOrTransparent(data[idx], data[idx + 1], data[idx + 2], data[idx + 3])) {
              blankCount++;
            }
          }
          return blankCount / span >= 0.985;
        };

        let top = 0;
        let bottom = ph - 1;
        while (top < bottom && rowIsBlank(top)) top++;
        while (bottom > top && rowIsBlank(bottom)) bottom--;

        let left = 0;
        let right = pw - 1;
        while (left < right && colIsBlank(left, top, bottom)) left++;
        while (right > left && colIsBlank(right, top, bottom)) right--;

        const hasSideOrBottomPadding = left > 0 || right < pw - 1 || bottom < ph - 1;
        if (!hasSideOrBottomPadding && top > 0) {
          // For studio portraits on a white backdrop (subject touches left/right/bottom),
          // keep up to 4% top headroom while trimming excess empty space above.
          const headroom = Math.round(ph * 0.04);
          top = Math.max(0, top - headroom);
        }

        const trimmedW = right - left + 1;
        const trimmedH = bottom - top + 1;
        if (trimmedW >= pw * 0.25 && trimmedH >= ph * 0.25 && (left > 0 || right < pw - 1 || top > 0 || bottom < ph - 1)) {
          cropX = Math.floor(left / probeScale);
          cropY = Math.floor(top / probeScale);
          cropW = Math.min(srcW - cropX, Math.ceil(trimmedW / probeScale));
          cropH = Math.min(srcH - cropY, Math.ceil(trimmedH / probeScale));
          borderTrimmed = true;
        }
      }
    } catch {
      // Cross-origin tainted canvas: skip pixel inspection and still perform 1:1 cover crop
    }
  }

  // Compute 1:1 square cover crop from trimmed bounds (top-biased for tall portraits)
  const side = Math.min(cropW, cropH);
  if (side <= 0) return null;

  const cap = targetSize > 0 ? targetSize : 2400;
  if (
    skipIfAlreadyCleanSquare &&
    !borderTrimmed &&
    Math.abs(srcW - srcH) <= 2 &&
    side <= cap
  ) {
    return null;
  }

  const sx = cropW > side ? cropX + (cropW - side) / 2 : cropX;
  const sy = cropH > side ? cropY + (cropH - side) * 0.12 : cropY;

  const outSize = Math.max(1, Math.min(cap, Math.round(side)));
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outSize;
  outCanvas.height = outSize;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.fillStyle = '#e2e8f0';
  outCtx.fillRect(0, 0, outSize, outSize);
  outCtx.drawImage(img, sx, sy, side, side, 0, 0, outSize, outSize);

  try {
    const encoded = outCanvas.toDataURL(outputMime, quality);
    if (outputMime === 'image/webp' && !encoded.startsWith('data:image/webp')) {
      return outCanvas.toDataURL('image/jpeg', quality);
    }
    return encoded;
  } catch {
    return null;
  }
}

const fittedPortraitCache = new Map<string, string>();

/**
 * Loads an avatar URL and returns a tight 1:1 border-trimmed data URL
 * preserving original portrait resolution (up to 2400px) with WebP optimization,
 * or returns the original data URL untouched if already clean and square.
 */
export async function fitPortraitUrlToSquare(
  avatarUrl: string,
  targetSize = 0
): Promise<string> {
  if (!avatarUrl || typeof document === 'undefined') return avatarUrl;
  const cacheKey = `${targetSize}:${avatarUrl}`;
  const cached = fittedPortraitCache.get(cacheKey);
  if (cached) return cached;

  const isDataUrl = avatarUrl.startsWith('data:');
  if (avatarUrl.startsWith('data:image/svg+xml')) {
    return avatarUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    if (!isDataUrl) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      const fitted = renderFittedSquarePortrait(img, targetSize, {
        trimBorder: true,
        quality: 0.95,
        outputMime: 'image/webp',
        skipIfAlreadyCleanSquare: isDataUrl,
      });
      if (fitted) {
        fittedPortraitCache.set(cacheKey, fitted);
        resolve(fitted);
      } else {
        fittedPortraitCache.set(cacheKey, avatarUrl);
        resolve(avatarUrl);
      }
    };
    img.onerror = () => resolve(avatarUrl);
    img.src = avatarUrl;
  });
}

export async function readAndOptimizeImage(
  file: File,
  options: OptimizeImageOptions = {}
): Promise<string> {
  const {
    maxWidth = 2400,
    maxHeight = 2400,
    quality = 0.94,
    preserveTransparency = false,
    squareCoverCrop = false,
    trimBorder = false,
  } = options;

  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed to read image file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  // Preserve SVG vector logos directly
  if (file.type === 'image/svg+xml') {
    return rawDataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (squareCoverCrop) {
        const fitted = renderFittedSquarePortrait(img, Math.min(maxWidth, maxHeight), {
          trimBorder,
          quality,
          outputMime: preserveTransparency ? 'image/png' : 'image/webp',
          skipIfAlreadyCleanSquare: true,
        });
        if (fitted) {
          resolve(fitted.length < rawDataUrl.length || trimBorder || Math.abs(img.width - img.height) > 2 ? fitted : rawDataUrl);
          return;
        }
        resolve(rawDataUrl);
        return;
      }

      let { width, height } = img;
      if (width <= 0 || height <= 0) {
        resolve(rawDataUrl);
        return;
      }

      const scale = Math.min(1, maxWidth / width, maxHeight / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));

      if (scale === 1 && rawDataUrl.length < 350_000) {
        resolve(rawDataUrl);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);

      const usePng = preserveTransparency || file.type === 'image/png';
      const outputMime = usePng ? 'image/png' : 'image/webp';
      try {
        let result = canvas.toDataURL(outputMime, quality);
        if (outputMime === 'image/webp' && !result.startsWith('data:image/webp')) {
          result = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(result.length > 0 && result.length < rawDataUrl.length ? result : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export async function optimizeDataUrlImage(
  dataUrl: string,
  options: OptimizeImageOptions & { outputMime?: 'image/jpeg' | 'image/webp' | 'image/png' } = {}
): Promise<string> {
  if (typeof document === 'undefined' || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  if (dataUrl.startsWith('data:image/svg+xml')) {
    return dataUrl;
  }
  const {
    maxWidth = 640,
    maxHeight = 640,
    quality = 0.78,
    preserveTransparency = false,
    outputMime,
  } = options;

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      if (width <= 0 || height <= 0) {
        resolve(dataUrl);
        return;
      }
      const scale = Math.min(1, maxWidth / width, maxHeight / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      const targetMime =
        outputMime ?? (preserveTransparency ? 'image/webp' : 'image/jpeg');
      try {
        const compressed = canvas.toDataURL(targetMime, quality);
        resolve(compressed.length > 0 && compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}


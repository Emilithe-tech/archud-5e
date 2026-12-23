/**
 * Portraits and tokens are often a figure on a transparent background with lots of padding, so they look small or
 * off-centre in the HUD's frames. Measure each picture's opaque area once and crop the <img> to it with
 * object-view-box, so object-fit: cover fills the frame with the figure. Pictures without transparency are left alone.
 */
const SELECTOR = ".ah-art > img, .ah-aimg, .ah-pimg img, .ah-minhero img, .ah-cart, .pt-pcard .pic, .ex-card .pic";
const ALPHA = 24;
const SAMPLE = 160;
const PAD = 0.02;
const boxes = new Map();

const supported = () => Boolean(globalThis.CSS?.supports?.("object-view-box", "inset(0px)"));

/** The opaque area as insets in percent ({top, right, bottom, left}), or null when there's nothing to trim. */
export function opaqueInsets(data, width, height, alpha = ALPHA) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= alpha) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const left = Math.max(0, minX / width - PAD), top = Math.max(0, minY / height - PAD);
  const right = Math.max(0, 1 - (maxX + 1) / width - PAD), bottom = Math.max(0, 1 - (maxY + 1) / height - PAD);
  if (left + right < 0.04 && top + bottom < 0.04) return null;
  const pct = value => Math.round(value * 1000) / 10;
  return { top: pct(top), right: pct(right), bottom: pct(bottom), left: pct(left) };
}

function measure(src) {
  if (boxes.has(src)) return boxes.get(src);
  const promise = new Promise(resolve => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onerror = () => resolve(null);
    image.onload = () => {
      try {
        const scale = Math.min(1, SAMPLE / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale));
        const height = Math.max(1, Math.round(image.naturalHeight * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0, width, height);
        const box = opaqueInsets(context.getImageData(0, 0, width, height).data, width, height);
        resolve(box && { ...box, ratio: image.naturalHeight / Math.max(1, image.naturalWidth) });
      } catch {
        resolve(null); // a cross-origin picture without CORS can't be read; leave it as it is
      }
    };
    image.src = src;
  });
  boxes.set(src, promise);
  return promise;
}

/**
 * A tall figure in a picture marked data-trim="upper" keeps its upper part, head to waist, instead of shrinking the
 * whole body into the frame.
 */
export function upperInsets(box, ratio, keep = 0.58) {
  if (!box) return box;
  const width = (100 - box.left - box.right) / 100, height = (100 - box.top - box.bottom) / 100 * (ratio || 1);
  if (!width || height / width < 1.3) return box;
  const bottom = Math.round((100 - box.top - (100 - box.top - box.bottom) * keep) * 10) / 10;
  return { ...box, bottom };
}

function apply(img, box) {
  if (!box || !img.isConnected) return;
  if (img.dataset.trim === "upper") box = upperInsets(box, box.ratio);
  img.style.objectViewBox = `inset(${box.top}% ${box.right}% ${box.bottom}% ${box.left}%)`;
  img.dataset.trimmed = "1";
}

/** Crop every portrait under root to its figure. Safe to call after each render. */
export function trimPortraits(root) {
  if (!root || !supported()) return;
  for (const img of root.querySelectorAll(SELECTOR)) {
    const src = img.currentSrc || img.getAttribute("src");
    if (!src || img.dataset.trimmed || src.startsWith("data:image/svg")) continue;
    measure(src).then(box => apply(img, box));
  }
}

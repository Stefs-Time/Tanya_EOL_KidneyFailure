'use strict';

const sharp = require('sharp');

const MAX_EDGE = 1800;

/**
 * Re-encodes an uploaded image as WebP. Decoding with sharp both validates
 * that the file really is an image and strips all metadata (including GPS
 * location from phone photos). EXIF orientation is applied first.
 */
async function processUpload(buffer) {
  let image;
  try {
    image = sharp(buffer, { limitInputPixels: 50_000_000, failOn: 'error' });
    const meta = await image.metadata();
    if (!['jpeg', 'png', 'webp', 'heif', 'gif', 'avif', 'tiff'].includes(meta.format)) {
      throw new Error('unsupported');
    }
  } catch {
    const err = new Error('That file isn’t a supported image. Please upload a JPG, PNG, WebP or HEIC photo.');
    err.status = 422;
    throw err;
  }
  const { data, info } = await image
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, mimeType: 'image/webp' };
}

module.exports = { processUpload };

import { randomUUID } from 'node:crypto';
import { MAX_LENS_IMAGE, lensURL } from '../shared/lens';

const MAX_TEXT = 2048;

// The type comes from the bytes, not from what the renderer says.
function imageType(bytes: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x42, 0x4d)) return 'image/bmp';
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

// A pasted image from a renderer: non-empty, at most 20 MB, and a real
// PNG, JPEG, GIF, BMP or WebP by its bytes.
export function checkImage(image: unknown) {
  if (!(image instanceof Uint8Array) || image.byteLength === 0)
    throw new Error('Paste an image to search.');
  if (image.byteLength > MAX_LENS_IMAGE)
    throw new Error('That image is larger than 20 MB.');
  const type = imageType(image);
  if (!type) throw new Error('That file is not an image Lens can read.');
  return { image, type };
}

// One navigation that posts the image to Lens.
export function lensUpload(input: unknown, text: unknown) {
  const { image, type } = checkImage(input);
  if (typeof text !== 'string' || text.length > MAX_TEXT)
    throw new Error('Invalid search text.');
  const boundary = `----DriftLens${randomUUID()}`;
  const parts = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="encoded_image"; filename="image.${type.slice(6)}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    Buffer.from(image.buffer, image.byteOffset, image.byteLength),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ];
  return {
    url: lensURL(text),
    options: {
      postData: parts.map((bytes) => ({ type: 'rawData' as const, bytes })),
      extraHeaders: `Content-Type: multipart/form-data; boundary=${boundary}`,
    },
  };
}

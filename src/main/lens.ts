import { randomUUID } from 'node:crypto';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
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

// One navigation to Lens's upload form, as Chrome's "Search with Google Lens"
// sends it; Lens answers with a 303 to the results page. `q` makes it a
// multisearch (image plus words).
export function lensUpload(image: unknown, text: unknown) {
  if (!(image instanceof Uint8Array) || image.byteLength === 0)
    throw new Error('Paste an image to search.');
  if (image.byteLength > MAX_IMAGE_BYTES)
    throw new Error('That image is larger than 20 MB.');
  const type = imageType(image);
  if (!type) throw new Error('That file is not an image Lens can read.');
  if (typeof text !== 'string' || text.length > MAX_TEXT)
    throw new Error('Invalid search text.');
  const params = new URLSearchParams({
    ep: 'ccm',
    re: 'dcsp',
    s: '4',
    st: String(Date.now()),
  });
  if (text.trim()) params.set('q', text.trim());
  const boundary = `----DriftLens${randomUUID()}`;
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="encoded_image"; filename="image.${type.slice(6)}"\r\nContent-Type: ${type}\r\n\r\n`,
    ),
    image,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    url: `https://lens.google.com/v3/upload?${params}`,
    options: {
      postData: [{ type: 'rawData' as const, bytes: body }],
      extraHeaders: `Content-Type: multipart/form-data; boundary=${boundary}`,
    },
  };
}

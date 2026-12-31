import { it, expect } from 'vitest';
import { lensUpload } from '../src/main/lens';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
it('builds a Lens upload only for real images within the size cap', () => {
  const { url, options } = lensUpload(png, ' red shoes ');
  const parsed = new URL(url);
  expect(parsed.origin + parsed.pathname).toBe(
    'https://lens.google.com/v3/upload',
  );
  expect(parsed.searchParams.get('q')).toBe('red shoes');
  expect(options.postData[1].bytes.buffer).toBe(png.buffer);
  const body = Buffer.concat(options.postData.map((p) => p.bytes)).toString(
    'latin1',
  );
  expect(body).toContain('name="encoded_image"; filename="image.png"');
  expect(body).toContain('Content-Type: image/png');
  expect(options.extraHeaders).toMatch(/boundary=----DriftLens/);
  expect(new URL(lensUpload(png, '').url).searchParams.has('q')).toBe(false);
  for (const [image, text] of [
    ['not bytes', ''],
    [new Uint8Array(), ''],
    [new Uint8Array([0x3c, 0x73, 0x76, 0x67]), ''], // <svg
    [new Uint8Array(20 * 1024 * 1024 + 1).fill(0x89, 0, 1), ''],
    [png, 5],
    [png, 'x'.repeat(2049)],
  ])
    expect(() => lensUpload(image, text)).toThrow();
});

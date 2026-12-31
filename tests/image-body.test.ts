import { expect, it, vi } from 'vitest';
import { readImageBody } from '../src/main/image-body';

it('accepts a complete image at the byte limit and ignores errors', async () => {
  expect(await readImageBody(new Response('icon'), 4)).toEqual(
    Buffer.from('icon'),
  );
  expect(
    await readImageBody(new Response('bad', { status: 404 }), 4),
  ).toBeNull();
});
it('cancels a chunked image that grows past the limit', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({
    pull(controller) {
      controller.enqueue(new Uint8Array(3));
    },
    cancel,
  });
  expect(await readImageBody(new Response(body), 4)).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});

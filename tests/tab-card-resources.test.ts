import { expect, it, vi } from 'vitest';
import { readSnapshot } from '../src/main/tab-card';

const display = vi.hoisted(() => vi.fn(() => ({ scaleFactor: 1 })));
vi.mock('electron', () => ({ screen: { getDisplayMatching: display } }));

function fixture(imageWidth = 1800) {
  const image = {
    isEmpty: () => false,
    getSize: () => ({ width: imageWidth }),
    resize: vi.fn().mockReturnThis(),
    toJPEG: vi.fn(() => Buffer.from('image')),
  };
  const capturePage = vi.fn().mockResolvedValue(image);
  const page = { capturePage } as unknown as Electron.WebContents;
  const owner = {
    isDestroyed: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1800, height: 900 }),
  } as unknown as Electron.BrowserWindow;
  return { page, image, capturePage, owner };
}

it('only reads back the visible part of a tall Balance preview at display density', async () => {
  const { page, image, capturePage, owner } = fixture();
  display.mockReturnValueOnce({ scaleFactor: 1.25 });
  await expect(
    readSnapshot(page, { x: 500, y: 20, width: 640, height: 900 }, owner),
  ).resolves.toContain('data:image/jpeg');
  expect(capturePage).toHaveBeenCalledWith(
    { x: 0, y: 0, width: 640, height: 360 },
    { stayHidden: true },
  );
  expect(image.resize).toHaveBeenCalledWith({ width: 360, quality: 'good' });
});

it('centers a wide crop in page coordinates and avoids upscaling small previews', async () => {
  const { page, image, capturePage } = fixture(256);
  await readSnapshot(page, { x: 80, y: 20, width: 640, height: 144 });
  expect(capturePage).toHaveBeenCalledWith(
    { x: 192, y: 0, width: 256, height: 144 },
    { stayHidden: true },
  );
  expect(image.resize).not.toHaveBeenCalled();
  expect(image.toJPEG).toHaveBeenCalledTimes(1);
});

it('preserves full-frame double-density Appearance thumbnails', async () => {
  const { page, image, capturePage } = fixture();
  await readSnapshot(page);
  expect(capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true });
  expect(image.resize).toHaveBeenCalledWith({ width: 576, quality: 'good' });
});

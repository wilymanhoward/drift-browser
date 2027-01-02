import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

test('wheel zoom, pinch and history swipes respect page scrolling', async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
    env: env as Record<string, string>,
  });
  try {
    const chrome = await chromeWindow(app);
    const site = 'https://gestures.test/';
    await app.context().route(site + '**', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><body style="height:300vh"><div id="strip" style="width:250px;overflow:auto"><div style="width:900px;height:100px">Carousel</div></div></body>',
      }),
    );
    for (const url of [site + 'one', site + 'two'])
      await chrome.evaluate((url) => window.drift.navigate(url), url);
    const page = app.windows().find((p) => p.url() === site + 'two')!;
    const zoom = () =>
      chrome.evaluate(async () => (await window.drift.getState()).zoomPercent);
    const width = () => page.evaluate(() => innerWidth);
    const original = await width();
    const ctrlWheel = (deltaY: number) =>
      app.evaluate(
        ({ webContents }, { url, deltaY }) => {
          const target = webContents
            .getAllWebContents()
            .find((w) => w.getURL() === url)!;
          target.focus();
          target.sendInputEvent({
            type: 'mouseWheel',
            x: 120,
            y: 200,
            deltaX: 0,
            deltaY,
            canScroll: true,
            wheelTicksY: Math.sign(deltaY),
            hasPreciseScrollingDeltas: false,
            modifiers: ['control'],
          });
        },
        { url: page.url(), deltaY },
      );
    // Electron's synthetic phase-ended event can repeat wheelTicksY.
    await ctrlWheel(120);
    await expect.poll(width).toBeLessThan(original);
    await expect.poll(zoom).toBeGreaterThan(100);
    await ctrlWheel(-120);
    await expect.poll(zoom).toBe(100);
    await expect.poll(width).toBe(original);

    await page.mouse.move(120, 200);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -70);
    await expect.poll(zoom).toBe(110);
    await page.mouse.wheel(0, 70);
    await expect.poll(zoom).toBe(100);
    await page.keyboard.up('Control');
    expect(await page.evaluate(() => scrollY)).toBe(0);

    const cdp = await app.context().newCDPSession(page);
    const pinch = (scaleFactor: number) =>
      cdp.send('Input.synthesizePinchGesture', {
        x: 160,
        y: 160,
        scaleFactor,
        gestureSourceType: 'mouse',
      });
    const scale = () => page.evaluate(() => window.visualViewport!.scale);
    await pinch(1.6);
    await expect.poll(scale).toBeGreaterThan(1.3);
    expect(await zoom()).toBe(100);
    await pinch(0.5);
    await expect.poll(scale).toBeCloseTo(1);
    await cdp.detach();

    const swipe = async (delta: number, y = 200) => {
      // Separate strokes, then send the individual samples of one gesture.
      await page.waitForTimeout(300);
      await page.mouse.move(120, y);
      for (let i = 0; i < 5; i++) await page.mouse.wheel(delta, 0);
      await page.waitForTimeout(250);
    };
    await swipe(65);
    await expect(page).toHaveURL(site + 'two');
    await swipe(-65);
    await expect(page).toHaveURL(site + 'one');
    await swipe(65, 50);
    await expect
      .poll(() => page.locator('#strip').evaluate((el) => el.scrollLeft))
      .toBeGreaterThan(0);
    expect(page.url()).toBe(site + 'one');
    await swipe(65);
    await expect(page).toHaveURL(site + 'two');
    await page.mouse.wheel(0, 120);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    expect(await zoom()).toBe(100);
  } finally {
    await app.close();
  }
});

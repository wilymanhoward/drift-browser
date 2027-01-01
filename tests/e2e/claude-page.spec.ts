import { test, expect, _electron as electron } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromeWindow } from './helpers';

// Claude can replace the URL during startup. No clipboard paste is needed.
const fixture = (
  question: string,
) => `<html><head><title>Claude fixture</title></head><body>
<textarea hidden></textarea><div contenteditable="true" class="ProseMirror" id="box"></div>
<button aria-label="Send message" id="send" disabled>Send</button><script>
const box = document.getElementById('box');
const send = document.getElementById('send');
if (location.search) throw Error('Unexpected query');
history.replaceState({}, '', '/new?model=default');
let count=0;
send.onclick=()=>document.title='Sent '+(++count)+': '+box.innerText.trim().replace(/\\s+/g,' ');
const scenario = ${JSON.stringify(question)};
if (scenario === 'how hot') {
  send.remove();
  box.onkeydown=e=>{if(e.key==='Enter' && e.isTrusted) send.onclick()};
}
if (scenario === 'draft') {
  box.textContent='Existing draft';
  setTimeout(()=>{if(!count) document.title=box.innerText},1000);
}
box.oninput=()=>setTimeout(()=>send.disabled=false, 400);
</script></body></html>`;

for (const question of ['', 'how hot', 'draft']) {
  test(
    '/claude page request — ' + (question || 'the default summary'),
    async () => {
      const server = createServer((_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<title>Recipe</title><p>Bake at 180 degrees.</p>');
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          (item): item is [string, string] => item[1] !== undefined,
        ),
      );
      delete env.ELECTRON_RUN_AS_NODE;
      const app = await electron.launch({
        args: ['.', `--user-data-dir=${test.info().outputPath('profile')}`],
        env,
      });
      try {
        const chrome = await chromeWindow(app);
        await app
          .context()
          .route('https://claude.ai/**', (route) =>
            route.fulfill({
              contentType: 'text/html',
              body: fixture(question),
            }),
          );
        const state = () => chrome.evaluate(() => window.drift.getState());
        await chrome.evaluate((url) => window.drift.navigate(url), site);
        await expect.poll(async () => (await state()).title).toBe('Recipe');
        const original = await app.evaluate(({ clipboard }) =>
          clipboard.readText(),
        );

        await chrome.evaluate(() => window.drift.action('open-command'));
        const bar = chrome.getByRole('combobox', { name: 'Web address' });
        await bar.fill('/claude ' + question);
        await expect(
          chrome.getByRole('option', { name: /Ask Claude about this page/ }),
        ).toBeVisible();
        await bar.press('Shift+Enter');

        if (question === 'draft') {
          await expect
            .poll(async () => (await state()).title)
            .toBe('Existing draft');
          return;
        }
        // A new tab asks; the page stays open in its own.
        await expect
          .poll(async () => (await state()).title, { timeout: 15000 })
          .toBe(
            `Sent 1: ${question || 'Summarize this page.'} Recipe ${site} Bake at 180 degrees.`,
          );
        expect((await state()).tabs.map((tab) => tab.title)).toContain(
          'Recipe',
        );
        // The user's clipboard is untouched.
        expect(
          await app.evaluate(({ clipboard }) => clipboard.readText()),
        ).toBe(original);

        // Not offered without a web page to send.
        await chrome.evaluate(() => window.drift.action('new-tab'));
        await chrome.evaluate(() => window.drift.action('open-command'));
        await bar.fill('/claude hi');
        await expect(
          chrome.getByRole('option', { name: /Ask Claude/ }),
        ).toHaveCount(1);
      } finally {
        await app.close().catch(() => {});
        server.close();
      }
    },
  );
}

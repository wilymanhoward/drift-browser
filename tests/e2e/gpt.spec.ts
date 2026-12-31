import { test, expect, _electron as electron } from '@playwright/test';
import { chromeWindow } from './helpers';

// Intercept both domains. No real messages leave the test profile.
test('GPT accepts explicit prompts, images and opt-in page text without sending ordinary links', async () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({
    args: ['.', '--user-data-dir=' + test.info().outputPath('profile')],
    env: env as Record<string, string>,
  });
  try {
    const chrome = await chromeWindow(app);
    const fixture = `<title>Ready for GPT</title><textarea hidden id="prompt-textarea"></textarea><div class="ProseMirror" contenteditable="true"></div><button data-testid="send-button">Send</button><script>
 const box=document.querySelector('div'),send=document.querySelector('button');
 let image=false;
 box.onpaste=e=>{if(e.clipboardData.files.length){e.preventDefault();send.disabled=true;const thumb=new Image();document.body.append(thumb);setTimeout(()=>{image=true;send.disabled=false},250)}};
 send.onclick=()=>{document.title='Sent: '+box.innerText.trim().replace(/\\s+/g,' ')+(image?' + image':'')};
 </script>`;
    const requests: string[] = [];
    await app.context().route('https://chatgpt.com/**', (r) => {
      if (!r.request().isNavigationRequest()) return r.abort();
      const url = new URL(r.request().url());
      requests.push(url.search);
      if (['Edited', 'Automatic'].includes(url.searchParams.get('q') ?? ''))
        return r.fulfill({
          contentType: 'text/html',
          body:
            fixture +
            `<script>
            box.innerText = new URL(location.href).searchParams.get('q');
            let clicks = 0;
            send.onclick = () => { clicks++; };
            setTimeout(() => {
              if (box.innerText === 'Edited') box.innerText = 'New draft';
              else {
                send.click();
                document.body.appendChild(document.createElement('div')).dataset.messageAuthorRole='user';
              }
            }, 300);
            setTimeout(() => document.title = box.innerText + ' clicks ' + clicks, 2200);
          </script>`,
        });
      // Simulate both a native query handler and a delayed prefill.
      if (url.searchParams.get('q') === 'Only this')
        return r.fulfill({
          contentType: 'text/html',
          body:
            fixture +
            `<script>
            const question = new URL(location.href).searchParams.get('q');
            history.replaceState({}, '', '/?model=auto');
            send.removeAttribute('data-testid');
            send.id='composer-submit-button';
            send.disabled=true;
            setTimeout(()=>send.disabled=false,1600);
            setTimeout(() => box.innerText = question, 250);
          </script>`,
        });
      return r.fulfill({
        contentType: 'text/html',
        body: url.searchParams.has('q')
          ? '<title>Received query</title>'
          : fixture,
      });
    });
    await app.context().route('https://article.test/**', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<title>Sea notes</title><p>Look for the full moon</p>',
      }),
    );
    const current = () =>
      chrome.getByRole('tab', { selected: true }).textContent();
    await expect
      .poll(() => app.windows().some((p) => p.url() === 'drift://newtab/'))
      .toBe(true);
    const page = app.windows().find((p) => p.url() === 'drift://newtab/')!;
    await page.locator('#query').fill('/gpt C++ & Drift? #1');
    await expect(page.locator('mark')).toHaveText('/gpt');
    await page.locator('#query').press('Enter', { noWaitAfter: true });
    await expect.poll(current).toBe('Received query');
    expect(requests).toEqual(['?q=C%2B%2B%20%26%20Drift%3F%20%231']);
    await chrome.evaluate(() => window.drift.navigate('https://article.test/'));
    await expect.poll(current).toBe('Sea notes');
    await chrome.evaluate(() => window.drift.action('open-command'));
    const box = chrome.getByRole('combobox', { name: 'Web address' });
    await box.fill('/GPT What matters?');
    await expect(chrome.getByText('Ask ChatGPT about this page')).toBeVisible();
    await box.press('Shift+Enter');
    await expect
      .poll(current)
      .toBe(
        'Sent: What matters? Sea notes https://article.test/ Look for the full moon',
      );
    await expect(
      chrome.getByRole('tab', { name: 'Sea notes', exact: true }),
    ).toBeVisible();
    await chrome.evaluate(() => window.drift.action('open-command'));
    await box.fill('/gpt Only this');
    await box.press('Enter');
    await expect.poll(current).toBe('Sent: Only this');
    expect(requests.slice(1)).toEqual(['', '?q=Only%20this']);
    await chrome.evaluate(() => window.drift.action('open-command'));
    await box.evaluate((input) => {
      const data = new DataTransfer();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 8;
      data.items.add(
        new File(
          [
            Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), (x) =>
              x.charCodeAt(0),
            ),
          ],
          'image.png',
          { type: 'image/png' },
        ),
      );
      input.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, clipboardData: data }),
      );
    });
    await expect(
      chrome.getByRole('img', { name: 'Pasted image' }),
    ).toBeVisible();
    await box.fill('/gpt Describe');
    await box.press('Enter');
    await expect
      .poll(current, { timeout: 8500 })
      .toBe('Sent: Describe + image');
    await chrome.evaluate(() => window.drift.navigate('https://chatgpt.com/'));
    await expect.poll(current).toBe('Ready for GPT');
    const direct = app
      .windows()
      .find((p) => p.url() === 'https://chatgpt.com/')!;
    await expect(direct.locator('.ProseMirror')).toHaveText('');
    expect(requests.slice(3)).toEqual(['', '']);
    for (const [prompt, title] of [
      ['Edited', 'New draft clicks 0'],
      ['Automatic', 'Automatic clicks 1'],
    ]) {
      await chrome.evaluate(() => window.drift.action('open-command'));
      await box.fill('/gpt ' + prompt);
      await box.press('Enter');
      await expect.poll(current).toBe(title);
    }
  } finally {
    await app.close();
  }
});

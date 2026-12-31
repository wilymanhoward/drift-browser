<p align="center">
  <img src="docs/drift-coast.png" width="520" alt="The Drift sun setting over a sailboat between two headlands">
</p>

<h1 align="center">Drift</h1>

<p align="center"><em>Keep the tabs. Get the screen back.</em></p>

<p align="center">
  <a href="https://github.com/wilymanhoward/drift-browser/releases/download/v1.0.0/Drift-Setup-1.0.0-x64.exe"><strong>Download Drift for Windows x64</strong></a>
  &nbsp;·&nbsp; <a href="https://github.com/wilymanhoward/drift-browser/releases/tag/v1.0.0">Release notes &amp; checksum</a>
  &nbsp;·&nbsp; <a href="#the-twelve-tab-test">Compare browsers</a>
</p>

You opened one tab to look something up. Eleven links later, you still need the first one.

**Drift is a Chromium browser for Windows built for people who keep tabs open.** Your tabs fit in a 40-pixel sidebar. Your address bar doubles as a shortcut to Claude and ChatGPT. And in our twelve-tab test, Drift used **9% less private RAM than Brave and 41% less than Chrome**, with every page still awake.

## Ask a question without losing your place

You're halfway through a report. The conclusion sounds convincing, but do the numbers back it up? Press <kbd>Ctrl</kbd> + <kbd>L</kbd> and type your question after `/claude`.

![Drift's address bar framed by a sunset, with “/claude Which numbers on this page support the conclusion? Quote the relevant lines.” and “Ask Claude about this page” selected.](docs/drift-claude.webp)

Press <kbd>Shift</kbd> + <kbd>Enter</kbd> to send the question and page text to Claude in a new tab. Your report stays right where you left it. Drag the answer to the edge of the screen to read both side by side with Windows Snap.

**Just curious about something?** Open a new tab, type `/gpt` followed by a question, and press <kbd>Enter</kbd>. Drift sends just your question to ChatGPT.

<p align="center">
  <img src="docs/drift-gpt.webp" width="1000" alt="Drift's new tab search framed by a moonlit bay, with the question /gpt Why does the moon look larger near the horizon?">
</p>

<details>
<summary>Copy the prompts and see all four shortcuts</summary>

```text
/claude Which numbers on this page support the conclusion? Quote the relevant lines.
```

```text
/gpt Why does the moon look larger near the horizon?
```

| What you want to do                     | What to press                                                    |
| :-------------------------------------- | :--------------------------------------------------------------- |
| Ask a question without sharing the page | Type `/gpt` or `/claude` and your question, then press **Enter** |
| Ask about the current page              | Add your question after either command and press **Shift+Enter** |
| Get a quick summary                     | Type just `/gpt` or `/claude` and press **Shift+Enter**          |
| Ask about a screenshot                  | Paste the image alongside your prompt and press **Enter**        |

</details>

Drift uses the provider's website. You may need to sign in. **Shift+Enter shares the page title, URL and up to 100,000 characters of text** with the provider you choose. Text prompts can appear in URL history. Check what you're sharing before sending private content.

## The twelve-tab test

We opened the same sites in Drift, Brave and Chrome, starting with Wikipedia and ending on SQLite. We checked each page before and after sampling to make sure nothing had gone to sleep or reloaded.

| Browser                   | RAM with 1 tab | RAM with 12 tabs | CPU with 12 tabs |
| :------------------------ | -------------: | ---------------: | ---------------: |
| **Drift 1.0.0 · Balance** |    **189 MiB** |      **783 MiB** |       **0.041%** |
| Brave                     |        193 MiB |          861 MiB |           0.328% |
| Chrome                    |        292 MiB |      1,336.5 MiB |           0.795% |

**The difference showed up as the tabs piled up.** At one tab, Drift and Brave were only 4 MiB apart. At twelve, Drift used 78 MiB less private RAM than Brave and 553.5 MiB less than Chrome.

<details>
<summary>How we measured it and how to repeat it</summary>

We ran the packaged Drift 1.0.0 release candidate, Brave 1.101.68 and Chrome 159.0.8154.113 once each on the same Windows laptop with a Core i5-13500HX and 32 GB of RAM. The release candidate preceded the final dependency patches and build path cleanup. Each browser used a fresh profile and a 1320 × 860 window. Drift used Balance with the tab limit disabled. All three used hardware acceleration. Drift and Brave used the NVIDIA RTX 4050, while Chrome selected Intel UHD.

RAM is median private working set across the browser process tree, excluding shared pages and separate GPU allocations. CPU is the share of total machine capacity used after loading. We allowed 15 seconds to settle at one tab and seven seconds at twelve. Each checkpoint had seven complete samples except Chrome at twelve tabs, which had six. Results vary by hardware and live site content. These measurements don't establish page speed or battery life.

[View the samples](docs/benchmarks/1.0.0.csv) · [See all twelve sites](scripts/benchmark-sites.mjs) · [Inspect the test](scripts/measure-live.mjs)

After installing the build prerequisites below, run these commands in PowerShell with Chrome and Brave installed under Program Files.

```powershell
npm run pack:win
$env:DRIFT_BINARY = (Resolve-Path release/win-unpacked/Drift.exe).Path
node scripts/measure-live.mjs balance Brave Chrome
```

</details>

## Make room for the work

- **See more of the page.** Keep the sidebar narrow, turn on **Expand sidebar on hover** to reveal full titles, or put your tabs across the top.
- **Move a whole project at once.** Drag tabs into a folder, then drag the folder to reorder the group. Pin everyday sites and give each project its own workspace. Workspaces share sign-ins.
- **Compare two pages.** Use split view inside Drift, or drag a tab straight to a screen corner for native Windows Snap. The live page moves with you, including unfinished form entries.
- **Choose your starting point.** Pick a photo, keep the landscape or go blank. Add a name for the greeting whenever you like. Choose Performance for fewer effects, Balance for everyday browsing or Appearance for the full glass treatment.
- **Keep control of downloads.** Open a finished file by clicking its name. Set a timer to clear download history while keeping the files.
- **Verify before autofill.** Enable Windows Hello in **Settings → Passwords** to require a fresh identity check each time you fill a saved login.

## Coming from Chrome or Brave?

Open **Settings → Import from browser** to bring over bookmarks and select extensions to reinstall. Your existing browser stays intact. Extension support varies, and passwords, cookies and browsing history stay behind.

Drift 1.0.0 is **experimental and unsigned**. Windows may show a SmartScreen warning. Updates are manual. Its browser isolation and update process haven't been independently reviewed. Avoid using it for sensitive browsing until then.

[Download Drift 1.0.0](https://github.com/wilymanhoward/drift-browser/releases/tag/v1.0.0) · [Report a bug](https://github.com/wilymanhoward/drift-browser/issues) · [Report a security issue privately](https://github.com/wilymanhoward/drift-browser/security/advisories/new) · [Third-party notices](assets/THIRD-PARTY-NOTICES.txt)

<details>
<summary>Build Drift from source</summary>

Use Windows x64, Node.js 22.12 or later, npm, stable Rust with Cargo and the MSVC build tools.

```powershell
npm ci
npm run dev
```

Run `npm test` for unit tests and `npm run dist:win` to build the Windows installer and portable executable. Generated files stay under `release/`.

</details>

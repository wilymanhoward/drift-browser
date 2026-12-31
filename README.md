<p align="center">
  <img src="docs/drift-coast.png" width="520" alt="The Drift sun setting over a sailboat between two headlands">
</p>

<h1 align="center">Drift</h1>

<p align="center"><em>Keep the tabs. Get the screen back.</em></p>

<p align="center">
  <a href="https://github.com/wilymanhoward/drift-browser/releases/download/v1.0.0/Drift-Setup-1.0.0-x64.exe"><strong>Download Drift 1.0.0 for Windows x64</strong></a>
  &nbsp;·&nbsp; <a href="https://github.com/wilymanhoward/drift-browser/releases/tag/v1.0.0">Release notes &amp; checksum</a>
  &nbsp;·&nbsp; <a href="docs/benchmarks/1.0.0.md">Benchmark</a>
</p>

You open one tab to look something up. Eleven links later, you still need the first one.

Drift is a Chromium browser for Windows. Your tabs start in a 40-pixel strip down the side. Turn on **Expand sidebar on hover** to read their titles when you move over it. Move away and the page gets the space back.

## What did those twelve tabs cost?

We opened the same twelve websites in Drift, Brave and Chrome. **All twelve tabs stayed awake.** We checked each page before and after measuring, because a sleeping tab makes for a great number and a lousy comparison.

| Browser                   |     One tab | Twelve tabs | CPU with twelve tabs |
| :------------------------ | ----------: | ----------: | -------------------: |
| **Drift 1.0.0 · Balance** | **189 MiB** | **783 MiB** |           **0.041%** |
| Brave                     |     193 MiB |     861 MiB |               0.328% |
| Chrome                    |     292 MiB | 1,336.5 MiB |               0.795% |

At twelve tabs, Drift used **78 MiB less private RAM than Brave** and **553.5 MiB less than Chrome**. At one tab, the gap with Brave was just 4 MiB. We'd call that a tie.

One run of the 1.0.0 release candidate on a Windows laptop, with fresh profiles and hardware acceleration enabled. Chrome chose a different GPU. CPU was sampled after loading, so these numbers say little about how fast a page opens. [See the sites, samples, and how to run it yourself](docs/benchmarks/1.0.0.md).

## Try this first

- **Pull a tab into a corner.** Keep holding the mouse until Windows shows its Snap preview. Let go once. The page comes with you, including the sentence you were halfway through typing.
- **Put a project away.** Drag related tabs into a group, then move the whole folder. Pin the few sites you reach for every day. Workspaces keep tab lists separate and share sign-ins.
- **Start with a blank page.** Hide the landscape, pick a photo, or keep the illustration. The greeting works with or without your name.
- **Choose what gets drawn.** Balance keeps GPU acceleration. Performance trims visual effects. Appearance turns up the glass.

## Two shortcuts worth knowing

Press **Ctrl+L** to search from anywhere. Type `/gpt` or `/claude` followed by a question to open it in the corresponding web app.

**Enter** sends your prompt. **Shift+Enter** also shares the current page's title, URL and up to 100,000 characters of text. Use that only on pages you're comfortable sharing. Text prompts can appear in URL history.

## Before you install

Drift 1.0.0 is an **unsigned, experimental Windows x64 build**. Windows may show a SmartScreen warning. Updates are manual. Read the [security notes](SECURITY.md) before using Drift for sensitive browsing.

[Browser guide and build instructions](docs/guide.md) · [Report a bug](https://github.com/wilymanhoward/drift-browser/issues) · [Third-party notices](THIRD-PARTY-NOTICES.md)

import { contextBridge, ipcRenderer } from 'electron';

// Runs in every subframe. In a frame another site embeds, cookies go through
// the main process's per-site jar (privacy.ts), as the frame's requests do:
// writes are partitioned to this page's site, and reads see only those. The
// frame cannot start workers that would send requests outside that jar.
const cookie = (op: string, value: string) =>
  ipcRenderer.sendSync('drift:frame-cookie', op, value) as string | null;
if (window !== window.top && cookie('check', '') !== null)
  contextBridge.executeInMainWorld({
    func: (cookie: (op: string, value: string) => string | null) => {
      type Realm = typeof window & { [key: string]: unknown };
      const done = new WeakSet<object>();
      // Electron runs no preload in an about:blank frame (or popup), and its
      // script shares this frame's cookies, so this frame patches each one it
      // can reach: when it is made, opened or looked up.
      const scan = (w: Realm) => {
        patch(w);
        try {
          for (let i = 0; i < w.length; i++) scan(w[i] as Realm);
        } catch {
          /* Gone mid-scan. */
        }
      };
      const root = window as Realm;
      const patch = (w: Realm) => {
        try {
          // Throws for another origin, which has its own preload.
          if (done.has(w) || !w.document) return;
        } catch {
          return;
        }
        done.add(w);
        const native = Object.getOwnPropertyDescriptor(
          w.Document.prototype,
          'cookie',
        )!;
        Object.defineProperty(w.Document.prototype, 'cookie', {
          configurable: true,
          enumerable: true,
          get() {
            return cookie('get', native.get!.call(this)) ?? '';
          },
          set(value) {
            const partitioned = cookie('set', String(value));
            if (partitioned) native.set!.call(this, partitioned);
          },
        });
        // Its reads and writes skip the jar; the frame falls back to document.cookie.
        for (const target of [w.Window.prototype, w] as object[])
          for (const name of ['cookieStore', 'SharedWorker'])
            Reflect.deleteProperty(target, name);
        w.ServiceWorkerContainer.prototype.register = () =>
          Promise.reject(
            new w.DOMException(
              'Not allowed in a cross-site frame.',
              'SecurityError',
            ),
          );
        const hooks: [object | undefined, string[]][] = [
          [w.Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']],
          [
            w.Element.prototype,
            [
              'before',
              'after',
              'replaceWith',
              'append',
              'prepend',
              'replaceChildren',
              'moveBefore',
              'insertAdjacentElement',
              'insertAdjacentHTML',
              'setHTMLUnsafe',
              'innerHTML',
              'outerHTML',
            ],
          ],
          [w.CharacterData.prototype, ['before', 'after', 'replaceWith']],
          [w.DocumentType.prototype, ['before', 'after', 'replaceWith']],
          [
            w.Document.prototype,
            [
              'append',
              'prepend',
              'replaceChildren',
              'moveBefore',
              'write',
              'writeln',
            ],
          ],
          [
            w.DocumentFragment.prototype,
            ['append', 'prepend', 'replaceChildren', 'moveBefore'],
          ],
          [w.ShadowRoot.prototype, ['innerHTML', 'setHTMLUnsafe']],
          [w.Range.prototype, ['insertNode', 'surroundContents']],
          [w.HTMLIFrameElement.prototype, ['contentWindow', 'contentDocument']],
          [w.HTMLFrameElement?.prototype, ['contentWindow', 'contentDocument']],
          [
            w.HTMLObjectElement.prototype,
            ['contentWindow', 'contentDocument', 'getSVGDocument'],
          ],
          [w.HTMLEmbedElement.prototype, ['getSVGDocument']],
          [w, ['open']],
        ];
        for (const [proto, names] of hooks)
          for (const name of names) {
            const old = proto && Object.getOwnPropertyDescriptor(proto, name);
            if (!old) continue;
            const after = (fn: (...args: unknown[]) => unknown) =>
              function (this: unknown, ...args: unknown[]) {
                let result: unknown;
                try {
                  return (result = fn.apply(this, args));
                } finally {
                  scan(root);
                  // A popup is not among this frame's frames.
                  if (name === 'open' && result) scan(result as Realm);
                }
              };
            Object.defineProperty(proto, name, {
              ...old,
              ...(old.value && { value: after(old.value) }),
              ...(old.get && { get: after(old.get) }),
              ...(old.set && { set: after(old.set) }),
            });
          }
        // Frames the parser adds are patched before the page's next script.
        new w.MutationObserver(() => scan(root)).observe(w.document, {
          childList: true,
          subtree: true,
        });
      };
      scan(root);
    },
    args: [cookie],
  });

// Isolated WebContentsViews cannot inherit the browser renderer stylesheet.
// Share the same frame and controls without loading another page or script.
export const cardStyle = `
*{box-sizing:border-box}
html,body{margin:0;background:transparent;overflow:hidden}
body{font:13px/1.4 'Segoe UI Variable','Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:var(--text);letter-spacing:-.005em;-webkit-font-smoothing:antialiased;user-select:none;cursor:default}
.card{border-radius:var(--radius);background:var(--sheen,none) var(--surface);border:1px solid var(--hairline);box-shadow:var(--shadow-sm)}
button{font:inherit;color:inherit;border:0;margin:0;padding:0;cursor:pointer;background:transparent;border-radius:var(--radius)}
button:focus-visible{outline:2px solid var(--muted);outline-offset:-2px}
@media(forced-colors:active){.card,button{border:1px solid ButtonText}button:focus-visible{outline-color:Highlight}}
@media(prefers-reduced-motion:reduce){body{--popup-duration:0ms}}
`;

export const floatingStyle = `${cardStyle}
.card{animation:enter var(--popup-duration,0ms) cubic-bezier(.33,1,.68,1)}
@keyframes enter{from{opacity:0;transform:translateY(-4px)}}
@media(prefers-reduced-motion:reduce){.card{animation:none}}
.head{display:flex;align-items:center;gap:8px;font-weight:600}
.head svg{flex:none;color:var(--muted)}
.close{flex:none;display:grid;place-items:center;width:26px;height:26px;color:var(--muted)}
.close:hover{background:var(--hover);color:var(--text)}
.actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap}
.text-button{min-height:30px;padding:5px 12px;background:var(--input-bg);font-weight:500;white-space:nowrap}
.text-button:hover{background:color-mix(in srgb,var(--input-bg),var(--text) 6%)}
.primary{background:var(--accent);color:var(--accent-text);font-weight:600}
.primary:hover{background:color-mix(in srgb,var(--accent),#000 12%)}
`;

export const closeButton = `<button class="close" id="close" aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M6 18L18 6"/></svg></button>`;

export const MAX_LENS_IMAGE = 20 * 1024 * 1024;

// Lens's upload form, as Chrome's "Search with Google Lens" posts it; Lens
// answers with a 303 to the results page. `q` makes it a multisearch (image
// plus words).
export function lensURL(text: string) {
  const params = new URLSearchParams({
    ep: 'ccm',
    re: 'dcsp',
    s: '4',
    st: String(Date.now()),
  });
  if (text.trim()) params.set('q', text.trim());
  return `https://lens.google.com/v3/upload?${params}`;
}

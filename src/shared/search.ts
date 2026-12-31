import { NEW_TAB_URL } from './navigation';

export interface SearchEntry {
  id: string;
  kind: 'tab' | 'bookmark' | 'history' | 'command';
  title: string;
  url: string;
}
// Entries arrive in tab, bookmark, history, command order. Only collapse
// duplicates before typing so specific tabs and URL variants remain searchable.
export function initialSuggestions(entries: SearchEntry[]): SearchEntry[] {
  const urls = new Set<string>();
  const visits = new Set<string>();
  const results: SearchEntry[] = [];
  for (const entry of entries) {
    if (entry.url === NEW_TAB_URL) continue;
    if (entry.url) {
      if (urls.has(entry.url)) continue;
      urls.add(entry.url);
      if (entry.kind === 'history') {
        const key = JSON.stringify([
          entry.title,
          entry.url.split(/[?#]/, 1)[0],
        ]);
        if (visits.has(key)) continue;
        visits.add(key);
      }
    }
    results.push(entry);
    if (results.length === 12) break;
  }
  return results;
}
export function fuzzyScore(query: string, text: string): number {
  return score(query.trim().toLowerCase(), text);
}
function score(needle: string, text: string) {
  if (!needle) return 1;
  const haystack = text.toLowerCase();
  if (haystack === needle) return 1000;
  const substring = haystack.indexOf(needle);
  if (substring >= 0) return 500 - Math.min(substring, 399);
  let position = -1;
  let gaps = 0;
  for (const char of needle) {
    const next = haystack.indexOf(char, position + 1);
    if (next < 0) return -1;
    gaps += next - position - 1;
    position = next;
  }
  return Math.max(0, 100 - gaps);
}
export function searchEntries(
  entries: SearchEntry[],
  query: string,
): SearchEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return entries.slice(0, 12);
  // Keep just the visible matches. Equal scores stay in source order.
  const matches: SearchEntry[] = [];
  const scores: number[] = [];
  for (const entry of entries) {
    const rank = score(needle, `${entry.title} ${entry.url}`);
    if (rank < 0 || (scores.length === 12 && rank <= scores[11])) continue;
    let i = Math.min(scores.length, 11);
    while (i > 0 && rank > scores[i - 1]) {
      scores[i] = scores[i - 1];
      matches[i] = matches[i - 1];
      i--;
    }
    scores[i] = rank;
    matches[i] = entry;
  }
  return matches;
}

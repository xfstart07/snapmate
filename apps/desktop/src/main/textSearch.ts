import { foldSearchText, locateFolded } from '@snapmate/shared';

/** 命中所在行不超过这个长度就整行展示 */
const SNIPPET_MAX = 72;
/** 行太长时,命中词前后各保留的字数 */
const SNIPPET_EDGE = 28;

/** 查询词按空白切开;空查询没有词 = 不搜索 */
export function parseQuery(q: string): string[] {
  return q.trim().split(/\s+/).filter(Boolean);
}

/** 查询词只归一一次;搜索循环里对每个条目复用 */
export function foldQuery(tokens: string[]): string[] {
  return tokens.map(foldSearchText);
}

/** 已归一的文本 vs 已归一的查询词 */
export function matchesFolded(folded: string, needles: string[]): boolean {
  return needles.every((needle) => folded.includes(needle));
}

/** 每个词都要出现(比较前两边都归一:大小写、全角半角、空白不计) */
export function matchesAll(text: string, tokens: string[]): boolean {
  return matchesFolded(foldSearchText(text), foldQuery(tokens));
}

/** 命中处所在的那一行;行太长就只留第一个命中词前后一小段 */
export function snippetOf(text: string, tokens: string[]): string {
  const hits = tokens
    .map((token) => locateFolded(text, token))
    .filter((range): range is [number, number] => range !== null)
    .sort((a, b) => a[0] - b[0]);
  if (hits.length === 0) return '';
  const [from, to] = hits[0];
  const lineStart = Math.max(0, text.lastIndexOf('\n', from - 1) + 1);
  const lineEnd = text.indexOf('\n', from);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  if (line.length <= SNIPPET_MAX) return line.trim();
  const lead = Math.max(0, from - lineStart - SNIPPET_EDGE);
  const end = Math.min(line.length, to - lineStart + SNIPPET_EDGE);
  return `${lead > 0 ? '…' : ''}${line.slice(lead, end).trim()}${end < line.length ? '…' : ''}`;
}

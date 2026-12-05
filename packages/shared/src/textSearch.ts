/**
 * 全文搜索的文本归一与定位(主进程匹配、渲染层高亮共用同一份规则)。
 *
 * 大小写、全角/半角标点、空白都不该影响"搜得到":Vision 会把中文语境里的半角冒号
 * 认成全角「:」,还会在中英文之间随手加空格、把一句话断成两行——用户输入的却往往是
 * 另一种写法。所以匹配前两边都归一,再回到原文上下标做高亮。
 */

/** 全角 ASCII(U+FF01–FF5E)→ 半角;其余原样 */
function unwidth(ch: string): string {
  const code = ch.codePointAt(0)!;
  return code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : ch;
}

function* codePoints(text: string): Generator<[string, number, number]> {
  for (let at = 0; at < text.length; ) {
    const ch = String.fromCodePoint(text.codePointAt(at)!);
    yield [ch, at, at + ch.length];
    at += ch.length;
  }
}

/** 归一:去空白、全角转半角、转小写 */
export function foldSearchText(text: string): string {
  let folded = '';
  for (const [ch] of codePoints(text)) {
    if (/\s/.test(ch)) continue;
    folded += unwidth(ch).toLowerCase();
  }
  return folded;
}

/**
 * 在原文里找到第一段"归一后等于 needle"的文字,返回它在原文中的下标 [start, end);
 * 找不到返回 null。from 限定从原文的哪个下标开始找。
 */
export function locateFolded(haystack: string, needle: string, from = 0): [number, number] | null {
  const target = Array.from(foldSearchText(needle));
  if (target.length === 0) return null;

  // 归一后的每个字符 → 它在原文里的起止下标
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  for (const [ch, start, end] of codePoints(haystack)) {
    if (/\s/.test(ch)) continue;
    for (const c of Array.from(unwidth(ch).toLowerCase())) {
      chars.push(c);
      starts.push(start);
      ends.push(end);
    }
  }

  let first = 0;
  while (first < starts.length && starts[first] < from) first += 1;
  search: for (let k = first; k + target.length <= chars.length; k += 1) {
    for (let j = 0; j < target.length; j += 1) {
      if (chars[k + j] !== target[j]) continue search;
    }
    return [starts[k], ends[k + target.length - 1]];
  }
  return null;
}

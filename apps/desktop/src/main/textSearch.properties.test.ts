import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { foldSearchText, locateFolded } from '@snapmate/shared';
import { matchesAll, parseQuery, snippetOf } from './textSearch';

/**
 * 搜索的不变量:
 * 1. 查询切分稳定:切出来的词再拼回去切,结果不变。
 * 2. "匹配"与"能定位"等价 —— 两套归一规则必须给出同一个结论。
 * 3. 命中词一定出现在摘要里,任意文本都不抛。
 */

const token = fc.stringMatching(/^[a-z0-9一-鿿]{1,12}$/);
const text = fc.string({ maxLength: 200 });

describe('parseQuery', () => {
  it('切出的词非空、不含空白、重复切分稳定', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (q) => {
        const tokens = parseQuery(q);
        for (const t of tokens) expect(t).toBe(t.trim());
        expect(tokens.every((t) => !/\s/.test(t))).toBe(true);
        expect(parseQuery(tokens.join(' '))).toEqual(tokens);
      }),
    );
  });
});

describe('matchesAll 与 locateFolded 的一致性', () => {
  it('单个词:匹配 ⇔ 能在原文里定位到', () => {
    fc.assert(
      fc.property(text, token, (haystack, needle) => {
        expect(matchesAll(haystack, [needle])).toBe(locateFolded(haystack, needle) !== null);
      }),
    );
  });

  it('多个词与顺序无关;匹配则每个词单独都匹配', () => {
    fc.assert(
      fc.property(text, fc.uniqueArray(token, { maxLength: 4 }), (haystack, tokens) => {
        const result = matchesAll(haystack, tokens);
        expect(matchesAll(haystack, [...tokens].reverse())).toBe(result);
        if (result) for (const t of tokens) expect(matchesAll(haystack, [t])).toBe(true);
      }),
    );
  });

  it('空查询等于不筛选', () => {
    fc.assert(
      fc.property(text, (haystack) => {
        expect(matchesAll(haystack, [])).toBe(true);
      }),
    );
  });
});

describe('snippetOf', () => {
  it('摘要里一定包含被搜索的词', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 60 }),
        fc.string({ maxLength: 60 }),
        token,
        (before, after, needle) => {
          const haystack = `${before}${needle}${after}`;
          if (!matchesAll(haystack, [needle])) return; // 前后文把它拆散的情况不在此断言
          const snippet = snippetOf(haystack, [needle]);
          expect(foldSearchText(snippet)).toContain(foldSearchText(needle));
        },
      ),
    );
  });

  it('找不到命中时返回空串,任意文本都不抛', () => {
    fc.assert(
      fc.property(text, fc.array(token, { maxLength: 3 }), (haystack, tokens) => {
        const snippet = snippetOf(haystack, tokens);
        expect(typeof snippet).toBe('string');
        const located = tokens.some((t) => locateFolded(haystack, t) !== null);
        if (!located) expect(snippet).toBe('');
      }),
    );
  });
});

import { describe, expect, it } from 'vitest';
import { matchesAll, parseQuery, snippetOf } from './textSearch';

describe('parseQuery', () => {
  it('按空白切开、去掉空词', () => {
    expect(parseQuery('  Invoice  2024 ')).toEqual(['Invoice', '2024']);
    expect(parseQuery('订单号\tA-1\n已发货')).toEqual(['订单号', 'A-1', '已发货']);
  });

  it('只有空白时没有词 = 不搜索', () => {
    expect(parseQuery('   ')).toEqual([]);
  });
});

describe('matchesAll', () => {
  // Vision 把中文语境里的半角冒号认成了全角,又在中文之间随手加了空格
  const text = '发票号码 INVOICE-2026-0417\n开具单位：示例 科技\n金额 ¥12,800.00';

  it('每个词都要出现', () => {
    expect(matchesAll(text, ['0417', '已支付'])).toBe(false);
    expect(matchesAll(text, ['0417', '12800'])).toBe(false);
    expect(matchesAll(text, ['0417', '12,800.00'])).toBe(true);
  });

  it('大小写、全角半角、空白差异都不影响命中', () => {
    expect(matchesAll(text, ['invoice'])).toBe(true);
    expect(matchesAll(text, ['单位:示例科技'])).toBe(true);
    expect(matchesAll(text, ['发票号码INVOICE'])).toBe(true);
  });

  it('空格分开的词可以分别出现在不同的行', () => {
    expect(matchesAll(text, ['金额', '发票号码'])).toBe(true);
  });

  it('没有词时视为命中(调用方不会走到这里,但语义上"没有任何要求")', () => {
    expect(matchesAll(text, [])).toBe(true);
  });
});

describe('snippetOf', () => {
  it('取命中所在的整行', () => {
    expect(snippetOf('第一行\n订单 SNAPSHOT-9917 已发货\n第三行', ['9917'])).toBe('订单 SNAPSHOT-9917 已发货');
  });

  it('命中的是后面的词时,摘要跟着那个词走', () => {
    expect(snippetOf('aaa 9917\nbbb 42', ['42'])).toBe('bbb 42');
  });

  it('摘要取的是原文(保留大小写、全角标点),不是归一后的文本', () => {
    expect(snippetOf('Order No. 9917', ['ORDER'])).toBe('Order No. 9917');
    expect(snippetOf('开具单位：示例科技', ['单位:示例'])).toBe('开具单位：示例科技');
  });

  it('长行只留命中词前后一小段,两端用省略号标出截断', () => {
    const head = '前'.repeat(60);
    const tail = '后'.repeat(60);
    const snippet = snippetOf(`${head}9917${tail}`, ['9917']);
    expect(snippet).toContain('9917');
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
    expect(snippet.length).toBeLessThan(60 + 60);
  });

  it('命中在行首时不加前导省略号', () => {
    const snippet = snippetOf(`9917${'后'.repeat(100)}`, ['9917']);
    expect(snippet.startsWith('9917')).toBe(true);
    expect(snippet.endsWith('…')).toBe(true);
  });

  it('命中在行尾时不加结尾省略号', () => {
    const snippet = snippetOf(`${'前'.repeat(100)}9917`, ['9917']);
    expect(snippet.startsWith('…')).toBe(true);
    expect(snippet.endsWith('9917')).toBe(true);
  });

  it('没有命中返回空串', () => {
    expect(snippetOf('abc', ['zzz'])).toBe('');
  });
});

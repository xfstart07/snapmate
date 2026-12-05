import { describe, expect, it } from 'vitest';
import { foldSearchText, locateFolded } from './textSearch';

describe('foldSearchText', () => {
  it('转小写', () => {
    expect(foldSearchText('Invoice 9917')).toBe('invoice9917');
  });

  it('去掉所有空白(含换行与全角空格)', () => {
    expect(foldSearchText('识别图片\n中的　 文字')).toBe('识别图片中的文字');
  });

  it('全角标点与数字转半角', () => {
    expect(foldSearchText('开具单位：示例（电话０２１－５５５）')).toBe('开具单位:示例(电话021-555)');
  });

  it('中文、假名等表意文字原样保留', () => {
    expect(foldSearchText('注文 ひらがな 한글')).toBe('注文ひらがな한글');
  });
});

describe('locateFolded', () => {
  it('原样命中:下标指向原文', () => {
    expect(locateFolded('订单 SNAPSHOT-9917 已发货', '9917')).toEqual([12, 16]);
  });

  it('大小写不同也能定位,范围取原文', () => {
    expect(locateFolded('Order No. 9917', 'ORDER')).toEqual([0, 5]);
  });

  it('原文是全角冒号、搜索词是半角:仍然命中', () => {
    const text = '开具单位：示例科技';
    const range = locateFolded(text, '单位:示例')!;
    expect(text.slice(range[0], range[1])).toBe('单位：示例');
  });

  it('原文中间多一个空格、搜索词没有:仍然命中', () => {
    const text = '识别 图片中的文字';
    const range = locateFolded(text, '图片中的文字')!;
    expect(text.slice(range[0], range[1])).toBe('图片中的文字');
  });

  it('跨行的短语也能定位', () => {
    const text = '第一行的尾巴\n第二行的开头';
    const range = locateFolded(text, '尾巴第二行')!;
    expect(text.slice(range[0], range[1])).toBe('尾巴\n第二行');
  });

  it('from 之后才开始找', () => {
    expect(locateFolded('abab', 'b', 2)).toEqual([3, 4]);
  });

  it('带 emoji(代理对)的原文:下标按 UTF-16 计,不会把字符劈开', () => {
    const text = '状态 😀 已完成 done';
    const range = locateFolded(text, '完成done')!;
    expect(text.slice(range[0], range[1])).toBe('完成 done');
    expect(locateFolded(text, '😀'))!.toEqual([3, 5]);
  });

  it('找不到 / 搜索词归一后为空:返回 null', () => {
    expect(locateFolded('abc', 'zzz')).toBeNull();
    expect(locateFolded('abc', '  ')).toBeNull();
    expect(locateFolded('', 'a')).toBeNull();
  });
});

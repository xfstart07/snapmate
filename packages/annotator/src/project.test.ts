import { describe, expect, it } from 'vitest';
import { createDoc, type Doc, type Shape } from './index';
import { parseDoc, parseProject, serializeProject } from './project';

const shape = (patch: Partial<Shape> = {}): Shape => ({
  id: 's1',
  kind: 'rect',
  points: [
    { x: 10, y: 10 },
    { x: 40, y: 30 },
  ],
  color: '#ff0000',
  strokeWidth: 2,
  ...patch,
});

function sample(): Doc {
  return {
    ...createDoc('image.png', { width: 640, height: 480 }),
    crop: { x: 8, y: 12, width: 300, height: 200 },
    background: {
      colors: ['#ffffff', '#ddeeff'],
      padding: 24,
      radius: 12,
      shadow: true,
      blur: 3,
    },
    shapes: [shape(), { ...shape({ id: 's2', kind: 'text', text: 'hello' }), points: [{ x: 5, y: 6 }] }],
  };
}

describe('工程文件', () => {
  it('序列化 → 解析是结构相等的往返', () => {
    const doc = sample();
    const parsed = parseProject(JSON.parse(serializeProject(doc, '2026-12-06T00:00:00.000Z')));
    expect(parsed).toEqual({ ...doc, imageKey: 'image.png' });
  });

  it('format 不对 / 没有 doc 一律拒绝', () => {
    expect(parseProject(null)).toBeNull();
    expect(parseProject({ format: 'other', doc: sample() })).toBeNull();
    expect(parseProject({ format: 'snapmate' })).toBeNull();
  });

  it('坏标注降级丢弃,不拖垮整份工程', () => {
    const raw = JSON.parse(serializeProject(sample()));
    raw.doc.shapes.push({ id: 'bad', kind: 'explosion', points: [] });
    raw.doc.shapes.push({ id: 's1', kind: 'rect', points: [] }); // 重复 id + 点数不够
    const parsed = parseProject(raw);
    expect(parsed?.shapes.map((item) => item.id)).toEqual(['s1', 's2']);
  });

  it('尺寸/裁剪非法时整份拒绝', () => {
    const doc = sample();
    expect(parseDoc({ ...doc, size: { width: 0, height: 10 } })).toBeNull();
    expect(parseDoc({ ...doc, crop: { x: 0, y: 0, width: -2, height: 5 } })).toBeNull();
    expect(parseDoc({ ...doc, shapes: 'nope' })).toBeNull();
  });

  it('未知字段不会进入结果,字符串字段不能越权', () => {
    const raw = JSON.parse(serializeProject(sample()));
    raw.doc.evil = true;
    raw.doc.shapes[0].__proto__ = { polluted: true };
    const parsed = parseProject(raw)!;
    expect(Object.keys(parsed)).toEqual(['id', 'imageKey', 'size', 'crop', 'background', 'shapes']);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('极端数值被夹到合法区间', () => {
    const raw = JSON.parse(serializeProject(sample()));
    raw.doc.background.blur = 99;
    raw.doc.shapes[0].dim = 5;
    const parsed = parseProject(raw)!;
    expect(parsed.background?.blur).toBe(4);
    expect(parsed.shapes[0].dim).toBe(1);
  });
});

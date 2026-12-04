import { describe, it, expect } from 'vitest';
import { scaleRect } from './index';

describe('scaleRect', () => {
  it('按比例缩放并取整', () => {
    expect(scaleRect({ x: 10, y: 20, width: 30, height: 40 }, 2)).toEqual({
      x: 20,
      y: 40,
      width: 60,
      height: 80,
    });
  });

  it('非整数倍缩放四舍五入', () => {
    const r = scaleRect({ x: 1, y: 1, width: 100, height: 51 }, 1.5);
    expect(r).toEqual({ x: 2, y: 2, width: 150, height: 77 });
  });
});

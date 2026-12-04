import { describe, it, expect } from 'vitest';
import { buildScreencaptureArgs, buildMultiDisplayArgs } from './capture';

describe('buildScreencaptureArgs', () => {
  it('全屏截图默认静默', () => {
    expect(buildScreencaptureArgs({ outPath: '/tmp/a.png' })).toEqual([
      '-x',
      '/tmp/a.png',
    ]);
  });

  it('silent: false 时省略 -x', () => {
    expect(
      buildScreencaptureArgs({ outPath: '/tmp/a.png', silent: false }),
    ).toEqual(['/tmp/a.png']);
  });
});

describe('buildMultiDisplayArgs', () => {
  it('每显示器一个输出路径,顺序对应', () => {
    expect(
      buildMultiDisplayArgs(['/tmp/bg-1.png', '/tmp/bg-2.png']),
    ).toEqual(['-x', '/tmp/bg-1.png', '/tmp/bg-2.png']);
  });

  it('单显示器等价于全屏捕获', () => {
    expect(buildMultiDisplayArgs(['/tmp/bg-1.png'])).toEqual([
      '-x',
      '/tmp/bg-1.png',
    ]);
  });
});

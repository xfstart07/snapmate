import { describe, it, expect } from 'vitest';
import { buildScreencaptureArgs } from './capture';

describe('buildScreencaptureArgs', () => {
  it('全屏截图默认静默', () => {
    expect(buildScreencaptureArgs({ outPath: '/tmp/a.png' })).toEqual([
      '-x',
      '/tmp/a.png',
    ]);
  });

  it('区域截图带 -R x,y,w,h', () => {
    expect(
      buildScreencaptureArgs({
        outPath: '/tmp/a.png',
        region: { x: 1, y: 2, width: 30, height: 40 },
      }),
    ).toEqual(['-x', '-R', '1,2,30,40', '/tmp/a.png']);
  });

  it('silent: false 时省略 -x', () => {
    expect(
      buildScreencaptureArgs({ outPath: '/tmp/a.png', silent: false }),
    ).toEqual(['/tmp/a.png']);
  });
});

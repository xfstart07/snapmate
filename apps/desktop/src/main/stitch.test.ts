import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { stitchAppend, stitchInit, type RawFrame } from './stitch';

/**
 * 拼接契约的合成帧测试:不用任何图像库,直接构造 RGBA 字节。
 * 夹具设计的关键是「内容确定性」——同一世界行在两帧里必须逐字节相同,
 * 否则「整幅画布与原文档逐字节一致」无从断言;同时任意两行要有足够差异,
 * 让错位 ≥1 行的候选均差远超 maxDiff=6,匹配结果唯一。
 */

/** 位置哈希:byte0 编码世界行号,其余通道做噪声,保证不同行差异大且可复现 */
function hash8(a: number, b: number, c: number): number {
  let h =
    (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return h & 255;
}

/** 生成 height 行「唯一内容」文档:每像素 R=行号%256,G/B=位置哈希,A=255 */
function makeDoc(height: number, width: number): Uint8Array {
  const data = new Uint8Array(height * width * 4);
  for (let r = 0; r < height; r++) {
    for (let x = 0; x < width; x++) {
      const o = (r * width + x) * 4;
      data[o] = r % 256;
      data[o + 1] = hash8(r, x, 1);
      data[o + 2] = hash8(r, x, 2);
      data[o + 3] = 255;
    }
  }
  return data;
}

/** 从文档切一帧(subarray 视图即可,stitchInit 会拷贝) */
function sliceDoc(doc: Uint8Array, width: number, top: number, height: number): RawFrame {
  return {
    data: doc.subarray(top * width * 4, (top + height) * width * 4),
    width,
    height,
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** 给帧逐字节叠加确定性抖动;必须 clamp 而非取模:Uint8Array 赋值会回绕,255+2→1 会制造 253 的假差异 */
function jitter(frame: RawFrame, amp: number): RawFrame {
  const data = new Uint8Array(frame.data.length);
  for (let i = 0; i < data.length; i++) {
    const j = (i % (2 * amp + 1)) - amp;
    data[i] = Math.min(255, Math.max(0, frame.data[i] + j));
  }
  return { data, width: frame.width, height: frame.height };
}

/** 粘性表头场景:顶部 headerH 行恒定(只由局部行决定),其余行是文档内容随 scroll 位移 */
function makeHeaderFrame(
  doc: Uint8Array,
  width: number,
  frameH: number,
  headerH: number,
  scroll: number,
): RawFrame {
  const data = new Uint8Array(frameH * width * 4);
  for (let r = 0; r < headerH; r++) {
    for (let x = 0; x < width; x++) {
      const o = (r * width + x) * 4;
      data[o] = (r * 3 + x) & 255;
      data[o + 1] = 200;
      data[o + 2] = (x * 5) & 255;
      data[o + 3] = 255;
    }
  }
  for (let r = headerH; r < frameH; r++) {
    const world = r + scroll;
    for (let x = 0; x < width; x++) {
      const o = (r * width + x) * 4;
      const s = (world * width + x) * 4;
      data[o] = doc[s];
      data[o + 1] = doc[s + 1];
      data[o + 2] = doc[s + 2];
      data[o + 3] = doc[s + 3];
    }
  }
  return { data, width, height: frameH };
}

/** 周期行内容(表格/列表):等宽行 + 交替底色,行号编成小色块;返回整页字节 */
function makeRowsDoc(
  width: number,
  rowH: number,
  rows: number,
  markWidth: number,
): Uint8Array {
  const data = new Uint8Array(rows * rowH * width * 4);
  for (let row = 0; row < rows; row++) {
    const base = row % 2 === 0 ? 250 : 240;
    for (let y = row * rowH; y < (row + 1) * rowH; y++) {
      // 行内再按像素行做 8 级渐变:真实文字/抗锯齿几乎不会让相邻像素行完全相同,
      // 若行内完全均匀,步长不是行高整数倍时内容本身就有歧义(1px 偏移不可分辨)
      const shade = base - (y % rowH) * 8;
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        data[o] = shade;
        data[o + 1] = shade;
        data[o + 2] = 255;
        data[o + 3] = 255;
      }
    }
    // 行号低 8 位 → 8 个色块;错位的周期候选对不上这些块
    for (let bit = 0; bit < 8; bit++) {
      if ((row >> bit) & 1) {
        const x0 = 1 + bit * (markWidth + 1);
        // 标记铺满整行高度:行高只有 2px 时留边距会把标记裁没,内容退化成纯周期条纹
        for (let y = row * rowH; y < (row + 1) * rowH; y++) {
          for (let x = x0; x < Math.min(width, x0 + markWidth); x++) {
            const o = (y * width + x) * 4;
            data[o] = 10;
            data[o + 1] = 10;
            data[o + 2] = 12;
          }
        }
      }
    }
  }
  return data;
}

describe('stitchAppend 合成滚动', () => {
  it('两帧已知偏移:appended 恰为步长,画布逐字节等于文档前缀', () => {
    const width = 64;
    const frameH = 90;
    const step = 37;
    const doc = makeDoc(300, width);
    const first = stitchAppend(stitchInit(sliceDoc(doc, width, 0, frameH)), sliceDoc(doc, width, step, frameH));
    expect(first.appended).toBe(step);
    expect(first.state.height).toBe(frameH + step);
    expect(bytesEqual(first.state.data, doc.subarray(0, (frameH + step) * width * 4))).toBe(true);
  });

  it('连续 5 帧步进拼接:整幅画布与原文档逐字节一致', () => {
    const width = 48;
    const frameH = 80;
    const step = 25;
    const doc = makeDoc(4 * step + frameH, width);
    let state = stitchInit(sliceDoc(doc, width, 0, frameH));
    for (let k = 1; k <= 4; k++) {
      const { state: next, appended } = stitchAppend(state, sliceDoc(doc, width, k * step, frameH));
      expect(appended).toBe(step);
      state = next;
    }
    expect(state.height).toBe(doc.length / (width * 4));
    expect(bytesEqual(state.data, doc)).toBe(true);
  });

  it('几何扩容不改变已有快照的可见字节', () => {
    const width = 48;
    const frameH = 60;
    const step = 20;
    const doc = makeDoc(frameH + 3 * step, width);
    let state = stitchInit(sliceDoc(doc, width, 0, frameH));
    const snapshots: Array<{ view: Uint8Array; height: number }> = [];
    for (let k = 1; k <= 3; k++) {
      snapshots.push({ view: state.data, height: state.height });
      state = stitchAppend(state, sliceDoc(doc, width, k * step, frameH)).state;
    }
    // 追加只写旧长度之后,旧视图的内容必须原样可读(不能变成扩容时的别名受害者)
    for (const snap of snapshots) {
      expect(bytesEqual(snap.view, doc.subarray(0, snap.height * width * 4))).toBe(true);
    }
    expect(bytesEqual(state.data, doc.subarray(0, (frameH + 3 * step) * width * 4))).toBe(true);
  });

  it('同一帧重复追加:appended 0,高度不变', () => {
    const width = 64;
    const frameH = 80;
    const doc = makeDoc(frameH, width);
    const frame = sliceDoc(doc, width, 0, frameH);
    const { state, appended } = stitchAppend(stitchInit(frame), frame);
    expect(appended).toBe(0);
    expect(state.height).toBe(frameH);
  });

  it('小抖动(±2)不阻匹配:仍精确追加步长', () => {
    const width = 64;
    const frameH = 90;
    const step = 37;
    const doc = makeDoc(300, width);
    const noisy = jitter(sliceDoc(doc, width, step, frameH), 2);
    const { appended } = stitchAppend(stitchInit(sliceDoc(doc, width, 0, frameH)), noisy);
    expect(appended).toBe(step);
  });

  it('大抖动(±16)超 maxDiff=6:判 0 不追加', () => {
    const width = 64;
    const frameH = 90;
    const step = 37;
    const doc = makeDoc(300, width);
    const noisy = jitter(sliceDoc(doc, width, step, frameH), 16);
    const { state, appended } = stitchAppend(stitchInit(sliceDoc(doc, width, 0, frameH)), noisy);
    expect(appended).toBe(0);
    expect(state.height).toBe(frameH);
  });

  it('粘性表头:内容区行数精确不错位,表头不重复入画布', () => {
    const width = 64;
    const frameH = 100;
    const headerH = 15; // 默认 headerIgnoreRatio 0.15
    const step = 30;
    const doc = makeDoc(200, width);
    const frame0 = makeHeaderFrame(doc, width, frameH, headerH, 0);
    const frame1 = makeHeaderFrame(doc, width, frameH, headerH, step);
    const { state, appended } = stitchAppend(stitchInit(frame0), frame1);
    expect(appended).toBe(step);
    expect(state.height).toBe(frameH + step);
    // 画布 = frame0 全部(表头一次 + doc[15..100)) + 追加的 30 行(doc[100..130)),内容行连续不错位
    const rowBytes = width * 4;
    const expected = new Uint8Array((frameH + step) * rowBytes);
    expected.set(frame0.data);
    expected.set(doc.subarray(frameH * rowBytes, (frameH + step) * rowBytes), frameH * rowBytes);
    expect(bytesEqual(state.data, expected)).toBe(true);
  });

  it('关闭表头忽略(headerIgnoreRatio: 0)后同一夹具失配', () => {
    // 反向钉住 headerIgnoreRatio 的行为:表头参与比对时,真重叠被恒定表头污染而判 0
    const width = 64;
    const frameH = 100;
    const doc = makeDoc(200, width);
    const frame0 = makeHeaderFrame(doc, width, frameH, 15, 0);
    const frame1 = makeHeaderFrame(doc, width, frameH, 15, 30);
    const { appended } = stitchAppend(stitchInit(frame0), frame1, { headerIgnoreRatio: 0 });
    expect(appended).toBe(0);
  });

  it('步子太大(无重叠):appended 0', () => {
    const width = 64;
    const frameH = 80;
    const doc = makeDoc(2 * frameH, width);
    const { state, appended } = stitchAppend(
      stitchInit(sliceDoc(doc, width, 0, frameH)),
      sliceDoc(doc, width, frameH, frameH),
    );
    expect(appended).toBe(0);
    expect(state.height).toBe(frameH);
  });

  it('周期条纹:收敛,且不超过 maxCanvasHeight', () => {
    const width = 64;
    const frameH = 64;
    const period = 8;
    const step = 3;
    const cap = frameH + 2 * period;
    // 条纹文档:第 r 行内容只由 r % period 决定
    const doc = new Uint8Array((9 * step + frameH) * width * 4);
    for (let r = 0; r < doc.length / (width * 4); r++) {
      for (let x = 0; x < width; x++) {
        const o = (r * width + x) * 4;
        const band = r % period;
        doc[o] = (band * 30 + x * 7) & 255;
        doc[o + 1] = (band * 17 + 5) & 255;
        doc[o + 2] = (x * 13 + band * 3) & 255;
        doc[o + 3] = 255;
      }
    }
    let state = stitchInit(sliceDoc(doc, width, 0, frameH));
    // 每帧 3 行,步进 6 次后 64+18 > 80 触顶,最后一次被截断到上限
    for (let k = 1; k <= 6; k++) {
      const { state: next, appended } = stitchAppend(state, sliceDoc(doc, width, k * step, frameH), {
        maxCanvasHeight: cap,
      });
      expect(appended).toBeGreaterThanOrEqual(0);
      expect(next.height).toBeLessThanOrEqual(cap);
      state = next;
    }
    expect(state.height).toBe(cap);
    // 触顶后继续喂帧:收敛,不再增长
    const { state: final, appended } = stitchAppend(state, sliceDoc(doc, width, 7 * step, frameH), {
      maxCanvasHeight: cap,
    });
    expect(appended).toBe(0);
    expect(final.height).toBe(cap);
  });

  it('周期行内容(表格/列表):步长不落在行周期上时精确追加,不被假重叠吞掉', () => {
    // e2e 真机回归:等宽行 + 交替底色,图案每隔两行重复。旧实现取「第一个达标的
    // 重叠」,错位候选在重复图案上凑出低平均差,640px 的滚动只追加了 28px。
    const width = 96;
    const frameH = 160;
    const rowH = 10;
    const step = 64; // 不落在行周期(20 行)上
    const doc = makeRowsDoc(width, rowH, Math.ceil((frameH + step) / rowH) + 2, 4);
    const { state, appended } = stitchAppend(
      stitchInit(sliceDoc(doc, width, 0, frameH)),
      sliceDoc(doc, width, step, frameH),
    );
    expect(appended).toBe(step);
    expect(bytesEqual(state.data, doc.subarray(0, (frameH + step) * width * 4))).toBe(true);
  });

  it('右缘滚动条滑块移动不影响判定:真重叠仍是最低分', () => {
    // 真机回归:两帧内容位移 8 行,右缘的滚动条滑块每帧都在动。旧实现把滑块
    // 算进平均差,真重叠 1.12 反而高于错位候选 0.90,拼接选中了假重叠。
    const width = 120;
    const frameH = 96;
    const step = 8;
    const doc = makeDoc(frameH + step, width);
    const overlay = (frame: RawFrame, top: number): RawFrame => {
      const data = frame.data.slice();
      for (let y = top; y < Math.min(frameH, top + 24); y++) {
        for (let x = width - 5; x < width; x++) {
          const o = (y * width + x) * 4;
          data[o] = 120;
          data[o + 1] = 120;
          data[o + 2] = 120;
          data[o + 3] = 255;
        }
      }
      return { data, width, height: frame.height };
    };
    const first = overlay(sliceDoc(doc, width, 0, frameH), 8);
    const second = overlay(sliceDoc(doc, width, step, frameH), 40);
    const { appended } = stitchAppend(stitchInit(first), second);
    expect(appended).toBe(step);
  });

  it('maxCanvasHeight 不足时截断追加,到顶后判 0', () => {
    const width = 64;
    const frameH = 80;
    const step = 20;
    const cap = frameH + 10;
    const doc = makeDoc(frameH + step, width);
    const state = stitchInit(sliceDoc(doc, width, 0, frameH));
    const first = stitchAppend(state, sliceDoc(doc, width, step, frameH), { maxCanvasHeight: cap });
    expect(first.appended).toBe(10); // 想加 20,只剩 10
    expect(first.state.height).toBe(cap);
    const second = stitchAppend(first.state, sliceDoc(doc, width, step, frameH), {
      maxCanvasHeight: cap,
    });
    expect(second.appended).toBe(0);
    expect(second.state.height).toBe(cap);
  });

  it('默认上限 30000 生效', () => {
    // 契约承诺的默认值属于可观察行为,钉住:画布长到 30000 一行不再多
    const width = 8;
    const frameH = 29998;
    const step = 2;
    const doc = makeDoc(frameH + step, width);
    const first = stitchAppend(stitchInit(sliceDoc(doc, width, 0, frameH)), sliceDoc(doc, width, step, frameH));
    expect(first.appended).toBe(step);
    expect(first.state.height).toBe(30000);
    const second = stitchAppend(first.state, sliceDoc(doc, width, step, frameH));
    expect(second.appended).toBe(0);
    expect(second.state.height).toBe(30000);
  });

  it('小尺寸/单行帧不抛', () => {
    const onePx: RawFrame = { data: new Uint8Array([10, 20, 30, 255]), width: 1, height: 1 };
    expect(stitchAppend(stitchInit(onePx), onePx).appended).toBe(0);
    const rowBytes = 8 * 4;
    const oneRow: RawFrame = { data: new Uint8Array(rowBytes).fill(7), width: 8, height: 1 };
    expect(stitchAppend(stitchInit(oneRow), oneRow).appended).toBe(0);
    // 两行与画布底行差异巨大的新内容:两行帧没有可信重叠,判 0 而非抛错
    // (行内填恒定值,差异是精确算术,不靠统计)
    const canvasRows = new Uint8Array(2 * rowBytes);
    canvasRows.fill(0, 0, rowBytes);
    canvasRows.fill(255, rowBytes);
    const newRows = new Uint8Array(2 * rowBytes);
    newRows.fill(100, 0, rowBytes);
    newRows.fill(200, rowBytes);
    const { appended } = stitchAppend(
      stitchInit({ data: canvasRows, width: 8, height: 2 }),
      { data: newRows, width: 8, height: 2 },
    );
    expect(appended).toBe(0);
  });

  it('宽度不一致的帧判 0', () => {
    const doc = makeDoc(200, 64);
    const narrow: RawFrame = { data: new Uint8Array(80 * 48 * 4), width: 48, height: 80 };
    const { state, appended } = stitchAppend(stitchInit(sliceDoc(doc, 64, 0, 80)), narrow);
    expect(appended).toBe(0);
    expect(state.height).toBe(80);
  });
});

describe('stitchAppend 属性(fast-check)', () => {
  it('任意宽度/帧高/步长:appended 恰为步长且 ≥0,画布不超原文档,重复追加幂等为 0', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 32, max: 64 }), // 宽度下限保证错位候选的采样证据充足
        fc.integer({ min: 40, max: 80 }),
        fc.integer({ min: 1, max: 60 }),
        (width, frameH, rawStep) => {
          // 步长不得吃掉表头以下的可比区,否则真重叠落在候选区间之外
          const maxStep = frameH - Math.floor(0.15 * frameH) - 1;
          const step = ((rawStep - 1) % maxStep) + 1;
          const doc = makeDoc(frameH + step, width);
          const frame0 = sliceDoc(doc, width, 0, frameH);
          const frame1 = sliceDoc(doc, width, step, frameH);
          const { state, appended } = stitchAppend(stitchInit(frame0), frame1);
          expect(appended).toBe(step);
          expect(state.height).toBe(frameH + step);
          expect(state.height).toBeLessThanOrEqual(doc.length / (width * 4));
          expect(bytesEqual(state.data, doc)).toBe(true);
          // 幂等:底部已是最后一帧,原样重投必须 0 行
          const again = stitchAppend(state, frame1);
          expect(again.appended).toBe(0);
          expect(again.state.height).toBe(frameH + step);
        },
      ),
    );
  });

  it('周期行内容:任意行高/步长,只要真重叠还在候选区间内就精确追加', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 40, max: 80 }), // 宽度
        fc.integer({ min: 60, max: 120 }), // 帧高
        fc.integer({ min: 2, max: 12 }), // 行高
        fc.integer({ min: 1, max: 50 }), // 原始步长
        (width, frameH, rowH, rawStep) => {
          const maxStep = frameH - Math.floor(0.15 * frameH) - 1;
          const step = ((rawStep - 1) % maxStep) + 1;
          const markWidth = 4; // ≥ 采样列步长,保证每个行号位都能被采到
          const rows = Math.ceil((frameH + step) / rowH) + 2;
          const doc = makeRowsDoc(width, rowH, rows, markWidth);
          const { state, appended } = stitchAppend(
            stitchInit(sliceDoc(doc, width, 0, frameH)),
            sliceDoc(doc, width, step, frameH),
          );
          expect(appended).toBe(step);
          expect(state.height).toBe(frameH + step);
        },
      ),
    );
  });
});

/**
 * 滚动截图逐帧拼接 — 纯函数,零 Electron/Node 依赖(sketch 不变量:拼接可单测、可属性测试)。
 *
 * 通道顺序无关(BGRA/RGBA 皆可):匹配只做「同位置字节差的绝对值」求均值,
 * 两帧来自同一条捕获路径时通道排列一致,RGBA 还是 BGRA 只是字节换位,
 * 逐字节 |a-b| 完全不变;alpha 恒 255 同理不影响判定。
 */

export interface RawFrame {
  /** 4 字节/像素,行主序;长度必须 ≥ width * height * 4 */
  data: Uint8Array;
  width: number;
  height: number;
}

export interface StitchOptions {
  /** 行均差(0-255)阈值,默认 6:容忍捕获噪声,又足以否决错位 ≥1 行的内容 */
  maxDiff?: number;
  /** 顶部不参与匹配的比例(粘性表头),默认 0.15 */
  headerIgnoreRatio?: number;
  /** 最小可信重叠(占帧高比例),默认 0.05:重叠证据不足宁可判 0 */
  minOverlapRatio?: number;
  /** 画布高度上限,默认 30000:拼接失灵时不至于吃穿内存 */
  maxCanvasHeight?: number;
}

export interface StitchState {
  data: Uint8Array;
  width: number;
  height: number;
}

const DEFAULTS = {
  maxDiff: 6,
  headerIgnoreRatio: 0.15,
  minOverlapRatio: 0.05,
  maxCanvasHeight: 30000,
} as const;

export function stitchInit(frame: RawFrame): StitchState {
  // 拷贝而非引用:捕获循环复用同一块 bitmap 缓冲,别名会让画布被下一帧覆写
  return { data: frame.data.slice(), width: frame.width, height: frame.height };
}

/**
 * 候选重叠 o(新帧顶部 o 行 vs 画布底部 o 行)的采样比对:
 * 条带取帧的 [headerRows, o) 行——表头不参与,否则恒亮的粘性表头
 * 会对着画布中段的内容求差,把本来对齐的真重叠也判成失配;
 * 行步长 2、列步长 4 像素,逐字节累计绝对差。
 * 提前退出用下界判断(sum 超过 maxDiff × 总采样数则 MAD 必然超标),
 * 不是启发式:不会误杀真匹配,却让错位的错误候选只扫零头。
 */
function overlapMatches(
  canvas: StitchState,
  frame: RawFrame,
  o: number,
  headerRows: number,
  maxDiff: number,
): boolean {
  const rowBytes = canvas.width * 4;
  const budget =
    maxDiff * Math.ceil((o - headerRows) / 2) * Math.ceil(canvas.width / 4) * 4;
  let sum = 0;
  for (let r = headerRows; r < o; r += 2) {
    const canvasOff = (canvas.height - o + r) * rowBytes;
    const frameOff = r * rowBytes;
    for (let x = 0; x < canvas.width; x += 4) {
      const c = canvasOff + x * 4;
      const f = frameOff + x * 4;
      sum +=
        Math.abs(canvas.data[c] - frame.data[f]) +
        Math.abs(canvas.data[c + 1] - frame.data[f + 1]) +
        Math.abs(canvas.data[c + 2] - frame.data[f + 2]) +
        Math.abs(canvas.data[c + 3] - frame.data[f + 3]);
    }
    if (sum > budget) return false;
  }
  return true;
}

export function stitchAppend(
  state: StitchState,
  frame: RawFrame,
  options: StitchOptions = {},
): { state: StitchState; appended: number } {
  const maxDiff = options.maxDiff ?? DEFAULTS.maxDiff;
  const minOverlapRatio = options.minOverlapRatio ?? DEFAULTS.minOverlapRatio;
  const maxCanvasHeight = options.maxCanvasHeight ?? DEFAULTS.maxCanvasHeight;

  const rowBytes = state.width * 4;
  // 宽度不一致无法逐字节对齐;空帧没有可比内容;长度不足是坏帧,硬比会读到 undefined 还可能误判
  if (
    frame.width !== state.width ||
    state.width <= 0 ||
    frame.height <= 0 ||
    frame.data.length < frame.height * rowBytes
  ) {
    return { state, appended: 0 };
  }
  const headerRows = Math.floor(
    (options.headerIgnoreRatio ?? DEFAULTS.headerIgnoreRatio) * frame.height,
  );
  // 已到上限:一行都不再加,appended 0 让编排层收尾
  const room = maxCanvasHeight - state.height;
  if (room <= 0) return { state, appended: 0 };

  // 候选下界:重叠低于比例下限时证据不足;可比区不足一行(候选全落在表头内)同样无从判定
  const minO = Math.max(Math.ceil(minOverlapRatio * frame.height), headerRows + 1);
  const maxO = Math.min(state.height, frame.height);
  // 从最大重叠往下找,第一个达标的就是「满足阈值的最大重叠」:
  // 重叠越大重复内容越少,也越不容易把已拼过的内容再拼一遍
  for (let o = maxO; o >= minO; o--) {
    if (overlapMatches(state, frame, o, headerRows, maxDiff)) {
      const appended = Math.min(frame.height - o, room);
      if (appended <= 0) return { state, appended: 0 }; // 完全重叠:没有新内容
      const data = new Uint8Array((state.height + appended) * rowBytes);
      data.set(state.data);
      data.set(
        frame.data.subarray(o * rowBytes, (o + appended) * rowBytes),
        state.height * rowBytes,
      );
      return {
        state: { data, width: state.width, height: state.height + appended },
        appended,
      };
    }
  }
  return { state, appended: 0 };
}

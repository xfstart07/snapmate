/**
 * 内置渐变壁纸:底图双色线性渐变 + 若干径向光斑。
 * 纯数据,渲染层和编辑器缩略图共用同一份定义,避免预览与成品不一致。
 */
export interface WallpaperBlob {
  color: string;
  /** 光斑中心(相对宽高的 0~1) */
  x: number;
  y: number;
  /** 半径,相对画布长边 */
  radius: number;
}

export interface WallpaperDef {
  label: string;
  base: [string, string];
  blobs: WallpaperBlob[];
}

export const WALLPAPERS: Record<string, WallpaperDef> = {
  aurora: {
    label: '极光',
    base: ['#0b1224', '#101a33'],
    blobs: [
      { color: 'rgba(77, 159, 255, 0.55)', x: 0.18, y: 0.24, radius: 0.55 },
      { color: 'rgba(191, 90, 242, 0.5)', x: 0.78, y: 0.32, radius: 0.6 },
      { color: 'rgba(34, 211, 238, 0.35)', x: 0.55, y: 0.82, radius: 0.5 },
    ],
  },
  dusk: {
    label: '暮色',
    base: ['#2b1630', '#160d24'],
    blobs: [
      { color: 'rgba(255, 159, 10, 0.45)', x: 0.2, y: 0.78, radius: 0.55 },
      { color: 'rgba(251, 113, 133, 0.45)', x: 0.72, y: 0.24, radius: 0.5 },
      { color: 'rgba(124, 58, 237, 0.4)', x: 0.5, y: 0.5, radius: 0.6 },
    ],
  },
  ocean: {
    label: '深海',
    base: ['#062a3a', '#041d2c'],
    blobs: [
      { color: 'rgba(34, 211, 238, 0.4)', x: 0.25, y: 0.3, radius: 0.55 },
      { color: 'rgba(52, 211, 153, 0.32)', x: 0.75, y: 0.7, radius: 0.5 },
      { color: 'rgba(59, 130, 246, 0.36)', x: 0.6, y: 0.2, radius: 0.45 },
    ],
  },
  candy: {
    label: '糖果',
    base: ['#2a1330', '#1d1026'],
    blobs: [
      { color: 'rgba(244, 114, 182, 0.5)', x: 0.22, y: 0.7, radius: 0.55 },
      { color: 'rgba(167, 139, 250, 0.45)', x: 0.78, y: 0.3, radius: 0.55 },
      { color: 'rgba(251, 191, 36, 0.28)', x: 0.5, y: 0.5, radius: 0.4 },
    ],
  },
  mono: {
    label: '石墨',
    base: ['#16161b', '#0c0c10'],
    blobs: [
      { color: 'rgba(148, 163, 184, 0.22)', x: 0.25, y: 0.2, radius: 0.55 },
      { color: 'rgba(100, 116, 139, 0.22)', x: 0.75, y: 0.75, radius: 0.55 },
    ],
  },
  sunrise: {
    label: '晨曦',
    base: ['#3b1d1d', '#241318'],
    blobs: [
      { color: 'rgba(251, 146, 60, 0.5)', x: 0.3, y: 0.72, radius: 0.55 },
      { color: 'rgba(244, 63, 94, 0.4)', x: 0.75, y: 0.35, radius: 0.5 },
      { color: 'rgba(251, 191, 36, 0.3)', x: 0.55, y: 0.15, radius: 0.4 },
    ],
  },
};

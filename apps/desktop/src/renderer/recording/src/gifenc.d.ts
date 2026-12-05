/** gifenc 不自带类型;只声明我们用到的 API */
declare module 'gifenc' {
  export interface GifFrameOptions {
    palette: number[][];
    delay: number;
    transparent?: boolean;
    transparentIndex?: number;
    repeat?: number;
  }
  export interface GifEncoder {
    writeFrame(index: Uint8Array, width: number, height: number, opts?: GifFrameOptions): void;
    finish(): void;
    bytes(): Uint8Array;
    bytesView(): Uint8Array;
  }
  export function GIFEncoder(): GifEncoder;
  export function quantize(
    data: Uint8ClampedArray | Uint8Array,
    maxColors: number,
    opts?: Record<string, unknown>,
  ): number[][];
  export function applyPalette(
    data: Uint8ClampedArray | Uint8Array,
    palette: number[][],
  ): Uint8Array;
}

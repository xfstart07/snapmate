import type { Doc } from '@snapmate/annotator';
import type { SnapmateBridge } from '@snapmate/shared';
import type { ToolSettings } from './toolSettings';

declare module '*.css';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
    __snapmateEditor?: {
      doc(): Doc | null;
      tool(): string;
      /** 当前工具默认值(颜色/线宽槽位/字体/字号) */
      settings(): ToolSettings;
      save(): Promise<{ path: string }>;
      /** 保存为可编辑工程,返回落盘路径(取消时为空串) */
      saveProject(): Promise<string>;
      copy(): Promise<void>;
      /** Quick Access 暂存图路径;还没渲染好时为 null */
      stagedPath(): string | null;
      /** OCR 面板当前状态;面板关着时为空串 */
      ocrState(): string;
      ocrStat(): string;
      /** 视觉审计:当前文档的 base64 PNG */
      renderPngBase64(): Promise<string>;
    };
  }
}

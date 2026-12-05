import type { Doc } from '@snapmate/annotator';
import type { SnapmateBridge } from '@snapmate/shared';

declare module '*.css';

declare global {
  interface Window {
    snapmate: SnapmateBridge;
    __snapmateEditor?: {
      doc(): Doc | null;
      tool(): string;
      save(): Promise<{ path: string }>;
      copy(): Promise<void>;
      /** Quick Access 暂存图路径;还没渲染好时为 null */
      stagedPath(): string | null;
      /** OCR 面板当前状态;面板关着时为空串 */
      ocrState(): string;
      ocrStat(): string;
    };
  }
}

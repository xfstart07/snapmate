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
    };
  }
}

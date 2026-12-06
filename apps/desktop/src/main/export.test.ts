import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'desktop' ? '/Users/test/Desktop' : '/elsewhere'),
  },
  clipboard: {},
  BrowserWindow: class {},
  ClipboardItem: class {},
  dialog: {},
}));

import { defaultSavePath } from './export';

describe('defaultSavePath', () => {
  it('默认落在桌面', () => {
    expect(defaultSavePath('SnapMate-test.png')).toBe('/Users/test/Desktop/SnapMate-test.png');
  });

  it('默认文件名带时间戳且为 PNG', () => {
    const path = defaultSavePath();
    expect(path.startsWith('/Users/test/Desktop/SnapMate-')).toBe(true);
    expect(path.endsWith('.png')).toBe(true);
  });
});

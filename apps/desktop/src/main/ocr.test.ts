import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OcrService } from './ocr';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** 假的识别器:每次调用拿到一个可以手动放行的 Promise,用来摆出"正在识别"的中间态 */
function fakeRecognizer() {
  const calls: Array<{ path: string; resolve: (text: string) => void; reject: (err: Error) => void }> = [];
  const recognize = vi.fn(
    (path: string) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ path, resolve, reject });
      }),
  );
  return { recognize, calls };
}

/** 等第 n 次识别真的开始(排队是异步启动的),返回那一行的句柄 */
async function started(calls: Awaited<ReturnType<typeof fakeRecognizer>>['calls'], n: number) {
  await vi.waitFor(() => expect(calls).toHaveLength(n));
  return calls[n - 1];
}

function setup(recognize: (path: string) => Promise<string>) {
  const dir = mkdtempSync(join(tmpdir(), 'snapmate-ocr-test-'));
  dirs.push(dir);
  return { dir, ocr: new OcrService({ dir: () => dir, recognize }) };
}

describe('OcrService 索引生命周期', () => {
  it('排队 → 识别完成 → 写入索引;之前是"没索引过"(null)', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { dir, ocr } = setup(recognize);
    expect(ocr.cachedText('1')).toBeNull();

    ocr.enqueue('1', '/tmp/a.png');
    expect(ocr.pendingCount()).toBe(1);
    const call = await started(calls, 1);
    expect(call.path).toBe('/tmp/a.png');
    expect(ocr.cachedText('1')).toBeNull();

    call.resolve('第一行\n第二行');
    await vi.waitFor(() => expect(ocr.cachedText('1')).toBe('第一行\n第二行'));
    expect(ocr.pendingCount()).toBe(0);
    expect(readdirSync(dir)).toEqual(['1.txt']);
  });

  it('幂等:已排队或已索引的条目不会重复识别', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    ocr.enqueue('1', '/tmp/a.png');
    ocr.enqueue('1', '/tmp/a.png');
    (await started(calls, 1)).resolve('text');
    await vi.waitFor(() => expect(ocr.cachedText('1')).toBe('text'));
    ocr.enqueue('1', '/tmp/a.png');
    await new Promise((r) => setTimeout(r, 10));
    expect(calls).toHaveLength(1);
  });

  it('串行:前一张没完成,后一张不开始;完成的顺序有通知', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    const indexed: string[] = [];
    ocr.onIndexed((id) => indexed.push(id));

    ocr.enqueue('1', '/tmp/a.png');
    ocr.enqueue('2', '/tmp/b.png');
    await started(calls, 1);
    expect(ocr.pendingCount()).toBe(2);

    calls[0].resolve('a');
    await started(calls, 2);
    expect(indexed).toEqual(['1']);

    calls[1].resolve('b');
    await vi.waitFor(() => expect(indexed).toEqual(['1', '2']));
    expect(ocr.cachedText('2')).toBe('b');
  });

  it('某一张识别失败:落空索引(不再重试),队列继续处理后面的', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ocr.enqueue('1', '/tmp/broken.png');
      ocr.enqueue('2', '/tmp/ok.png');
      await started(calls, 1);
      calls[0].reject(new Error('cannot read image'));
      await started(calls, 2);
      expect(ocr.cachedText('1')).toBe(''); // 空串 = 索引过但没有文字
      calls[1].resolve('ok');
      await vi.waitFor(() => expect(ocr.cachedText('2')).toBe('ok'));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('删除条目:已有索引被清掉,不再搜得到', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { dir, ocr } = setup(recognize);
    ocr.enqueue('1', '/tmp/a.png');
    (await started(calls, 1)).resolve('secret');
    await vi.waitFor(() => expect(ocr.cachedText('1')).toBe('secret'));

    ocr.forget('1');
    expect(ocr.cachedText('1')).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('识别进行中条目被删:迟到的结果直接丢弃,不留无主索引文件', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { dir, ocr } = setup(recognize);
    const indexed: string[] = [];
    ocr.onIndexed((id) => indexed.push(id));

    ocr.enqueue('1', '/tmp/a.png');
    await started(calls, 1);
    ocr.forget('1');
    calls[0].resolve('late text');

    await vi.waitFor(() => expect(indexed).toEqual(['1']));
    expect(ocr.cachedText('1')).toBeNull();
    expect(readdirSync(dir)).toEqual([]);
    expect(ocr.pendingCount()).toBe(0);
  });

  it('排队中(还没轮到)条目被删:根本不去识别', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    ocr.enqueue('1', '/tmp/a.png');
    ocr.enqueue('2', '/tmp/b.png');
    await started(calls, 1);
    ocr.forget('2');
    calls[0].resolve('a');
    await vi.waitFor(() => expect(ocr.pendingCount()).toBe(0));
    expect(calls).toHaveLength(1);
    expect(ocr.cachedText('2')).toBeNull();
  });

  it('监听器抛错不影响索引,也不拖垮队列', async () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      ocr.onIndexed(() => {
        throw new Error('listener blew up');
      });
      ocr.enqueue('1', '/tmp/a.png');
      ocr.enqueue('2', '/tmp/b.png');
      await started(calls, 1);
      calls[0].resolve('a');
      await started(calls, 2);
      calls[1].resolve('b');
      await vi.waitFor(() => expect(ocr.cachedText('2')).toBe('b'));
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('非纯数字的 id 直接忽略(历史 id 就是时间戳)', () => {
    const { recognize, calls } = fakeRecognizer();
    const { ocr } = setup(recognize);
    ocr.enqueue('../evil', '/tmp/a.png');
    expect(calls).toHaveLength(0);
    expect(ocr.pendingCount()).toBe(0);
  });
});

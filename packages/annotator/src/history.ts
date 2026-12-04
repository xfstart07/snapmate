import { apply, type Command, type Doc } from './index';

/**
 * 编辑器历史栈:past 存"撤销命令",future 存"重做命令"。
 * 纯引擎层,无 DOM/壳依赖,编辑器 store 直接持有。
 */
export class EditorStore {
  doc: Doc;
  past: Command[] = [];
  future: Command[] = [];

  constructor(doc: Doc) {
    this.doc = doc;
  }

  /** 提交一个变更;清空重做栈 */
  commit(cmd: Command): void {
    const applied = apply(this.doc, cmd);
    this.doc = applied.doc;
    this.past.push(applied.undo);
    this.future = [];
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undo(): boolean {
    const cmd = this.past.pop();
    if (!cmd) return false;
    const applied = apply(this.doc, cmd);
    this.doc = applied.doc;
    this.future.push(applied.undo);
    return true;
  }

  redo(): boolean {
    const cmd = this.future.pop();
    if (!cmd) return false;
    const applied = apply(this.doc, cmd);
    this.doc = applied.doc;
    this.past.push(applied.undo);
    return true;
  }
}

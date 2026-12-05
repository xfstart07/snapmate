import type { ScrollAction, ScrollBridge, ScrollViewState } from '@snapmate/shared';
import { iconButton, iconSvg } from '../../shared/icons';

declare global {
  interface Window {
    snapmateScroll: ScrollBridge;
  }
}

/**
 * 滚动截图控制条。只画 main 推来的状态,不推断流程:
 * armed(开始/取消)、running(帧数/已拼高度 + 停止)、stitching、error(文案 + 关闭)。
 */

const bridge = window.snapmateScroll;
const root = document.querySelector<HTMLDivElement>('#bar')!;

const glyph = document.createElement('span');
glyph.className = 'glyph';
glyph.innerHTML = iconSvg('scrollCapture');

const text = document.createElement('div');
text.className = 'text';
const title = document.createElement('b');
const subtitle = document.createElement('span');
text.append(title, subtitle);

const actions = document.createElement('div');
actions.className = 'actions';

const spinner = document.createElement('span');
spinner.className = 'spin';
spinner.hidden = true;

root.append(glyph, text, spinner, actions);

function button(
  name: Parameters<typeof iconButton>[0],
  action: ScrollAction,
  label: string,
  tip: string,
  className = '',
): HTMLButtonElement {
  const el = iconButton(name, { label, tip, className: className || undefined });
  el.dataset['action'] = action;
  el.addEventListener('click', () => bridge.action(action));
  return el;
}

const startButton = button('play', 'start', '开始滚动截图', '开始滚动截图', 'primary');
const stopButton = button('stop', 'stop', '停止', '停止并保留已拼接部分');
const cancelButton = button('close', 'cancel', '取消', '取消(Esc)', 'danger');
const closeButton = button('check', 'close', '关闭', '关闭');
// 主操作带文字:控制条上两个按钮,文字比图标更好认
startButton.append('开始');
stopButton.append('停止');

function setActions(list: HTMLElement[]): void {
  actions.replaceChildren(...list);
}

function render(state: ScrollViewState): void {
  // 窗口跨会话复用:上一次收起时加的 out 类必须在这里清掉,否则第二次会话
  // 整条控制条透明,挡板却还在吃点击
  root.classList.remove('out');
  root.dataset['state'] = state.kind;
  spinner.hidden = state.kind !== 'stitching';
  switch (state.kind) {
    case 'armed':
      title.textContent = '滚动截图';
      subtitle.textContent = '将自动滚动所选窗口,随时可停止';
      setActions([cancelButton, startButton]);
      break;
    case 'running':
      title.textContent = `第 ${state.frames} 帧 · 已拼 ${state.height} px`;
      subtitle.textContent = '正在自动滚动,到底会自己停';
      setActions([stopButton]);
      break;
    case 'stitching':
      title.textContent = '正在拼接…';
      subtitle.textContent = '马上就好';
      setActions([]);
      break;
    case 'error':
      title.textContent = '滚动截图失败';
      subtitle.textContent = state.message;
      setActions([closeButton]);
      break;
  }
}

bridge.onState(render);
bridge.onHide(() => {
  root.classList.add('out');
});
render({ kind: 'armed' });

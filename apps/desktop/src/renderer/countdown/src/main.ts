const total = Math.max(1, Number(new URLSearchParams(location.search).get('seconds')) || 3);
const num = document.querySelector<HTMLSpanElement>('#num')!;
const dial = document.querySelector<HTMLDivElement>('#dial')!;
let left = total;

function paint(): void {
  num.textContent = String(left);
  dial.style.setProperty('--left', String((left / total) * 100));
  // 换数字时重放入场:整段动画只在 textContent 变化后重新触发
  num.style.animation = 'none';
  void num.offsetWidth;
  num.style.animation = '';
}

paint();
const timer = window.setInterval(() => {
  left -= 1;
  if (left <= 0) {
    window.clearInterval(timer);
    return;
  }
  paint();
}, 1000);

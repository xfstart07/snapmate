// 滚动截图 e2e 的目标应用:另一个进程里的可滚动窗口。
// 必须是独立应用:picker 会过滤 SnapMate 自己的窗口,滚轮事件也要打到另一个 app 上才真实。
const { app, BrowserWindow } = require('electron');

const ROWS = 120; // 120 × 25px ≈ 3000px 内容,视口约 450px,足够滚十几帧

app.setName('Scroll Target');

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 420,
    height: 520,
    x: 60,
    y: 80,
    title: 'SnapMate Scroll Target',
    backgroundColor: '#ffffff',
  });
  win.setMenuBarVisibility(false);
  const rows = Array.from({ length: ROWS }, (_, i) => `<div class="row">row ${i}</div>`).join('');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>SnapMate Scroll Target</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; font-family: -apple-system, sans-serif; }
  #scroll { height: 100vh; overflow-y: auto; }
  header { position: sticky; top: 0; height: 40px; line-height: 40px; padding: 0 16px;
    background: #1f2430; color: #fff; font-size: 13px; font-weight: 600; }
  .row { height: 25px; line-height: 25px; padding: 0 16px; border-bottom: 1px solid #ececf2;
    font-size: 12px; color: #333; }
  .row:nth-child(2n) { background: #f6f7fb; }
</style></head>
<body><div id="scroll"><header>SnapMate Scroll Target</header>${rows}</div></body></html>`;
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
});

app.on('window-all-closed', () => app.quit());

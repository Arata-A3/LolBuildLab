// ヘッドレスの Chrome でページを開き、結果が出るのを待って画面を撮る（確認用）
import { spawn } from 'child_process';
import fs from 'fs';
const [url, out, w = 1440, h = 2600, dark = '0', clickRow = ''] = process.argv.slice(2);
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=9333', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${process.cwd()}/tools/.cache/prof-chrome`, 'about:blank']);
await new Promise((r) => setTimeout(r, 1500));
const list = await (await fetch('http://127.0.0.1:9333/json')).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.onopen = r);
let id = 0; const pending = {};
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending[m.id]) { pending[m.id](m.result); delete pending[m.id]; } else if (m.method === 'Runtime.consoleAPICalled' || m.method === 'Runtime.exceptionThrown') console.log('PAGE:', JSON.stringify(m.params).slice(0, 400)); };
const send = (method, params = {}) => new Promise((r) => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark === '1' ? 'dark' : 'light' }] });
await send('Page.navigate', { url });
const evalJs = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true })).result.value;
const t0 = Date.now();
while (Date.now() - t0 < 60000) { if (await evalJs("!!document.querySelector('#rank tbody tr[data-i]')")) break; await new Promise((r) => setTimeout(r, 300)); }
console.log('wait ms', Date.now() - t0, await evalJs("document.getElementById('resultNote').textContent"));
if (clickRow) { await evalJs(`document.querySelectorAll('#rank tbody tr')[${clickRow}].click()`); }
await new Promise((r) => setTimeout(r, 800));
const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
ws.close(); chrome.kill();

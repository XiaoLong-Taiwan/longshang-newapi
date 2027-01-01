/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nativeLanguage, nativeLabels, fitWindow, desktopPreferences, nativeFailure, createServerErrorLog } = require('./desktop-ui');

const primary = { x: 0, y: 24, width: 1280, height: 688 };
const external = { x: -1400, y: 0, width: 1400, height: 900 };

test('fits the initial window in the work area in logical pixels', () => {
  assert.deepEqual(fitWindow(null, primary, [primary]), { x: 100, y: 24, width: 1080, height: 688 });
  const scaled = { x: 50, y: 50, width: 853, height: 468 };
  assert.deepEqual(fitWindow(undefined, scaled, [scaled]), scaled);
});

test('preserves split windows, negative display coordinates and reclamps after unplugging', () => {
  const saved = { x: -1380, y: 100, width: 610, height: 530 };
  assert.deepEqual(fitWindow(saved, primary, [primary, external]), saved);
  assert.deepEqual(fitWindow(saved, primary, [primary]), { x:335, y:103, width:610, height:530 });
  assert.deepEqual(fitWindow({x:720,y:1,width:700,height:600}, primary, [primary]),
    { x:580,y:24,width:700,height:600 });
});

test('ignores corrupted settings while preserving the one-time tray hint flag', () => {
  assert.deepEqual(desktopPreferences('bogus'), {});
  assert.deepEqual(desktopPreferences('null'), {});
  assert.deepEqual(desktopPreferences(JSON.stringify({bounds:{x:'0',y:1,width:0,height:30}, language:'bad',trayExplained:true,extra:'private'})), {trayExplained:true});
  const prefs = {bounds:{x:30,y:30,width:650,height:500}, language:'zh-TW',trayExplained:true};
  assert.deepEqual(desktopPreferences(JSON.stringify(prefs)),prefs);
});

test('follows the UI language and supplies native help for each supported locale', () => {
  const languages = ['en','zh-CN','zh-TW','fr','ru','ja','vi'];
  assert.equal(nativeLanguage('zh-Hant-HK'),'zh-TW');
  assert.equal(nativeLanguage('zhTW'),'zh-TW');
  assert.equal(nativeLanguage('zhCN'),'zh-CN');
  assert.equal(nativeLanguage('ja-JP'),'ja');
  assert.equal(nativeLanguage('x-unknown'),'en');
  assert.equal(nativeLabels('en').show,'Show New API');
  assert.equal(nativeLabels('zh-TW').quit,'結束');
  for(const lang of languages){
    const labels = nativeLabels(lang);
    assert.match(labels.show,/New API/);
    assert.ok(labels.tray.includes(labels.quit));
    const startup = nativeFailure(labels,null,true);
    const crash = nativeFailure(labels,'port',false);
    assert.notEqual(startup.message,crash.message);
    assert.match(crash.detail,/3000/);
    assert.deepEqual(startup.buttons,[labels.quit,labels.logs]);
    for(const key of ['port','database','network','permission','config','memory','file','unknown']) {
      assert.ok(nativeFailure(labels,key,true).detail);
    }
  }
});

const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

async function startDesktop({ first = true, fail = false, choice = 0, packaged = false, http } = {}) {
  const state = { starts: 0, quits: 0, hints: [], errors: [], windows: [], signals: [] };
  const app = Object.assign(new EventEmitter(), {
    isPackaged: packaged,
    requestSingleInstanceLock: () => first,
    whenReady: () => Promise.resolve(),
    getLocale: () => 'en-GB',
    getPath: () => '/test-data',
    quit() {
      state.quits++;
      this.emit('before-quit', { preventDefault() {} });
    },
    exit() { state.exited = true; }
  });
  const ipcMain = new EventEmitter();
  const screen = Object.assign(new EventEmitter(), {
    getPrimaryDisplay: () => ({workArea: primary}),
    getAllDisplays: () => [{workArea: primary}]
  });
  class BrowserWindow extends EventEmitter {
    constructor({x, y, width, height}) {
      super();
      this.bounds = {x, y, width, height};
      this.visible = true;
      this.webContents = {mainFrame: {url: ''}};
      state.windows.push(this);
    }
    loadURL(url) { this.webContents.mainFrame.url = url + '/'; }
    isDestroyed() { return false; }
    isFullScreen() { return false; }
    isMinimized() { return false; }
    isMaximized() { return false; }
    getNormalBounds() { return this.bounds; }
    getBounds() { return this.bounds; }
    setBounds(value) { this.bounds = value; }
    hide() { this.visible = false; }
    show() { this.visible = true; }
    focus() { this.focused = true; }
  }
  const electron = {
    app, ipcMain, screen, BrowserWindow,
    Menu: { buildFromTemplate: (items) => items },
    Tray: class extends EventEmitter {
      setContextMenu(menu) { state.menu = menu; }
      setToolTip() {}
    },
    dialog: {
      showMessageBoxSync(_window, options) { state.hints.push(options); return choice; },
      async showMessageBox(options) { state.errors.push(options); return {response: 0}; }
    }
  };
  const child = Object.assign(new EventEmitter(), {
    stdout: Object.assign(new EventEmitter(), {resume() { state.draining = true; }}),
    stderr: new EventEmitter(),
    kill(signal) { state.signals.push(signal); this.emit('close', null); }
  });
  const mocks = {
    electron,
    fs: {
      readFileSync: () => JSON.stringify({language:'zh-TW'}),
      writeFileSync(_path, content) { state.saved = JSON.parse(content); },
      existsSync: () => true
    },
    child_process: {
      spawn() {
        state.starts++;
        if (fail) throw new Error('bind: address already in use');
        return child;
      }
    },
    http: http ?? {
      get(_options, callback) {
        queueMicrotask(() => callback({statusCode: 200}));
        return Object.assign(new EventEmitter(), {destroy() {}});
      }
    }
  };
  runInNewContext(readFileSync(require.resolve('./main.js'), 'utf8'), {
    __dirname, require: name => mocks[name] || require(name),
    setImmediate, setTimeout, clearTimeout, console: {log() {}, error() {}},
    process: {env: {}, platform: 'linux', resourcesPath: '/test'}
  });
  await new Promise(resolve => setImmediate(resolve));
  return { state, app, ipcMain, screen, child };
}

test('close hides once, language follows the local main frame and reactivation never restarts the server', async () => {
  const { state, app, ipcMain, screen } = await startDesktop();
  const [win] = state.windows;
  const close = () => win.emit('close', {preventDefault() {}});
  close();
  assert.equal(state.hints.length, 1);
  assert.match(state.hints[0].message, /系統匣/);
  assert.equal(state.saved.trayExplained, true);
  assert.equal(win.visible, false);
  app.emit('second-instance');
  assert.equal(win.visible, true);
  assert.equal(win.focused, true);
  close();
  assert.equal(state.hints.length, 1);
  state.menu[0].click();
  assert.equal(state.windows.length, 1);
  assert.equal(state.starts, 1);
  assert.equal(state.signals.length, 0);
  win.bounds = {x:-1200, y:15, width:600, height:600};
  screen.emit('display-removed');
  assert.ok(win.bounds.x >= 0 && win.bounds.y >= primary.y);
  ipcMain.emit('desktop:language', {senderFrame: {url:'https://example.org'}}, 'fr');
  assert.equal(state.menu[2].label, '結束');
  ipcMain.emit('desktop:language', {senderFrame: win.webContents.mainFrame}, 'ja');
  assert.equal(state.menu[2].label, '終了');
  assert.equal(state.saved.language, 'ja');
  state.menu[2].click();
  assert.deepEqual(state.signals, ['SIGTERM']);
  assert.equal(state.exited, true);
});

test('explicit quit on first close stops the service and a second process never starts it', async () => {
  const { state } = await startDesktop({choice:1});
  state.windows[0].emit('close', { preventDefault() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.exited, true);
  const second = await startDesktop({first:false});
  assert.equal(second.state.starts, 0);
  assert.equal(second.state.quits, 1);
});

test('startup errors use the saved language before any renderer opens', async () => {
  const { state } = await startDesktop({fail:true});
  assert.equal(state.windows.length, 0);
  assert.equal(state.errors.length, 1);
  assert.match(state.errors[0].message, /無法啟動/);
  assert.match(state.errors[0].detail, /連接埠 3000/);
  assert.equal(state.errors[0].buttons[1], '檢視完整日誌');
  assert.equal(state.quits, 1);
});

function pendingServer(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  return {
    requests,
    get(_options, respond) {
      const request = Object.assign(new EventEmitter(), {
        respond,
        destroy() { this.destroyed = true; },
      });
      requests.push(request);
      return request;
    },
  };
}

test('a timeout followed by a socket error retries once and success stops the backoff', async (t) => {
  const http = pendingServer(t);
  const { state } = await startDesktop({ http });
  const [first] = http.requests;
  first.emit('timeout');
  first.emit('error', new Error('reset'));
  assert.equal(first.destroyed, true);
  t.mock.timers.tick(100);
  assert.equal(http.requests.length, 2);
  http.requests[1].respond({ statusCode: 200 });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  assert.equal(http.requests.length, 2);
  assert.equal(state.windows.length, 1);
  assert.equal(state.errors.length, 0);
});

test('startup deadline closes an unresponsive request and reports one failure', async (t) => {
  const http = pendingServer(t);
  const { state } = await startDesktop({ http });
  t.mock.timers.tick(30_000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(http.requests[0].destroyed, true);
  assert.equal(state.errors.length, 1);
  assert.equal(state.quits, 1);
});

test('a child exit or app quit cancels the pending startup retry', async (t) => {
  const http = pendingServer(t);
  const first = await startDesktop({ http });
  http.requests[0].emit('error', new Error('not ready'));
  first.child.emit('close', 1);
  const second = await startDesktop({ http });
  second.app.quit();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  assert.equal(http.requests.length, 2);
  assert.equal(http.requests[1].destroyed, true);
  assert.equal(first.state.errors.length, 1);
  assert.equal(second.state.errors.length, 0);
});

test('server errors keep the newest bytes and discard incomplete leading UTF-8', () => {
  const log = createServerErrorLog(8);
  assert.equal(log.text(), '');
  const data = Buffer.from('舊錯誤');
  log.append(data.subarray(0, 5));
  log.append(data.subarray(5));
  assert.equal(log.text(), '錯誤');
  log.append(Buffer.from('!'));
  assert.equal(log.text(), '錯誤!');
  log.append(Buffer.from('a long error message'));
  assert.equal(log.text(), ' message');
});

test('server errors reassemble a split character and a split startup diagnosis', () => {
  const log = createServerErrorLog();
  const data = Buffer.from('連線失敗');
  log.append(data.subarray(0, 1));
  log.append(data.subarray(1));
  log.append(Buffer.from('\nbind: address'));
  log.append(Buffer.from(' already in use'));
  assert.equal(log.text(), '連線失敗\nbind: address already in use');
});


test('packaged launch drains stdout and crash diagnosis follows split stderr messages', async () => {
  const { child, state } = await startDesktop({ packaged: true });
  assert.equal(state.draining, true);
  child.stderr.emit('data', Buffer.from('bind: address'));
  child.stderr.emit('data', Buffer.from(' already in use'));
  child.emit('close', 1);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.errors.length, 1);
  assert.match(state.errors[0].detail, /連接埠 3000/);
});

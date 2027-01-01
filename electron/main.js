const { app, BrowserWindow, dialog, Tray, Menu, shell, screen, ipcMain } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');
const { nativeLanguage, nativeLabels, nativeFailure, desktopPreferences, fitWindow, createServerErrorLog } = require('./desktop-ui');

let mainWindow;
let serverProcess;
let tray = null;
const serverErrorLog = createServerErrorLog();
const PORT = 3000;
const DEV_FRONTEND_PORT = 5173; // Rsbuild dev server port

const loadPort = process.env.NODE_ENV === 'development' ? DEV_FRONTEND_PORT : PORT;
const appOrigin = `http://127.0.0.1:${loadPort}`;
let preferences = {};
let preferencePath;
let labels = nativeLabels('en');
let failureOpen = false;

function savePreferences() {
  if (!preferencePath) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    preferences.bounds = mainWindow.getNormalBounds();
  }
  try {
    fs.writeFileSync(preferencePath, JSON.stringify(preferences), { mode: 0o600 });
  } catch (error) {
    console.error('Could not save desktop preferences:', error.message);
  }
}

function visibleBounds(saved) {
  return fitWindow(saved, screen.getPrimaryDisplay().workArea,
    screen.getAllDisplays().map(display => display.workArea));
}

function keepWindowVisible() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() ||
      mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
  const current = mainWindow.getBounds();
  const fitted = visibleBounds(current);
  if (Object.keys(fitted).some(key => fitted[key] !== current[key])) {
    mainWindow.setBounds(fitted);
  }
}

// 保存日志到文件并打开
function saveAndOpenErrorLog() {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const logFileName = `new-api-crash-${timestamp}.log`;
    const logDir = app.getPath('logs');
    const logFilePath = path.join(logDir, logFileName);
    
    // 确保日志目录存在
    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }
    
    // 写入日志
    const logContent = `New API 崩溃日志
生成时间: ${new Date().toLocaleString('zh-CN')}
平台: ${process.platform}
架构: ${process.arch}
应用版本: ${app.getVersion()}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

完整错误日志:

${serverErrorLog.text()}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

日志文件位置: ${logFilePath}
`;
    
    fs.writeFileSync(logFilePath, logContent, 'utf8');
    
    // 打开日志文件
    shell.openPath(logFilePath).then((error) => {
      if (error) {
        console.error('Failed to open log file:', error);
        // 如果打开文件失败，至少显示文件位置
        shell.showItemInFolder(logFilePath);
      }
    });
    
    return logFilePath;
  } catch (err) {
    console.error('Failed to save error log:', err);
    return null;
  }
}

// 分析错误日志，识别常见错误并提供解决方案
function analyzeError(allLogs) {
  
  // 检测端口占用错误
  if (allLogs.includes('failed to start HTTP server') || 
      allLogs.includes('bind: address already in use') ||
      allLogs.includes('listen tcp') && allLogs.includes('bind: address already in use')) {
    return {
      code: 'port',
      type: '端口被占用',
      title: '端口 ' + PORT + ' 被占用',
      message: '无法启动服务器，端口已被其他程序占用',
      solution: `可能的解决方案：\n\n1. 关闭占用端口 ${PORT} 的其他程序\n2. 检查是否已经运行了另一个 New API 实例\n3. 使用以下命令查找占用端口的进程：\n   Mac/Linux: lsof -i :${PORT}\n   Windows: netstat -ano | findstr :${PORT}\n4. 重启电脑以释放端口`
    };
  }
  
  // 检测数据库错误
  if (allLogs.includes('database is locked') || 
      allLogs.includes('unable to open database')) {
    return {
      code: 'database',
      type: '数据文件被占用',
      title: '无法访问数据文件',
      message: '应用的数据文件正被其他程序占用',
      solution: '可能的解决方案：\n\n1. 检查是否已经打开了另一个 New API 窗口\n   - 查看任务栏/Dock 中是否有其他 New API 图标\n   - 查看系统托盘（Windows）或菜单栏（Mac）中是否有 New API 图标\n\n2. 如果刚刚关闭过应用，请等待 10 秒后再试\n\n3. 重启电脑以释放被占用的文件\n\n4. 如果问题持续，可以尝试：\n   - 退出所有 New API 实例\n   - 删除数据目录中的临时文件（.db-shm 和 .db-wal）\n   - 重新启动应用'
    };
  }
  
  // 检测权限错误
  if (allLogs.includes('permission denied') || 
      allLogs.includes('access denied')) {
    return {
      code: 'permission',
      type: '权限错误',
      title: '权限不足',
      message: '程序没有足够的权限执行操作',
      solution: '可能的解决方案：\n\n1. 以管理员/root权限运行程序\n2. 检查数据目录的读写权限\n3. 检查可执行文件的权限\n4. 在 Mac 上，检查安全性与隐私设置'
    };
  }
  
  // 检测网络错误
  if (allLogs.includes('network is unreachable') || 
      allLogs.includes('no such host') ||
      allLogs.includes('connection refused')) {
    return {
      code: 'network',
      type: '网络错误',
      title: '网络连接失败',
      message: '无法建立网络连接',
      solution: '可能的解决方案：\n\n1. 检查网络连接是否正常\n2. 检查防火墙设置\n3. 检查代理配置\n4. 确认目标服务器地址正确'
    };
  }
  
  // 检测配置文件错误
  if (allLogs.includes('invalid configuration') || 
      allLogs.includes('failed to parse config') ||
      allLogs.includes('yaml') || allLogs.includes('json') && allLogs.includes('parse')) {
    return {
      code: 'config',
      type: '配置错误',
      title: '配置文件错误',
      message: '配置文件格式不正确或包含无效配置',
      solution: '可能的解决方案：\n\n1. 检查配置文件格式是否正确\n2. 恢复默认配置\n3. 删除配置文件让程序重新生成\n4. 查看文档了解正确的配置格式'
    };
  }
  
  // 检测内存不足
  if (allLogs.includes('out of memory') || 
      allLogs.includes('cannot allocate memory')) {
    return {
      code: 'memory',
      type: '内存不足',
      title: '系统内存不足',
      message: '程序运行时内存不足',
      solution: '可能的解决方案：\n\n1. 关闭其他占用内存的程序\n2. 增加系统可用内存\n3. 重启电脑释放内存\n4. 检查是否存在内存泄漏'
    };
  }
  
  // 检测文件不存在错误
  if (allLogs.includes('no such file or directory') || 
      allLogs.includes('cannot find the file')) {
    return {
      code: 'file',
      type: '文件缺失',
      title: '找不到必需的文件',
      message: '缺少程序运行所需的文件',
      solution: '可能的解决方案：\n\n1. 重新安装应用程序\n2. 检查安装目录是否完整\n3. 确保所有依赖文件都存在\n4. 检查文件路径是否正确'
    };
  }
  
  return null;
}

async function showFailure(startup, error) {
  if (failureOpen || app.isQuitting) return;
  failureOpen = true;
  if (error) serverErrorLog.append('\n' + error.message);
  const cause = analyzeError(serverErrorLog.text());
  const options = nativeFailure(labels, cause?.code, startup);
  if (cause && preferences.language === 'zh-CN') {
    options.title = cause.title;
    options.detail = cause.message + '\n\n' + cause.solution;
  }
  try {
    const { response } = await dialog.showMessageBox(options);
    if (response === 1) {
      const logPath = saveAndOpenErrorLog();
      await dialog.showMessageBox({
        type: logPath ? 'info' : 'error',
        title: 'New API',
        message: logPath ? labels.saved : labels.failed,
        detail: logPath || '',
        buttons: [labels.quit]
      });
    }
  } finally {
    app.quit();
  }
}

function getBinaryPath() {
  const isDev = process.env.NODE_ENV === 'development';
  const platform = process.platform;

  if (isDev) {
    const binaryName = platform === 'win32' ? 'new-api.exe' : 'new-api';
    return path.join(__dirname, '..', binaryName);
  }

  let binaryName;
  switch (platform) {
    case 'win32':
      binaryName = 'new-api.exe';
      break;
    case 'darwin':
      binaryName = 'new-api';
      break;
    case 'linux':
      binaryName = 'new-api';
      break;
    default:
      binaryName = 'new-api';
  }

  return path.join(process.resourcesPath, 'bin', binaryName);
}

// Probe promptly on cold start, then back off while migrations are running.
function checkServerAvailability(port) {
  return new Promise((resolve, reject) => {
    const child = serverProcess;
    let pending;
    let retry;
    let delay = 100;
    let finished = false;
    const deadline = setTimeout(() => {
      finish(new Error(`Connection timeout on port ${port} after 30 seconds`));
    }, 30_000);

    function cancel() {
      finish(new Error('Server startup cancelled'));
    }

    function finish(error) {
      if (finished) return;
      finished = true;
      clearTimeout(deadline);
      clearTimeout(retry);
      app.off('before-quit', cancel);
      child?.off('close', cancel);
      child?.off('error', cancel);
      pending?.destroy();
      if (error) reject(error);
      else resolve();
    }

    function probe() {
      if (finished) return;
      const req = http.get({ hostname: '127.0.0.1', port, timeout: 10_000 }, () => {
        if (pending === req) finish();
      });
      pending = req;

      // destroy() on timeout may itself emit an error for the same socket.
      function retryOnce() {
        if (finished || pending !== req) return;
        pending = undefined;
        req.destroy();
        retry = setTimeout(probe, delay);
        delay = Math.min(delay * 2, 1000);
      }
      req.on('error', retryOnce);
      req.once('timeout', retryOnce);
    }

    app.once('before-quit', cancel);
    child?.once('close', cancel);
    child?.once('error', cancel);
    probe();
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const isDev = process.env.NODE_ENV === 'development';

    const userDataPath = app.getPath('userData');
    const dataDir = path.join(userDataPath, 'data');
    
    // 设置环境变量供 preload.js 使用
    process.env.ELECTRON_DATA_DIR = dataDir;
    
    if (isDev) {
      // 开发模式：假设开发者手动启动了 Go 后端和前端开发服务器
      // 只需要等待前端开发服务器就绪
      console.log('Development mode: skipping server startup');
      console.log('Please make sure you have started:');
      console.log('  1. Go backend: make build-tokenkit && CGO_ENABLED=1 go run main.go (port 3000)');
      console.log('  2. Frontend dev server: make dev-web (port 5173)');
      console.log('');
      console.log('Checking if servers are running...');
      
      // First check if both servers are accessible
      checkServerAvailability(DEV_FRONTEND_PORT)
        .then(() => {
          console.log('✓ Frontend dev server is accessible on port 5173');
          resolve();
        })
        .catch((err) => {
          console.error(`✗ Cannot connect to frontend dev server on port ${DEV_FRONTEND_PORT}`);
          console.error('Please make sure the frontend dev server is running:');
          console.error('  make dev-web');
          reject(err);
        });
      return;
    }

    // 生产模式：启动二进制服务器
    const env = { ...process.env, PORT: PORT.toString() };

    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    env.SQLITE_PATH = path.join(dataDir, 'new-api.db');
    
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📁 您的数据存储位置：');
    console.log('   ' + dataDir);
    console.log('   💡 备份提示：复制此目录即可备份所有数据');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const binaryPath = getBinaryPath();
    const workingDir = process.resourcesPath;
    
    console.log('Starting server from:', binaryPath);

    serverProcess = spawn(binaryPath, [], {
      env,
      cwd: workingDir
    });

    // A packaged GUI normally has no terminal. Drain stdout even when no
    // console is attached so a full pipe cannot stall the child process.
    if (!app.isPackaged || process.stdout?.isTTY) {
      serverProcess.stdout.on('data', (data) => console.log(`Server: ${data}`));
    } else {
      serverProcess.stdout.resume();
    }

    const echoErrors = !app.isPackaged || process.stderr?.isTTY;
    serverProcess.stderr.on('data', (data) => {
      serverErrorLog.append(data);
      if (echoErrors) console.error(`Server Error: ${data}`);
    });

    serverProcess.on('error', (err) => {
      console.error('Failed to start server:', err);
      reject(err);
    });

    serverProcess.once('close', (code) => {
      serverProcess = null;
      if (app.isQuitting) return;
      const error = new Error(`Server process exited with code ${code}`);
      if (!tray) {
        reject(error);
      } else {
        void showFailure(false, error);
      }
    });

    checkServerAvailability(PORT)
      .then(() => {
        console.log('✓ Backend server is accessible on port 3000');
        resolve();
      })
      .catch((err) => {
        console.error('✗ Failed to connect to backend server');
        reject(err);
      });
  });
}

function createWindow() {
  const isDev = process.env.NODE_ENV === 'development';
  mainWindow = new BrowserWindow({
    ...visibleBounds(preferences.bounds),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true
    },
    title: 'New API',
    icon: path.join(__dirname, 'icon.png')
  });

  mainWindow.loadURL(appOrigin);
  
  console.log(`Loading from: http://127.0.0.1:${loadPort}`);

  if (isDev) {
    mainWindow.webContents.openDevTools();
  }

  // Close to tray instead of quitting
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      if (!preferences.trayExplained) {
        const choice = dialog.showMessageBoxSync(mainWindow, {
          type: 'info', title: 'New API', message: labels.tray,
          buttons: [labels.hide, labels.quit], defaultId: 0, cancelId: 0
        });
        preferences.trayExplained = true;
        if (choice === 1) {
          setImmediate(() => app.quit());
          return;
        }
      }
      savePreferences();
      mainWindow.hide();
      if (process.platform === 'darwin') {
        app.dock.hide();
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showWindow() {
  if (!tray || app.isQuitting || failureOpen) return;
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  keepWindowVisible();
  mainWindow.show();
  mainWindow.focus();
  if (process.platform === 'darwin') app.dock.show();
}

function refreshTray() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    { label: labels.show, click: showWindow },
    { type: 'separator' },
    { label: labels.quit, click: () => app.quit() }
  ]);
  tray.setToolTip('New API');
  tray.setContextMenu(contextMenu);
}

function createTray() {
  // Use template icon for macOS (black with transparency, auto-adapts to theme)
  // Use colored icon for Windows
  const trayIconPath = process.platform === 'darwin'
    ? path.join(__dirname, 'tray-iconTemplate.png')
    : path.join(__dirname, 'tray-icon-windows.png');

  tray = new Tray(trayIconPath);

  refreshTray();
  tray.on('click', () => {
    if (mainWindow?.isVisible() && !mainWindow.isMinimized()) mainWindow.hide();
    else showWindow();
  });
}

async function startApplication() {
  preferencePath = path.join(app.getPath('userData'), 'desktop-window.json');
  try {
    preferences = desktopPreferences(fs.readFileSync(preferencePath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read desktop preferences:', error.message);
  }
  preferences.language ??= nativeLanguage(app.getLocale());
  labels = nativeLabels(preferences.language);
  ipcMain.on('desktop:language', (event, value) => {
    const frame = event.senderFrame;
    if (!frame || !mainWindow || mainWindow.isDestroyed() ||
        frame !== mainWindow.webContents.mainFrame ||
        !frame.url.startsWith(appOrigin + '/') ||
        typeof value !== 'string' || value.length > 32) return;
    const language = nativeLanguage(value);
    if (language === preferences.language) return;
    preferences.language = language;
    labels = nativeLabels(language);
    refreshTray();
    savePreferences();
  });
  screen.on('display-removed', keepWindowVisible);
  screen.on('display-metrics-changed', keepWindowVisible);
  await startServer();
  if (app.isQuitting || failureOpen) return;
  createTray();
  createWindow();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.whenReady().then(startApplication).catch(error => showFailure(true, error));
}

app.on('window-all-closed', () => {
  // Don't quit when window is closed, keep running in tray
  // Only quit when explicitly choosing Quit from tray menu
});

app.on('before-quit', (event) => {
  if (app.isQuitting) {
    if (serverProcess) event.preventDefault();
    return;
  }
  app.isQuitting = true;
  savePreferences();
  if (!serverProcess) return;
  event.preventDefault();
  const child = serverProcess;
  const forceExit = setTimeout(() => {
    child.kill('SIGKILL');
    app.exit();
  }, 5000);
  child.once('close', () => {
    clearTimeout(forceExit);
    app.exit();
  });
  child.kill('SIGTERM');
});

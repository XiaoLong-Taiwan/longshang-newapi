const { contextBridge, ipcRenderer } = require('electron');

// 获取数据目录路径（用于显示给用户）
// 优先使用主进程设置的真实路径，如果没有则回退到手动拼接
function getDataDirPath() {
  // 如果主进程已设置真实路径，直接使用
  if (process.env.ELECTRON_DATA_DIR) {
    return process.env.ELECTRON_DATA_DIR;
  }
}

contextBridge.exposeInMainWorld('electron', {
  isElectron: true,
  version: process.versions.electron,
  platform: process.platform,
  versions: process.versions,
  dataDir: getDataDirPath()
});

// Mirror only the app's public language tag. No IPC API is exposed to the page.
if (process.isMainFrame) {
  window.addEventListener('DOMContentLoaded', () => {
    const root = document.documentElement;
    const sendLanguage = () => {
      const lang = root.lang;
      if (lang && lang.length <= 32) ipcRenderer.send('desktop:language', lang);
    };
    new MutationObserver(sendLanguage).observe(root, { attributes: true, attributeFilter: ['lang'] });
    sendLanguage();
  }, { once: true });
}

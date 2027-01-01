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

// Native dialogs must work even when the local server never starts.
const messages = {
  en: {
    show: 'Show New API', hide: 'Hide', quit: 'Quit', logs: 'View full log',
    tray: 'New API keeps running in the tray or menu bar. Choose Quit from its menu to stop the server.',
    startup: 'New API could not start', crash: 'The New API server stopped unexpectedly',
    saved: 'Log saved', failed: 'The log could not be saved.',
    port: 'Port 3000 is in use. Close the other program or switch to the running New API window.',
    database: 'Cannot open the data file. Close other instances and check access to the data directory.',
    permission: 'Check permissions on the application and its data directory.',
    network: 'Check your network, firewall and proxy settings.',
    config: 'Check the format and values of the configuration file.',
    memory: 'Insufficient memory. Close unused applications and try again.',
    file: 'Required files are missing. Check the installation.',
    unknown: 'Open the log to review the error details.'
  },
  'zh-CN': {
    show: '显示 New API', hide: '隐藏', quit: '退出', logs: '查看完整日志',
    tray: 'New API 将在系统托盘或菜单栏中继续运行。如需停止服务，请从图标菜单选择「退出」。',
    startup: 'New API 启动失败', crash: 'New API 服务器异常退出',
    saved: '日志已保存', failed: '无法保存日志。',
    port: '端口 3000 已被占用，请关闭占用端口的程序或切换至已运行的 New API 窗口。',
    database: '无法打开数据文件，请关闭其他实例并检查数据目录的权限。',
    permission: '请检查应用和数据目录的权限。',
    network: '请检查网络连接、防火墙和代理设置。',
    config: '请检查配置文件格式和配置值。',
    memory: '内存不足，请关闭不用的程序后重试。',
    file: '缺少必要文件，请检查安装是否完整。',
    unknown: '请查看完整日志以了解错误详情。'
  },
  'zh-TW': {
    show: '顯示 New API', hide: '隱藏', quit: '結束', logs: '檢視完整日誌',
    tray: 'New API 會在系統匣或選單列繼續執行。若要停止服務，請從圖示選單選擇「結束」。',
    startup: 'New API 無法啟動', crash: 'New API 伺服器意外停止',
    saved: '日誌已儲存', failed: '無法儲存日誌。',
    port: '連接埠 3000 已被占用，請關閉占用該連接埠的程式，或切換到已開啟的 New API 視窗。',
    database: '無法開啟資料檔，請關閉其他執行個體並檢查資料目錄的權限。',
    permission: '請檢查應用程式與資料目錄的權限。',
    network: '請檢查網路連線、防火牆與代理伺服器設定。',
    config: '請檢查設定檔格式與設定值。',
    memory: '記憶體不足，請關閉未使用的程式再試一次。',
    file: '缺少必要檔案，請檢查安裝是否完整。',
    unknown: '請檢視完整日誌以瞭解錯誤詳情。'
  },
  fr: {
    show: 'Afficher New API', hide: 'Masquer', quit: 'Quitter', logs: 'Afficher le journal complet',
    tray: 'New API reste actif dans la zone de notification ou la barre des menus. Choisissez « Quitter » dans son menu pour arrêter le serveur.',
    startup: 'Impossible de démarrer New API', crash: 'Le serveur New API s’est arrêté de façon inattendue',
    saved: 'Journal enregistré', failed: 'Impossible d’enregistrer le journal.',
    port: 'Le port 3000 est utilisé. Fermez l’autre programme ou ouvrez la fenêtre New API déjà active.',
    database: 'Le fichier de données est inaccessible. Fermez les autres instances et vérifiez les droits d’accès.',
    permission: 'Vérifiez les autorisations de l’application et de son dossier de données.',
    network: 'Vérifiez le réseau, le pare-feu et le proxy.',
    config: 'Vérifiez le format et les valeurs du fichier de configuration.',
    memory: 'Mémoire insuffisante. Fermez les applications inutilisées et réessayez.',
    file: 'Des fichiers sont manquants. Vérifiez l’installation.',
    unknown: 'Consultez le journal pour connaître les détails de l’erreur.'
  },
  ja: {
    show: 'New API を表示', hide: '隠す', quit: '終了', logs: 'ログ全体を表示',
    tray: 'New API はシステムトレイまたはメニューバーで動作を続けます。サーバーを停止するにはアイコンのメニューで「終了」を選択してください。',
    startup: 'New API を起動できません', crash: 'New API サーバーが予期せず停止しました',
    saved: 'ログを保存しました', failed: 'ログを保存できませんでした。',
    port: 'ポート 3000 は使用中です。他のプログラムを閉じるか、起動済みの New API ウィンドウに切り替えてください。',
    database: 'データファイルを開けません。他のインスタンスを閉じ、アクセス権を確認してください。',
    permission: 'アプリとデータディレクトリの権限を確認してください。',
    network: 'ネットワーク、ファイアウォール、プロキシ設定を確認してください。',
    config: '構成ファイルの形式と値を確認してください。',
    memory: 'メモリが不足しています。不要なアプリを閉じて再試行してください。',
    file: '必要なファイルがありません。インストール内容を確認してください。',
    unknown: 'ログでエラーの詳細を確認してください。'
  },
  ru: {
    show: 'Показать New API', hide: 'Скрыть', quit: 'Выйти', logs: 'Открыть полный журнал',
    tray: 'New API продолжит работу в системном трее или строке меню. Чтобы остановить сервер, выберите «Выйти» в меню значка.',
    startup: 'Не удалось запустить New API', crash: 'Сервер New API неожиданно завершил работу',
    saved: 'Журнал сохранён', failed: 'Не удалось сохранить журнал.',
    port: 'Порт 3000 занят. Закройте другую программу или переключитесь на открытое окно New API.',
    database: 'Не удаётся открыть файл данных. Закройте другие экземпляры и проверьте права доступа.',
    permission: 'Проверьте права доступа к приложению и каталогу данных.',
    network: 'Проверьте сеть, брандмауэр и настройки прокси.',
    config: 'Проверьте формат и значения в файле конфигурации.',
    memory: 'Недостаточно памяти. Закройте ненужные приложения и повторите попытку.',
    file: 'Нет необходимых файлов. Проверьте установку.',
    unknown: 'Откройте журнал для просмотра сведений об ошибке.'
  },
  vi: {
    show: 'Hiện New API', hide: 'Ẩn', quit: 'Thoát', logs: 'Xem nhật ký đầy đủ',
    tray: 'New API tiếp tục chạy trong khay hệ thống hoặc thanh menu. Chọn “Thoát” từ menu biểu tượng để dừng máy chủ.',
    startup: 'Không thể khởi động New API', crash: 'Máy chủ New API đã dừng đột ngột',
    saved: 'Đã lưu nhật ký', failed: 'Không thể lưu nhật ký.',
    port: 'Cổng 3000 đang được sử dụng. Đóng chương trình kia hoặc chuyển sang cửa sổ New API đang chạy.',
    database: 'Không mở được tệp dữ liệu. Đóng các phiên bản khác và kiểm tra quyền truy cập thư mục dữ liệu.',
    permission: 'Kiểm tra quyền của ứng dụng và thư mục dữ liệu.',
    network: 'Kiểm tra mạng, tường lửa và cài đặt proxy.',
    config: 'Kiểm tra định dạng và giá trị trong tệp cấu hình.',
    memory: 'Không đủ bộ nhớ. Đóng các ứng dụng không dùng rồi thử lại.',
    file: 'Thiếu tệp cần thiết. Kiểm tra bản cài đặt.',
    unknown: 'Mở nhật ký để xem chi tiết lỗi.'
  }
};

function nativeLanguage(value) {
  if (typeof value !== 'string') return 'en';
  const locale = value.trim().replaceAll('_', '-').toLowerCase();
  if (/^zh-?(tw|hk|mo|hant)(-|$)/.test(locale)) return 'zh-TW';
  if (locale === 'zhcn' || locale === 'zh' || locale.startsWith('zh-')) return 'zh-CN';
  const [base] = locale.split('-');
  return Object.hasOwn(messages, base) ? base : 'en';
}

function nativeLabels(value) {
  return messages[nativeLanguage(value)];
}

function nativeFailure(labels, reason, startup) {
  return {
    type: 'error', title: 'New API',
    message: startup ? labels.startup : labels.crash,
    detail: labels[reason] || labels.unknown,
    buttons: [labels.quit, labels.logs], defaultId: 0, cancelId: 0
  };
}

function validBounds(rect) {
  return rect && [rect.width, rect.height, rect.x, rect.y].every(Number.isSafeInteger)
    && rect.width > 0 && rect.height > 0;
}

function desktopPreferences(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  const state = {};
  if (validBounds(data?.bounds)) {
    const {x, y, width, height} = data.bounds;
    state.bounds = {x, y, width, height};
  }
  if (typeof data?.language === 'string' && Object.hasOwn(messages, data.language)) state.language = data.language;
  if (data?.trayExplained === true) state.trayExplained = true;
  return state;
}

// Electron bounds and workArea are both in device-independent pixels.
function fitWindow(saved, primary, workAreas) {
  let area = primary;
  let overlap = 0;
  if (validBounds(saved)) {
    for (const candidate of workAreas) {
      const width = Math.min(saved.x + saved.width, candidate.x + candidate.width) - Math.max(saved.x, candidate.x);
      const height = Math.min(saved.y + saved.height, candidate.y + candidate.height) - Math.max(saved.y, candidate.y);
      if (width > 0 && height > 0 && width * height > overlap) {
        overlap = width * height;
        area = candidate;
      }
    }
  } else {
    saved = null;
  }
  const width = Math.min(area.width, Math.max(320, saved?.width ?? 1080));
  const height = Math.min(area.height, Math.max(280, saved?.height ?? 720));
  const x = overlap ? saved.x : area.x + Math.floor((area.width - width) / 2);
  const y = overlap ? saved.y : area.y + Math.floor((area.height - height) / 2);
  return {
    x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
    width, height
  };
}

// Keep the newest stderr bytes without retaining large incoming buffers or
// decoding partial UTF-8 characters on every IPC read.
function createServerErrorLog(capacity = 256 * 1024) {
  const buffer = Buffer.alloc(capacity);
  let offset = 0;
  let size = 0;
  return {
    append(data) {
      const chunk = typeof data === 'string' ? Buffer.from(data) : data;
      if (chunk.length >= capacity) {
        chunk.copy(buffer, 0, chunk.length - capacity);
        offset = 0;
        size = capacity;
        return;
      }
      const written = chunk.copy(buffer, offset);
      if (written < chunk.length) chunk.copy(buffer, 0, written);
      offset = (offset + chunk.length) % capacity;
      size = Math.min(capacity, size + chunk.length);
    },
    text() {
      if (size < capacity) return buffer.toString('utf8', 0, size);
      const tail = Buffer.concat([buffer.subarray(offset), buffer.subarray(0, offset)]);
      let start = 0;
      // The byte budget can cut into a multibyte character.
      while (start < size && (tail[start] & 0xc0) === 0x80) start++;
      return tail.toString('utf8', start);
    }
  };
}

module.exports = {nativeLanguage, nativeLabels, nativeFailure, desktopPreferences, fitWindow, createServerErrorLog};

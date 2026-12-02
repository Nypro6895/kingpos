'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, session, safeStorage, screen, shell } = require('electron');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { validConfig, allowedPage, allowedCustomerDisplay } = require('./policy.cjs');
const { Vault } = require('./vault.cjs');
const { OfflineShell } = require('./offline-shell.cjs');
const { UpdatePlan } = require('./update-plan.cjs');
const { prepareUpdateInstaller, launchUpdateInstaller } = require('./update-installer.cjs');
const { receiptHtml } = require('./checkin-receipt.cjs');
const { createReceiptPrinter } = require('./receipt-print.cjs');
const config = validConfig({ ...require('./config.json'), ...(!app.isPackaged && process.env.KINGPOS_DESKTOP_TEST_ORIGIN ? { origin: process.env.KINGPOS_DESKTOP_TEST_ORIGIN, channel: 'test', updates: false } : {}) });
// Stable across upgrades; never inside the installation directory. Test and
// production have separate profiles and cannot accidentally share credentials.
const profile = config.channel === 'test' ? 'KingPOS Portable Test' : 'KingPOS Portable';
app.setPath('userData', !app.isPackaged && config.channel === 'test' && process.env.KINGPOS_DESKTOP_TEST_PROFILE || join(app.getPath('appData'), profile));
app.setPath('sessionData', app.getPath('userData'));
const originId = createHash('sha256').update(config.origin).digest('hex').slice(0, 20);
let offlineShell, recoveryTimer, openingPos = false;
let win, customerWindow, displayToken, vault, updater, updateReady = false, installing = false;
let updatePlan, updateVersion = '', updatePhase = 'unavailable', updateMessage = '', checkingUpdate = false;
let updateCheckPromise, updateDownloadPromise, installRequest, updateProgress = 0;
let receiptPrinter;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('KingPOS could not open', 'Your saved tickets have not been deleted. Please contact support.\n' + error.message);
    app.quit();
  });
}
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { clearInterval(recoveryTimer); receiptPrinter?.cancel(); vault?.close(); offlineShell?.close(); });
function trusted(event) {
  return win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame && allowedPage(event.senderFrame.url, config.origin);
}
function displayPage(url) {
  return allowedCustomerDisplay(url, config.origin);
}
function trustedDisplay(event) {
  return customerWindow && event.sender === customerWindow.webContents && event.senderFrame === customerWindow.webContents.mainFrame && displayPage(event.senderFrame.url);
}
function closeDisplay() { customerWindow?.destroy(); customerWindow = null; }
async function openDisplay() {
  // This window enrolls through its own Customer cookie and a one-use code.
  if (customerWindow && !customerWindow.isDestroyed()) { customerWindow.show(); customerWindow.focus(); return; }
  const current = screen.getDisplayMatching(win.getBounds());
  const other = screen.getAllDisplays().find(item => item.id !== current.id);
  customerWindow = new BrowserWindow({ title: 'Customer Display', width: 1100, height: 800, show: false,
    ...(other ? { x: other.workArea.x + 24, y: other.workArea.y + 24, width: Math.min(1100, other.workArea.width - 48), height: Math.min(800, other.workArea.height - 48), fullscreen: true } : {}),
    autoHideMenuBar: true, backgroundColor: '#102d2a',
    webPreferences: { session: win.webContents.session, preload: join(__dirname, 'display-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, devTools: !app.isPackaged } });
  const display = customerWindow;
  display.setMenu(null);
  display.once('ready-to-show', () => display.show());
  display.on('closed', () => { if (customerWindow === display) customerWindow = null; });
  display.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  display.webContents.on('will-navigate', (event, url) => { if (!displayPage(url)) event.preventDefault(); });
  display.webContents.on('will-redirect', (event, url) => { if (!displayPage(url)) event.preventDefault(); });
  display.webContents.on('will-attach-webview', event => event.preventDefault());
  try { await display.loadURL(config.origin + '/pos/portable/display'); }
  catch { closeDisplay(); throw Error('Connect once to prepare the customer screen, then try again.'); }
}
async function start() {
  let printingReceipt = false;
  const printedCheckins = new Set();
  ipcMain.handle('kingpos:print-checkin', async (event, receipt) => {
    if (!trustedDisplay(event)) throw Error('Access denied');
    const printKey = `${displayToken}:${receipt?.visitId}`;
    if (printedCheckins.has(printKey) && receipt?.reprint !== true) return;
    if (printingReceipt) throw Error('Printer is busy. Please retry.');
    const html = receiptHtml(receipt);
    printingReceipt = true;
    const printWindow = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      await printWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      const printers = await printWindow.webContents.getPrintersAsync();
      if (!printers.some(printer => printer.isDefault)) throw Error('Set your receipt printer as the Windows default printer, then retry.');
      await new Promise((resolve, reject) => printWindow.webContents.print({ silent: true, printBackground: true, color: false, margins: { marginType: 'none' }, pageSize: { width: receipt.printSettings?.paperWidth === 58 ? 58000 : 80000, height: 160000 } }, (ok, reason) => ok ? resolve() : reject(Error(reason || 'Receipt printing failed. Please retry.'))));
      printedCheckins.add(printKey);
      if (printedCheckins.size > 1000) printedCheckins.delete(printedCheckins.values().next().value);
    } finally { printWindow.destroy(); printingReceipt = false; }
  });
  app.setAppUserModelId(config.channel === 'test' ? 'com.kingpos.portable.test' : 'com.kingpos.portable');
  if (!safeStorage.isEncryptionAvailable()) throw Error('Windows secure storage is unavailable.');
  vault = new Vault(join(app.getPath('userData'), 'data', originId), safeStorage);
  const partition = session.fromPartition(`persist:portable-${originId}`);
  offlineShell = new OfflineShell(join(app.getPath('userData'), 'data', originId), safeStorage, config.origin,
    request => {
      if (!app.isPackaged && process.env.KINGPOS_DESKTOP_TEST_OFFLINE === '1') return Promise.reject(Error('Test network disconnected'));
      const sameOrigin = new URL(request.url).origin === config.origin;
      const headers = new Headers(request.headers);
      if (sameOrigin && !['GET','HEAD'].includes(request.method) && request.initiatorOrigin === config.origin) headers.set('Origin', config.origin);
      return partition.fetch(sameOrigin ? new Request(request, {credentials:'include', headers}) : request, { bypassCustomProtocolHandlers: true });
    });
  receiptPrinter = createReceiptPrinter({ BrowserWindow, session, offlineShell, vault });
  ipcMain.handle('kingpos:receipt-print', async (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    if (request?.method === 'readiness') return offlineShell.printReadiness(request.scope);
    if (request?.method === 'print') {
      if (installing) throw Error('Finish the Windows update before printing.');
      return receiptPrinter.print(request.job);
    }
    throw Error('Invalid receipt action');
  });
  // Restore only the app's own session cookies, encrypted under this Windows user.
  // Explicit sign-out removes them through the same cookie change listener.
  const names = ['kingpos-portable-pos-key-id', 'kingpos-portable-pos-session', 'kingpos-workspace-device'];
  for (const name of names) {
    const saved = offlineShell.meta('cookie:' + name);
    const current = (await partition.cookies.get({url:config.origin,name}))[0];
    if (current) offlineShell.setMeta('cookie:' + name, {url:config.origin, name, value:current.value, path:current.path, httpOnly:current.httpOnly, secure:current.secure, sameSite:current.sameSite});
    else if (saved) await partition.cookies.set(saved);
  }
  partition.cookies.on('changed', (_event, cookie, cause, removed) => {
    if (!names.includes(cookie.name) || ![new URL(config.origin).hostname, '.' + new URL(config.origin).hostname].includes(cookie.domain)) return;
    if (removed && cause === 'overwrite') return;
    offlineShell.setMeta('cookie:' + cookie.name, removed ? null : {url:config.origin, name:cookie.name, value:cookie.value, path:cookie.path, httpOnly:cookie.httpOnly, secure:cookie.secure, sameSite:cookie.sameSite});
  });
  // Native storage owns the installed shell; retire the evictable browser worker.
  await partition.clearStorageData({storages:['serviceworkers','cachestorage']});
  partition.protocol.handle(new URL(config.origin).protocol.slice(0,-1), request => offlineShell.handle(request));
  ipcMain.handle('kingpos:offline-prepare', (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    return offlineShell.prepare(request.scope, Array.isArray(request.assets) ? request.assets.slice(0, 500) : []).then(() => displayToken ? offlineShell.prepare(request.scope, [], '/pos/customer-display?token=' + encodeURIComponent(displayToken)) : undefined);
  });
  ipcMain.handle('kingpos:web-update-prepare', (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    return offlineShell.prepareUpdate(request?.scope, request?.deploymentId);
  });
  ipcMain.on('kingpos:offline-lock', event => {
    if (!trusted(event)) { event.returnValue = false; return; }
    receiptPrinter?.cancel(); offlineShell.lock(); event.returnValue = true;
  });

  if (!app.isPackaged && process.env.KINGPOS_DESKTOP_TEST_OFFLINE === '1') {
    partition.enableNetworkEmulation({ offline: true });
  }
  const canFullscreen = (wc, permission) => permission === 'fullscreen' &&
    ((wc === win?.webContents && allowedPage(wc.getURL(), config.origin)) || (wc === customerWindow?.webContents && displayPage(wc.getURL())));
  partition.setPermissionRequestHandler((wc, permission, callback) => callback(canFullscreen(wc, permission)));
  partition.setPermissionCheckHandler((wc, permission) => canFullscreen(wc, permission));
  partition.on('will-download', event => event.preventDefault());
  ipcMain.on('kingpos:storage', (event, request) => {
    try {
      if (!trusted(event)) throw Error('Access denied');
      if (!['get', 'set', 'remove'].includes(request?.method)) throw Error('Invalid action');
      event.returnValue = { ok: true, value: vault[request.method](request.key, request.value) };
    } catch { event.returnValue = { ok: false }; }
  });
  ipcMain.handle('kingpos:operations', (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    if (request?.method === 'list') return vault.list(request.scope);
    if (request?.method === 'checkpoint') return vault.checkpoint(request.scope, request.key);
    if (request?.method === 'save') return vault.save(request.operation);
    throw Error('Invalid action');
  });
  ipcMain.handle('kingpos:display', async (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    if (request?.method === 'pair') {
      const token = request.token;
      if (token !== null && (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,200}$/.test(token))) throw Error('Invalid display identity');
      // Retain the old IPC shape for hosted web compatibility. A draft bearer
      // no longer grants customer access; the display enters a pairing code.
      if (token === null) closeDisplay();
      displayToken = null;
      return;
    }
    if (request?.method === 'open') return openDisplay();
    if (request?.method === 'close') { closeDisplay(); return; }
    throw Error('Invalid action');
  });
  ipcMain.handle('kingpos:fullscreen', (event, toggle) => {
    if (!trusted(event) && !trustedDisplay(event)) throw Error('Access denied');
    const target = BrowserWindow.fromWebContents(event.sender);
    if (toggle === true) target.setFullScreen(!target.isFullScreen());
    return target.isFullScreen();
  });
  updatePlan = new UpdatePlan(join(app.getPath('userData'), 'update-plan-' + originId + '.json'));
  updatePlan.set('', null); // Retire appointments from older versions.
  ipcMain.handle('kingpos:update', async (event, request) => {
    if (!trusted(event)) throw Error('Access denied');
    if (request?.method === 'state') return updateState();
    if (request?.method === 'later') { updatePlan.set('', null); return updateState(); }
    if (request?.method === 'download') { await downloadUpdate(); return updateState(); }
    if (request?.method === 'now') { await requestUpdateInstall(true); return updateState(); }
    throw Error('Invalid action');
  });
  ipcMain.handle('kingpos:retry-open', event => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        new URL(event.senderFrame.url).pathname !== new URL(pathToFileURL(join(__dirname, 'unavailable.html')).href).pathname ||
        !event.senderFrame.url.startsWith('file:')) throw Error('Access denied');
    return loadPos();
  });
  ipcMain.handle('kingpos:application-action', async (event, action) => {
    if (!trusted(event)) throw Error('Access denied');
    if (action === 'minimize') { win.minimize(); return; }
    if (['zoomIn', 'zoomOut', 'resetZoom'].includes(action)) {
      const zoom = win.webContents.getZoomLevel();
      win.webContents.setZoomLevel(action === 'resetZoom' ? 0 : Math.max(-3, Math.min(3, zoom + (action === 'zoomIn' ? 0.5 : -0.5))));
      return;
    }
    if (!['help', 'reopen', 'offline', 'updates', 'about'].includes(action)) throw Error('Invalid action');
    const item = Menu.getApplicationMenu()?.getMenuItemById('portable-' + action);
    if (!item?.click) throw Error('Application action unavailable');
    await item.click(item, win);
  });
  ipcMain.on('kingpos:menu' , event => { if (trusted(event)) Menu.getApplicationMenu()?.popup({ window: win }); });
  win = new BrowserWindow({ width: 1440, height: 960, minWidth: 900, minHeight: 650,
    title: profile, backgroundColor: '#f5f7fa', show: false, autoHideMenuBar: true,
    webPreferences: { session: partition, preload: join(__dirname, 'preload.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false, devTools: !app.isPackaged } });
  win.once('ready-to-show', () => win.show());
  win.on('closed', closeDisplay);
  win.on('enter-full-screen', () => win.webContents.send('kingpos:fullscreen-state', true));
  win.on('leave-full-screen', () => win.webContents.send('kingpos:fullscreen-state', false));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!allowedPage(url, config.origin)) event.preventDefault(); });
  win.webContents.on('will-redirect', (event, url) => { if (!allowedPage(url, config.origin)) event.preventDefault(); });
  win.webContents.on('will-attach-webview', event => event.preventDefault());
  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F5' || ((input.control || input.meta) && input.key.toLowerCase() === 'r')) event.preventDefault();
  });
  win.webContents.on('render-process-gone', () => { void showUnavailable('KingPOS stopped unexpectedly. Saved tickets remain on this device.'); });
  // Older web clients retain their beforeunload guard. Never override it silently.
  win.webContents.on('will-prevent-unload', event => {
    const response = dialog.showMessageBoxSync(win, { type: 'question', buttons: ['Keep working', 'Close app'], defaultId: 0, cancelId: 0,
      message: 'A ticket is still open.', detail: 'Save it for later before closing if this version has not saved it automatically.' });
    if (response === 1) event.preventDefault();
  });
  setupMenu();
  win.setMenuBarVisibility(false);
  await loadPos();
  setupUpdater();
}
async function loadPos() {
  if (openingPos || !win || win.isDestroyed()) return;
  openingPos = true; clearInterval(recoveryTimer);
  try { await win.loadURL(config.origin + '/pos/portable'); }
  catch (error) {
    if (error.code === 'ERR_ABORTED' || error.errno === -3) return;
    await showUnavailable('Connect to open KingPOS or sign in again. Your saved tickets remain on this device.');
  } finally { openingPos = false; }
}
async function showUnavailable(message) {
  if (!win || win.isDestroyed()) return;
  await win.loadFile(join(__dirname, 'unavailable.html'), { query: { message } });
  win.show();
  clearInterval(recoveryTimer);
  recoveryTimer = setInterval(async () => {
    if (openingPos || !win || win.isDestroyed() || !win.webContents.getURL().startsWith('file:')) return;
    try {
      const response = await win.webContents.session.fetch(config.origin + '/api/pos/connection', {cache:'no-store', signal:AbortSignal.timeout(4000)});
      if (response.ok && (await response.json()).available === true) await loadPos();
    } catch { /* Keep the recovery screen usable while the server is unavailable. */ }
  }, 10000);
  recoveryTimer.unref();
}
function setupMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'KingPOS', submenu: [
      { id: 'portable-help', label: 'Help / Hướng dẫn sử dụng', click: async () => {
        try { await shell.openExternal('https://reylumi.com/help/windows-portable'); }
        catch { await dialog.showMessageBox(win, { message: 'Help could not open / Không mở được hướng dẫn', detail: 'Connect to the internet and open https://reylumi.com/help/windows-portable in your browser. / Kết nối internet và mở địa chỉ này trong trình duyệt.' }); }
      } },
      { id: 'portable-reopen', label: 'Open POS again', click: async () => {
        const { response } = await dialog.showMessageBox(win, { buttons: ['Cancel', 'Open'], defaultId: 0, cancelId: 0, message: 'Open POS again?', detail: 'Saved tickets will remain on this device.' });
        if (response === 1) await loadPos();
      } },
      { id: 'portable-offline', label: 'Offline readiness', click: () => dialog.showMessageBox(win, { message: offlineShell.cached('/pos/portable') ? 'Ready for offline use' : 'Offline setup is not finished', detail: offlineShell.cached('/pos/portable') ? 'You can close and reopen this app without internet. Saved tickets will upload when the POS server is available.' : 'Connect to your POS server, sign in and keep the POS open while its files are saved.' }) },
      { id: 'portable-updates', label: 'Check for updates', click: () => checkUpdate(true) },
      { label: 'Download and install update', click: async () => {
        await requestUpdateInstall();
        if (updateMessage && win && !win.isDestroyed()) await dialog.showMessageBox(win, { message: updateMessage });
      } },
      { id: 'portable-about', label: 'About KingPOS', click: () => dialog.showMessageBox(win, { message: `${profile} ${app.getVersion()}`, detail: config.channel === 'test' ? 'Test version. Connects to the test server; not a production release.' : 'Windows · one checkout. Saved tickets stay on this Windows account.' }) },
      { type: 'separator' }, { role: 'quit', label: 'Close app' },
    ] }, { label: 'View', submenu: [{ role: 'togglefullscreen' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
  ]));
}
function updateState() {
  return { phase: updatePhase, version: updateVersion, currentVersion: app.getVersion(), progress: updateProgress, scheduledAt: null, message: updateMessage };
}
function setupUpdater() {
  if (!app.isPackaged || (!config.updates && config.channel !== 'online') || (config.channel === 'release' && !config.publisher)) return;
  updater = require('electron-updater').autoUpdater;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  updater.disableWebInstaller = true;
  if (config.channel === 'test' || config.channel === 'online') updater.disableDifferentialDownload = true;
  // The existing unsigned Online channel uses a checksum-verified installer
  // from Reylumi, initiated by the user. Signed release policy stays enforced.
  if (config.channel === 'online') updater.setFeedURL({ provider: 'generic', url: config.origin + '/api/pos/windows-update/' });
  updatePhase = 'idle';
  updater.on('error', () => { updateMessage = 'Unable to update. Check your internet connection and try again. Your current version has been kept.'; });
  updater.on('download-progress', value => { updateProgress = Math.max(0, Math.min(100, Math.round(value.percent || 0))); });
  updater.on('update-downloaded', () => { updateReady = true; updateProgress = 100; updatePhase = 'ready'; updateMessage = ''; });
  void checkUpdate(false);
  setInterval(() => void checkUpdate(false), 30 * 60 * 1000).unref();
}
async function checkUpdate(manual) {
  if (!updater) {
    if (manual) await dialog.showMessageBox(win, { message: 'Automatic updates are unavailable for this edition.', detail: 'Download the latest Windows installer from ' + config.origin + '/download/windows. Your saved tickets will be kept.' });
    return;
  }
  if (installing) return;
  if (!updateReady && !updateDownloadPromise) {
    if (!checkingUpdate) {
      checkingUpdate = true;
      updateCheckPromise = (async () => {
        try {
          updatePhase = 'checking'; updateMessage = '';
          const result = await updater.checkForUpdates();
          if (!result?.isUpdateAvailable) { updateVersion = ''; updatePhase = 'idle'; return; }
          updateVersion = result.updateInfo.version; updatePhase = 'available'; updateProgress = 0;
        } catch { updatePhase = 'error'; updateMessage = 'Could not check for updates. Check your internet connection and try again.'; }
        finally { checkingUpdate = false; }
      })();
    }
    await updateCheckPromise;
  }
  if (!manual) return;
  if (updateDownloadPromise) { await dialog.showMessageBox(win, { message: 'Downloading the update.', detail: `${updateProgress}% complete. You can keep working.` }); return; }
  if (updatePhase === 'error') { await dialog.showMessageBox(win, { message: updateMessage }); return; }
  if (!updateVersion) { await dialog.showMessageBox(win, { message: 'Windows app is up to date.', detail: `Installed version: ${app.getVersion()}.` }); return; }
  const { response } = await dialog.showMessageBox(win, { buttons: ['Keep current version', 'Update and restart'], defaultId: 0, cancelId: 0,
    message: `KingPOS ${updateVersion} is available.`, detail: 'KingPOS will download the update, save your work, install and reopen. Windows may ask you to approve the installer.' });
  if (response === 1) {
    await requestUpdateInstall(true);
    if (updatePhase !== 'installing' && updateMessage && win && !win.isDestroyed()) await dialog.showMessageBox(win, { message: updateMessage });
  }
}
async function downloadUpdate() {
  if (!updater || updateReady) return;
  if (updateDownloadPromise) return updateDownloadPromise;
  // Check once if this is the first user action. Failed discovery never starts
  // a download with stale metadata.
  if (!updateVersion || updatePhase === 'error' || checkingUpdate) await checkUpdate(false);
  if (!updateVersion || updatePhase === 'error') return;
  if (updateReady) return;
  if (updateDownloadPromise) return updateDownloadPromise;
  updatePhase = 'downloading'; updateProgress = 0; updateMessage = '';
  updateDownloadPromise = (async () => {
    try { await updater.downloadUpdate(); updateMessage = 'Download complete. Choose Update and restart to install.'; }
    catch { updatePhase = 'error'; updateMessage = 'Download failed. Your current version has been kept. Try again when connected.'; }
  })();
  try { await updateDownloadPromise; }
  finally { updateDownloadPromise = null; }
}
function requestUpdateInstall(confirmed = false) {
  if (!installRequest) installRequest = installUpdate(confirmed).finally(() => { installRequest = null; });
  return installRequest;
}
async function installUpdate(confirmed = false, scheduled = false) {
  if (installing) return;
  if (!updater) { updateMessage = 'Updates are unavailable for this edition. Download the Windows app from ' + config.origin + '/download/windows.'; return; }
  if (updateDownloadPromise) await updateDownloadPromise;
  if (!updateReady) {
    await checkUpdate(false);
    if (!updateVersion || updatePhase === 'error') { if (!updateMessage) updateMessage = 'Windows app is up to date.'; return; }
    if (!confirmed) {
      const { response } = await dialog.showMessageBox(win, { buttons: ['Keep current version', 'Download and install'], defaultId: 0, cancelId: 0,
        message: `Download and install KingPOS ${updateVersion}?`, detail: 'KingPOS will save your work, back up saved tickets and reopen after installation. Windows may ask you to approve the installer.' });
      if (response !== 1) return;
      confirmed = true;
    }
    await downloadUpdate();
    if (!updateReady) return;
  }
  if (receiptPrinter?.isBusy()) { updatePhase = 'blocked'; updateMessage = 'Finish or close the printer dialog, then choose Retry update.'; return; }
  if (vault.pending()) { updatePhase = 'blocked'; updateMessage = 'Saved tickets are still uploading. Keep KingPOS open, then choose Retry update.'; return; }
  if (!confirmed) {
    const { response } = await dialog.showMessageBox(win, { buttons: ['Later', 'Update now'], defaultId: 0, cancelId: 0, message: 'Update and reopen KingPOS?', detail: 'Your saved tickets will be kept.' });
    if (response !== 1) return;
  }
  installing = true;
  let handedOff = false;
  try {
    updatePhase = 'preparing'; updateMessage = 'Saving your work before updating…';
    // Freeze input before flushing/backup, with a fail-closed readiness check.
    const ready = await win.webContents.executeJavaScript(`(() => {
      if (${scheduled} && Date.now() - (window.__kingposLastInput || Date.now()) < 60000) return false;
      if ([...document.querySelectorAll('dialog[open], [role="dialog"]')].some(element => !element.matches('dialog.portable-device-settings') && element.getClientRects().length)) return 'dialog';
      const request = new CustomEvent('kingpos:desktop-flush', { detail: { saved: false } });
      window.dispatchEvent(request);
      if (request.detail.operationBusy || (request.detail.operationBusy === undefined && request.detail.busy)) return 'busy';
      if (!request.detail.saved) return 'unsaved';
      document.body.inert = true;
      return true;
    })()`);
    if (ready !== true) {
      updatePhase = 'blocked';
      updateMessage = ready === 'dialog' ? 'Finish or close the open dialog, then choose Retry update.' : ready === 'busy' ? 'Finish the current operation or save the open ticket for later, then choose Retry update.' : 'Open the POS tab and let your draft finish saving, then choose Retry update.';
      return;
    }
    if (vault.pending()) { updatePhase = 'blocked'; updateMessage = 'Saved tickets are still uploading. Keep KingPOS open, then choose Retry update.'; return; }
    await vault.backup();
    await win.webContents.session.cookies.flushStore();
    win.webContents.session.flushStorageData();
    if (vault.pending()) { updatePhase = 'blocked'; updateMessage = 'Saved tickets are still uploading. Keep KingPOS open, then choose Retry update.'; return; }
    try { await prepareUpdateInstaller(updater); }
    catch (error) {
      updateReady = false;
      await updater.downloadedUpdateHelper?.clear().catch(() => {});
      throw error;
    }
    if (vault.pending()) { updatePhase = 'blocked'; updateMessage = 'Saved tickets are still uploading. Keep KingPOS open, then choose Retry update.'; return; }
    updatePlan.set('', null);
    await launchUpdateInstaller(updater);
    updatePhase = 'installing'; updateMessage = 'Installing the update. KingPOS will reopen automatically.';
    handedOff = true;
    app.quit();
  } catch { updatePhase = 'error'; updateMessage = 'The update could not start. Your app and saved tickets have been kept. Choose Retry update; approve the Windows installer if asked.'; }
  finally {
    if (!handedOff) {
      installing = false;
      if (win && !win.isDestroyed()) await win.webContents.executeJavaScript('document.body.inert = false').catch(() => {});
    }
  }
}

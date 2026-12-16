'use strict';
const { contextBridge, ipcRenderer } = require('electron');
function storage(method, key, value) {
  const result = ipcRenderer.sendSync('kingpos:storage', { method, key, value });
  if (!result?.ok) throw Error('Unable to save on this device. Keep this ticket open.');
  return result.value;
}
contextBridge.exposeInMainWorld('kingposDesktop', Object.freeze({
  version: 6,
  session: Object.freeze({ state: () => ipcRenderer.invoke('kingpos:session', { method: 'state' }), admit: authority => ipcRenderer.invoke('kingpos:session', { method: 'admit', authority }), lock: authority => ipcRenderer.invoke('kingpos:session', { method: 'lock', authority }), onState: callback => { const listener = (_event, state) => callback(state); ipcRenderer.on('kingpos:session-state', listener); return () => ipcRenderer.removeListener('kingpos:session-state', listener); } }),
  receipt: Object.freeze({ publish: (scope, generation, preview) => ipcRenderer.invoke('kingpos:local-receipt', { method: 'publish', scope, generation, preview }), ack: (id, accepted) => ipcRenderer.invoke('kingpos:local-receipt', { method: 'ack', id, accepted }), onIntent: callback => { const listener = (_event, frame) => { if (frame?.kind === 'intent') callback(frame.intent); }; ipcRenderer.on('kingpos:local-receipt', listener); return () => ipcRenderer.removeListener('kingpos:local-receipt', listener); } }),
  printing: Object.freeze({ print: job => ipcRenderer.invoke('kingpos:receipt-print', { method: 'print', job }), readiness: scope => ipcRenderer.invoke('kingpos:receipt-print', { method: 'readiness', scope }) }),
  recovery: Object.freeze({ retry: () => ipcRenderer.invoke('kingpos:retry-open') }),
  offline: Object.freeze({ prepareUpdate: (scope, deploymentId) => ipcRenderer.invoke('kingpos:web-update-prepare', {scope, deploymentId}), prepare: (scope, assets) => ipcRenderer.invoke('kingpos:offline-prepare', {scope, assets}), lock: () => ipcRenderer.sendSync('kingpos:offline-lock') }),
  updates: Object.freeze({ state: () => ipcRenderer.invoke('kingpos:update', {method:'state'}), later: () => ipcRenderer.invoke('kingpos:update', {method:'later'}), download: () => ipcRenderer.invoke('kingpos:update', {method:'download'}), schedule: at => ipcRenderer.invoke('kingpos:update', {method:'schedule', at}), now: () => ipcRenderer.invoke('kingpos:update', {method:'now'}) }),
  display: Object.freeze({ pair: token => ipcRenderer.invoke('kingpos:display', { method: 'pair', token }), open: () => ipcRenderer.invoke('kingpos:display', { method: 'open' }), close: () => ipcRenderer.invoke('kingpos:display', { method: 'close' }), keyboard: () => ipcRenderer.invoke('kingpos:customer-keyboard'), setKeyboard: value => ipcRenderer.invoke('kingpos:customer-keyboard', value), onKeyboard: callback => { const listener = (_event, value) => callback(value); ipcRenderer.on('kingpos:customer-keyboard', listener); return () => ipcRenderer.removeListener('kingpos:customer-keyboard', listener); }, preferences: () => ipcRenderer.invoke('kingpos:customer-preferences'), setPreferences: values => ipcRenderer.invoke('kingpos:customer-preferences', values), onPreferences: callback => { const listener = (_event, values) => callback(values); ipcRenderer.on('kingpos:customer-preferences', listener); return () => ipcRenderer.removeListener('kingpos:customer-preferences', listener); } }),
  windowControls: Object.freeze({
    fullscreen: toggle => ipcRenderer.invoke('kingpos:fullscreen', toggle),
    menu: () => ipcRenderer.send('kingpos:menu'),
    action: action => ipcRenderer.invoke('kingpos:application-action', action),
    onFullscreen: callback => { const listener = (_event, value) => callback(value === true); ipcRenderer.on('kingpos:fullscreen-state', listener); return () => ipcRenderer.removeListener('kingpos:fullscreen-state', listener); },
  }),
  storage: Object.freeze({ get: key => storage('get', key), set: (key, value) => storage('set', key, value), remove: key => storage('remove', key) }),
  operations: Object.freeze({
    list: scope => ipcRenderer.invoke('kingpos:operations', { method: 'list', scope }),
    checkpoint: (scope, key) => ipcRenderer.invoke('kingpos:operations', { method: 'checkpoint', scope, key }),
    save: operation => ipcRenderer.invoke('kingpos:operations', { method: 'save', operation }),
  }),
}));

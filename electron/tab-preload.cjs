const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('tabBridge', {
  onState(cb) {
    const handler = (_e, state) => cb(state)
    ipcRenderer.on('tab-shell:state', handler)
    ipcRenderer.send('tab-shell:ready')
    return () => ipcRenderer.removeListener('tab-shell:state', handler)
  },
  activate(id) {
    ipcRenderer.send('tab-shell:activate', id)
  },
  close(id) {
    ipcRenderer.send('tab-shell:close', id)
  },
  nav(action) {
    ipcRenderer.send('tab-shell:nav', action)
  },
})

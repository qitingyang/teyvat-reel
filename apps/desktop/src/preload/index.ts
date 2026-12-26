import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { API_CHANNELS, type Api } from '../shared/api'
import type { UpdateState } from '../shared/domain/update'

const api: Api = {
  licenses: {
    openNotices: () => ipcRenderer.invoke(API_CHANNELS.licenses.openNotices),
  },
  settings: {
    get: () => ipcRenderer.invoke(API_CHANNELS.settings.get),
    save: (settings) => ipcRenderer.invoke(API_CHANNELS.settings.save, settings),
    pickFolder: () => ipcRenderer.invoke(API_CHANNELS.settings.pickFolder),
  },
  library: {
    scan: () => ipcRenderer.invoke(API_CHANNELS.library.scan),
    selectFolder: () => ipcRenderer.invoke(API_CHANNELS.library.selectFolder),
  },
  customLibrary: {
    create: (name, element) => ipcRenderer.invoke(API_CHANNELS.customLibrary.create, name, element),
    update: (id, name, element) =>
      ipcRenderer.invoke(API_CHANNELS.customLibrary.update, id, name, element),
    replaceClip: (id) => ipcRenderer.invoke(API_CHANNELS.customLibrary.replaceClip, id),
    replaceVoice: (id) => ipcRenderer.invoke(API_CHANNELS.customLibrary.replaceVoice, id),
    delete: (id) => ipcRenderer.invoke(API_CHANNELS.customLibrary.delete, id),
  },
  projects: {
    list: () => ipcRenderer.invoke(API_CHANNELS.projects.list),
    create: (name, count) => ipcRenderer.invoke(API_CHANNELS.projects.create, name, count),
    rename: (id, name) => ipcRenderer.invoke(API_CHANNELS.projects.rename, id, name),
    delete: (id) => ipcRenderer.invoke(API_CHANNELS.projects.delete, id),
    read: (id) => ipcRenderer.invoke(API_CHANNELS.projects.read, id),
    write: (id, project) => ipcRenderer.invoke(API_CHANNELS.projects.write, id, project),
    selectCard: (id) => ipcRenderer.invoke(API_CHANNELS.projects.selectCard, id),
    saveCroppedCard: (id, extension, data) =>
      ipcRenderer.invoke(API_CHANNELS.projects.saveCroppedCard, id, extension, data),
    removeUnusedCard: (id, fileName) =>
      ipcRenderer.invoke(API_CHANNELS.projects.removeUnusedCard, id, fileName),
    getExportSettings: (id) => ipcRenderer.invoke(API_CHANNELS.projects.getExportSettings, id),
    saveExportSettings: (id, settings) =>
      ipcRenderer.invoke(API_CHANNELS.projects.saveExportSettings, id, settings),
  },
  export: {
    begin: () => ipcRenderer.invoke(API_CHANNELS.export.begin),
    append: (chunk) => ipcRenderer.invoke(API_CHANNELS.export.append, chunk),
    end: () => ipcRenderer.invoke(API_CHANNELS.export.end),
    cancel: () => ipcRenderer.invoke(API_CHANNELS.export.cancel),
  },
  update: {
    getState: () => ipcRenderer.invoke(API_CHANNELS.update.getState),
    check: () => ipcRenderer.invoke(API_CHANNELS.update.check),
    download: () => ipcRenderer.invoke(API_CHANNELS.update.download),
    install: () => ipcRenderer.invoke(API_CHANNELS.update.install),
    openReleasePage: () => ipcRenderer.invoke(API_CHANNELS.update.openReleasePage),
    onStateChange: (listener) => {
      const handler = (_event: IpcRendererEvent, state: UpdateState): void => {
        listener(state)
      }
      ipcRenderer.on(API_CHANNELS.update.changed, handler)
      return () => {
        ipcRenderer.removeListener(API_CHANNELS.update.changed, handler)
      }
    },
  },
}

contextBridge.exposeInMainWorld('api', api)

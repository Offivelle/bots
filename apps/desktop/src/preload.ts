import { contextBridge, ipcRenderer, webUtils } from 'electron';

type Pref = 'openAtLogin' | 'notifications' | 'keepAwake';

/** What the world page can ask of the app (nothing else: the page talks to the daemon itself). */
contextBridge.exposeInMainWorld('offivelle', {
  desktop: true,
  platform: process.platform,
  openExternal: (url: string) => ipcRenderer.invoke('offivelle:open-external', url),
  /** The page lost its sign-in or its daemon: sign this window in again and load the world afresh. */
  reopen: () => ipcRenderer.invoke('offivelle:reopen'),
  /** Where a dropped or chosen file is on this Mac ("" for one that isn't a file on disk). */
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  /** Library → Open: an installed app in its own window ({ ok, error }). */
  openApp: (id: string) => ipcRenderer.invoke('offivelle:app-open', id),
  /** The Mac's accent color (System Settings → Appearance), as #rrggbb. */
  accentColor: () => ipcRenderer.invoke('offivelle:accent'),
  onAccentColor: (cb: (hex: string | null) => void) => {
    const listener = (_e: unknown, hex: string | null) => cb(hex);
    ipcRenderer.on('offivelle:accent-changed', listener);
    return () => ipcRenderer.removeListener('offivelle:accent-changed', listener);
  },
  /** Light, dark or follow the Mac — for the app's own menus and dialogs too. */
  setThemeSource: (source: 'system' | 'light' | 'dark') => ipcRenderer.send('offivelle:theme-source', source),
  /** A small picture (PNG, as a data address) of one of an agent's own pages, for its desk monitor. */
  thumbnail: (url: string) => ipcRenderer.invoke('offivelle:thumbnail', url) as Promise<string | null>,
  /** Settings → Mac app. */
  appPrefs: () => ipcRenderer.invoke('offivelle:app-prefs'),
  setAppPref: (key: Pref, value: boolean) => ipcRenderer.invoke('offivelle:set-app-pref', key, value),
  checkForUpdates: () => ipcRenderer.invoke('offivelle:check-updates'),
  /** A downloaded update waiting for a restart: its version, or null. */
  updateReady: () => ipcRenderer.invoke('offivelle:update-ready'),
  onUpdateReady: (cb: (version: string) => void) => {
    const listener = (_e: unknown, version: string) => cb(version);
    ipcRenderer.on('offivelle:update-ready', listener);
    return () => ipcRenderer.removeListener('offivelle:update-ready', listener);
  },
  restartToUpdate: () => ipcRenderer.invoke('offivelle:restart-to-update'),
  /** The chat's mic: macOS dictation into the focused message box. */
  dictate: () => ipcRenderer.invoke('offivelle:dictate'),
  /** Speak: on-device listening for one thing said (native/speech.swift). */
  speechAvailable: () => ipcRenderer.invoke('offivelle:speech-available'),
  startSpeech: (lang: string) => ipcRenderer.invoke('offivelle:speech-start', lang),
  stopSpeech: () => ipcRenderer.invoke('offivelle:speech-stop'),
  onSpeech: (cb: (e: { type: string; text?: string; message?: string }) => void) => {
    const listener = (_e: unknown, event: { type: string; text?: string; message?: string }) => cb(event);
    ipcRenderer.on('offivelle:speech', listener);
    return () => ipcRenderer.removeListener('offivelle:speech', listener);
  },
  /** Talking with an agent (native/voice): hearing with echo cancelling, natural voices. */
  voiceAvailable: () => ipcRenderer.invoke('offivelle:voice-available'),
  startVoice: (voices: string[]) => ipcRenderer.invoke('offivelle:voice-start', voices),
  voiceSend: (command: object) => ipcRenderer.invoke('offivelle:voice-send', command),
  stopVoice: () => ipcRenderer.invoke('offivelle:voice-stop'),
  /** One sentence in a voice ("Hear it"); true when it played. */
  previewVoice: (voice: string, text: string) => ipcRenderer.invoke('offivelle:voice-preview', voice, text),
  onVoice: (cb: (e: Record<string, unknown>) => void) => {
    const listener = (_e: unknown, event: Record<string, unknown>) => cb(event);
    ipcRenderer.on('offivelle:voice', listener);
    return () => ipcRenderer.removeListener('offivelle:voice', listener);
  },
  /** Offivelle Bots → Settings… (⌘,) in the menu bar. */
  /** Help → Report a Problem… in the menu bar. */
  onOpenReport: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('offivelle:open-report', listener);
    return () => ipcRenderer.removeListener('offivelle:open-report', listener);
  },
  onOpenSettings: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('offivelle:open-settings', listener);
    return () => ipcRenderer.removeListener('offivelle:open-settings', listener);
  },
  /** Several companies: the companies and their projects; each project is a world of its own. */
  worlds: {
    list: () => ipcRenderer.invoke('offivelle:worlds'),
    open: (id: string) => ipcRenderer.invoke('offivelle:worlds-open', id),
    /** A new project in a new company, or in an existing one ({ ok, id } or { ok: false, error }). */
    addCompany: (company: string, project: string) =>
      ipcRenderer.invoke('offivelle:worlds-add', { company, project }),
    addProject: (companyId: string, project: string) =>
      ipcRenderer.invoke('offivelle:worlds-add', { companyId, project }),
    pause: (id: string) => ipcRenderer.invoke('offivelle:worlds-pause', id),
    resume: (id: string) => ipcRenderer.invoke('offivelle:worlds-resume', id),
    rename: (id: string, names: { company?: string; project?: string }) =>
      ipcRenderer.invoke('offivelle:worlds-rename', id, names),
    onChanged: (cb: () => void) => {
      const listener = () => cb();
      ipcRenderer.on('offivelle:worlds-changed', listener);
      return () => ipcRenderer.removeListener('offivelle:worlds-changed', listener);
    },
  },
  /** The menu bar's "Add a company or project…": open the switcher. */
  onOpenSwitcher: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('offivelle:open-switcher', listener);
    return () => ipcRenderer.removeListener('offivelle:open-switcher', listener);
  },
});

// Small helpers shared by the Flame panels (the per-document button and the Flame lists page).

/** Served from public/; BASE_URL keeps it working when the app is deployed under a sub-path. */
export const FLAME_LOGO = `${import.meta.env.BASE_URL}flame-logo-small.png`

/** Text shown in the new tab while the Flame workspace is being created. */
export function writeWaitingPage(win: Window, lists: number) {
  try {
    win.document.title = 'Sending to Flame…'
    win.document.body.style.font = '16px system-ui, sans-serif'
    win.document.body.style.padding = '2rem'
    win.document.body.textContent = `Sending ${lists === 1 ? 'your gene list' : `${lists} gene lists`} to Flame 3.0…`
  } catch {
    /* the tab is not scriptable; it will still be redirected */
  }
}

// A thin native window over a running tickumami server: global quick add, menu bar item,
// extra windows, stay on top and launch at login.
const { app, BrowserWindow, Menu, Tray, globalShortcut, nativeImage, shell } = require('electron')
const path = require('node:path')

const URL_BASE = process.env.TICKUMAMI_URL ?? 'http://127.0.0.1:4747'
const ORIGIN = new URL(URL_BASE).origin

function isOurs(url) {
  if (!URL.canParse(url)) return false
  const u = new URL(url)
  return u.origin === ORIGIN && !u.username && !u.password
}

// Applies to every window, including ones the page opens.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (isOurs(url)) return { action: 'allow' }
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  for (const name of ['will-navigate', 'will-redirect'])
    contents.on(name, (event, url) => {
      if (!isOurs(url)) event.preventDefault()
    })
})

let main = null
let quick = null

function open(route, options = {}) {
  const win = new BrowserWindow({ width: 1180, height: 800, title: 'tickumami', webPreferences: { sandbox: true }, ...options })
  win.loadURL(URL_BASE + route)
  return win
}

function showMain() {
  if (!main || main.isDestroyed()) main = open('/')
  main.show()
  main.focus()
}

function quickAdd() {
  if (quick && !quick.isDestroyed()) return quick.focus()
  quick = open('/?add', { width: 620, height: 420, alwaysOnTop: true })
}

app.whenReady().then(() => {
  showMain()
  globalShortcut.register('CommandOrControl+Shift+Space', quickAdd)
  const icon = nativeImage.createFromPath(path.join(__dirname, '../public/icon-180.png')).resize({ width: 18, height: 18 })
  const tray = new Tray(icon)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open tickumami', click: showMain },
    { label: 'Quick add', accelerator: 'CommandOrControl+Shift+Space', click: quickAdd },
    { label: 'Open another window', click: () => open('/') },
    { label: 'Keep window on top', type: 'checkbox', click: (item) => main && !main.isDestroyed() && main.setAlwaysOnTop(item.checked) },
    { label: 'Launch at login', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin, click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked }) },
    { type: 'separator' },
    { role: 'quit' },
  ]))
  app.on('activate', showMain)
})
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => {})

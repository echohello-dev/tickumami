import { buildActionPayload, buildContextMenuPayload, captureTask } from './capture.js'

async function showBadge(ok) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: ok ? '#2f855a' : '#c53030' })
    await chrome.action.setBadgeText({ text: ok ? '✓' : '!' })
  } catch {}
  setTimeout(() => {
    chrome.action.setBadgeText({ text: '' }).catch?.(() => {})
  }, 2000)
}

async function save(payload) {
  let ok = false
  try {
    const { url, token } = await chrome.storage.local.get(['url', 'token'])
    const result = await captureTask({
      url,
      token,
      title: payload.title,
      description: payload.description,
    })
    ok = result.ok
    if (!ok) console.warn(`tickumami capture failed (${result.code}): ${result.error}`)
  } catch (error) {
    console.warn('tickumami capture failed:', error)
  }
  await showBadge(ok)
}

function registerContextMenu() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'add', title: 'Add to tickumami', contexts: ['page', 'selection', 'link'] }, () => {
      void chrome.runtime.lastError
    })
  })
}

chrome.runtime.onInstalled.addListener(registerContextMenu)
chrome.contextMenus.onClicked.addListener((info, tab) => void save(buildContextMenuPayload(info, tab)))
chrome.action.onClicked.addListener((tab) => void save(buildActionPayload(tab)))

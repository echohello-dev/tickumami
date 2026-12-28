async function save(title, description) {
  const { url = 'http://127.0.0.1:4747', token = '' } = await chrome.storage.local.get(['url', 'token'])
  let ok = false
  try {
    const res = await fetch(`${url}/api/quickadd`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      // Page titles often contain "today" or "#", so keep them inside a link rather than parsing them.
      body: JSON.stringify({ text: 'Read page', actor: 'browser', title, description }),
    })
    ok = res.ok
  } catch {}
  await chrome.action.setBadgeText({ text: ok ? '✓' : '!' })
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2000)
}

chrome.runtime.onInstalled.addListener(() => chrome.contextMenus.create({ id: 'add', title: 'Add to tickumami', contexts: ['page', 'selection', 'link'] }))
chrome.contextMenus.onClicked.addListener((info, tab) => save(info.selectionText || tab.title, [info.linkUrl || tab.url, info.selectionText].filter(Boolean).join('\n\n')))
chrome.action.onClicked.addListener((tab) => save(tab.title, tab.url))

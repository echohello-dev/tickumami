const [url, token] = ['url', 'token'].map((id) => document.getElementById(id))
chrome.storage.local.get(['url', 'token']).then((s) => ((url.value = s.url ?? ''), (token.value = s.token ?? '')))
document.getElementById('save').onclick = async () => {
  const base = url.value.trim().replace(/\/$/, '')
  if (base.startsWith('https://')) await chrome.permissions.request({ origins: [`${new URL(base).origin}/*`] })
  await chrome.storage.local.set({ url: base || undefined, token: token.value })
  document.getElementById('done').textContent = 'Saved'
}

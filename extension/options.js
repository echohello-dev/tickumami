import { normalizeServerUrl, validateToken } from './capture.js'

const form = document.getElementById('settings')
const urlInput = document.getElementById('url')
const tokenInput = document.getElementById('token')
const status = document.getElementById('done')

chrome.storage.local.get(['url', 'token']).then((s) => {
  urlInput.value = s.url ?? ''
  tokenInput.value = s.token ?? ''
})

async function handleSave(event) {
  event?.preventDefault?.()
  status.textContent = ''

  const checkedUrl = normalizeServerUrl(urlInput.value)
  if (!checkedUrl.ok) {
    status.textContent = checkedUrl.error
    return
  }
  const checkedToken = validateToken(tokenInput.value)
  if (!checkedToken.ok) {
    status.textContent = checkedToken.error
    return
  }

  try {
    if (checkedUrl.originPattern) {
      const granted = await chrome.permissions.request({ origins: [checkedUrl.originPattern] })
      if (!granted) {
        status.textContent = `Host permission denied for ${checkedUrl.originPattern}`
        return
      }
    }
    if (checkedUrl.isDefault) await chrome.storage.local.remove('url')
    else await chrome.storage.local.set({ url: checkedUrl.url })

    if (!checkedToken.token) await chrome.storage.local.remove('token')
    else await chrome.storage.local.set({ token: checkedToken.token })

    urlInput.value = checkedUrl.isDefault ? '' : checkedUrl.url
    tokenInput.value = checkedToken.token
    document.getElementById('done').textContent = 'Saved'
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Could not save settings.'
  }
}

form.addEventListener('submit', handleSave)

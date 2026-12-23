const parseHash = (url = '') => {
  const i = url.indexOf('#')
  return i >= 0 ? decodeURIComponent(url.slice(i + 1)) : ''
}

async function syncPanelBehavior(mode) {
  if (!chrome.sidePanel?.setPanelBehavior) return
  await chrome.sidePanel
    .setPanelBehavior({openPanelOnActionClick: mode !== 'float'})
    .catch(() => {})
}

async function closeAndDisableSidePanel(tabId) {
  if (chrome.sidePanel?.setOptions && tabId != null) {
    await chrome.sidePanel.setOptions({tabId, enabled: false}).catch(() => {})
  }
  chrome.runtime.sendMessage({type: 'CLOSE_SIDE_PANEL'}).catch(() => {})
}

async function openPreviewByHash(hash) {
  const store = await chrome.storage.local.get([
    'lockedSnapshot',
    'allowMultiPreview',
    'snapshots',
    'editStateByHash',
  ])
  const h = hash || store.lockedSnapshot?.hash || ''
  const allowMulti = store.allowMultiPreview !== false
  const base = chrome.runtime.getURL('preview.html')
  const targetUrl = h ? `${base}#${encodeURIComponent(h)}` : base

  const tabs = await chrome.tabs.query({url: `${base}*`})
  const sameTab = h ? tabs.find(t => parseHash(t.url) === h) : null
  if (sameTab) {
    await closeAndDisableSidePanel(sameTab.id)
    await chrome.tabs.update(sameTab.id, {active: true})
    if (sameTab.windowId != null)
      await chrome.windows.update(sameTab.windowId, {focused: true}).catch(() => {})
    chrome.tabs.sendMessage(sameTab.id, {type: 'REFRESH_PREVIEW', hash: h}).catch(() => {})
    return
  }

  if (allowMulti || tabs.length === 0) {
    const created = await chrome.tabs.create({url: targetUrl})
    await closeAndDisableSidePanel(created.id)
    return
  }

  const tab = tabs[0]
  const oldHash = parseHash(tab.url)
  if (oldHash && oldHash !== h) {
    const snapshots = store.snapshots || {}
    const editStateByHash = store.editStateByHash || {}
    delete snapshots[oldHash]
    delete editStateByHash[oldHash]
    await chrome.storage.local.set({snapshots, editStateByHash})
  }

  await closeAndDisableSidePanel(tab.id)
  await chrome.tabs.update(tab.id, {url: targetUrl, active: true})
  if (tab.windowId != null)
    await chrome.windows.update(tab.windowId, {focused: true}).catch(() => {})
  chrome.tabs.sendMessage(tab.id, {type: 'REFRESH_PREVIEW', hash: h}).catch(() => {})
}

async function saveSnapshot(payload) {
  const {snapshots = {}, allowMultiPreview} = await chrome.storage.local.get([
    'snapshots',
    'allowMultiPreview',
  ])
  if (allowMultiPreview === false) {
    await chrome.storage.local.set({lockedSnapshot: payload, snapshots: {[payload.hash]: payload}})
    return
  }
  snapshots[payload.hash] = payload
  const pruned = Object.fromEntries(
    Object.entries(snapshots)
      .sort((a, b) => (b[1].capturedAt || 0) - (a[1].capturedAt || 0))
      .slice(0, 8)
  )
  await chrome.storage.local.set({lockedSnapshot: payload, snapshots: pruned})
}

async function showFloatOnTab(tabId) {
  await chrome.scripting.executeScript({target: {tabId}, files: ['content.js']})
  await chrome.scripting.executeScript({
    target: {tabId},
    func: () => window.__WEB_EXPORT__?.showFloat(),
  })
}

async function hideFloatOnAllTabs() {
  const tabs = await chrome.tabs.query({})
  for (const t of tabs) {
    if (!t.id || /^chrome:|^edge:|^about:|^chrome-extension:/.test(t.url || '')) continue
    chrome.tabs.sendMessage(t.id, {type: 'REMOVE_FLOAT_PANEL'}).catch(() => {})
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const r = await chrome.storage.local.get(['panelMode', 'allowMultiPreview'])
  const mode = r.panelMode === 'float' ? 'float' : 'side'
  await chrome.storage.local.set({
    panelMode: mode,
    allowMultiPreview: r.allowMultiPreview !== false,
  })
  await syncPanelBehavior(mode)
})

chrome.runtime.onStartup.addListener(async () => {
  const {panelMode} = await chrome.storage.local.get('panelMode')
  await syncPanelBehavior(panelMode === 'float' ? 'float' : 'side')
})

chrome.action.onClicked.addListener(async tab => {
  const {panelMode} = await chrome.storage.local.get('panelMode')
  if (
    panelMode === 'float' &&
    tab?.id &&
    !/^chrome:|^edge:|^chrome-extension:/.test(tab.url || '')
  ) {
    await showFloatOnTab(tab.id).catch(() => {})
  }
})

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'FETCH_CSS') {
    fetch(msg.url)
      .then(r => (r.ok ? r.text() : ''))
      .then(css => sendResponse({ok: Boolean(css), css}))
      .catch(() => sendResponse({ok: false, css: ''}))
    return true
  }
  if (msg.type === 'SAVE_SNAPSHOT') {
    saveSnapshot(msg.payload)
      .then(() => sendResponse({ok: true, hash: msg.payload.hash}))
      .catch(e => sendResponse({ok: false, error: e.message}))
    return true
  }
  if (msg.type === 'OPEN_PREVIEW') {
    openPreviewByHash(msg.hash)
      .then(() => sendResponse({ok: true}))
      .catch(e => sendResponse({ok: false, error: e.message}))
    return true
  }
  if (msg.type === 'REGISTER_PREVIEW_TAB') {
    closeAndDisableSidePanel(sender?.tab?.id)
      .then(() => sendResponse({ok: true}))
      .catch(() => sendResponse({ok: false}))
    return true
  }
  if (msg.type === 'OPEN_PRINT_TAB') {
    ;(async () => {
      const base = chrome.runtime.getURL('print.html')
      const created = await chrome.tabs.create({
        url: `${base}#${encodeURIComponent(msg.hash || '')}`,
      })
      await closeAndDisableSidePanel(created.id)
      sendResponse({ok: true})
    })().catch(e => sendResponse({ok: false, error: e.message}))
    return true
  }
  if (msg.type === 'SWITCH_TO_FLOAT') {
    ;(async () => {
      await chrome.storage.local.set({panelMode: 'float'})
      await syncPanelBehavior('float')
      const [tab] = await chrome.tabs.query({active: true, currentWindow: true})
      if (tab?.id && !/^chrome:|^edge:|^chrome-extension:/.test(tab.url || ''))
        await showFloatOnTab(tab.id)
      sendResponse({ok: true})
    })().catch(e => sendResponse({ok: false, error: e.message}))
    return true
  }
  if (msg.type === 'SWITCH_TO_SIDE') {
    ;(async () => {
      await chrome.storage.local.set({panelMode: 'side'})
      await syncPanelBehavior('side')
      await hideFloatOnAllTabs()
      const winId = sender?.tab?.windowId
      let opened = false
      if (chrome.sidePanel?.open && winId != null) {
        await chrome.sidePanel
          .open({windowId: winId})
          .then(() => (opened = true))
          .catch(() => {})
      }
      sendResponse({ok: true, opened})
    })().catch(e => sendResponse({ok: false, error: e.message}))
    return true
  }
  if (msg.type === 'CAPTURE_VISIBLE_TAB') {
    chrome.tabs.captureVisibleTab(sender?.tab?.windowId ?? null, {format: 'png'}, dataUrl =>
      sendResponse(
        chrome.runtime.lastError || !dataUrl
          ? {ok: false, error: chrome.runtime.lastError?.message || '截图失败'}
          : {ok: true, dataUrl}
      )
    )
    return true
  }
})

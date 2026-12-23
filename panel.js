const $ = id => document.getElementById(id)
let snapshot = null
let cssMode = 'stylesheet'

function setCssModeUi(val) {
  cssMode = val === 'inline' ? 'inline' : 'stylesheet'
  $('cssDdText').textContent = cssMode === 'inline' ? '内联计算样式' : '完整样式表'
  document
    .querySelectorAll('.dd-opt')
    .forEach(b => b.classList.toggle('active', b.dataset.val === cssMode))
}

function buildDoc(d) {
  const links = (d.styleLinks || []).map(u => `<link rel="stylesheet" href="${u}">`).join('\n')
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><base href="${d.url}"><title>${d.title}</title>${links}<style>${d.stylesText || ''}</style>
  <style>:root{color-scheme:light!important}html,body{margin:0!important;padding:0!important;background:#fff!important;color-scheme:light!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}#__exp_root>*{box-shadow:none!important;margin:0 auto!important}@page{size:A4 portrait;margin:0}</style>
  </head><body><div id="__exp_root" style="${d.rootInlineCss || ''}">${d.html}</div></body></html>`
}

function render(d) {
  snapshot = d || null
  const ok = Boolean(snapshot)
  $('openPreviewBtn').disabled = !ok
  $('copyBtn').disabled = !ok
  $('clearBtn').classList.toggle('hidden', !ok)
  $('lockedCard').classList.toggle('hidden', !ok)
  $('statusBadge').textContent = ok ? '已选' : '空'
  $('statusBadge').classList.toggle('ok', ok)
  if (ok) {
    $('lockedTitle').textContent = snapshot.title || '未命名'
    $('lockedHash').textContent = `#${snapshot.hash}`
    $('lockedMeta').textContent =
      `${snapshot.width}×${snapshot.height} · ${snapshot.mode === 'inline' ? '内联' : '样式表'}`
  }
}

$('cssDdBtn').onclick = e => {
  e.stopPropagation()
  $('cssDdMenu').classList.toggle('hidden')
}
document.querySelectorAll('.dd-opt').forEach(btn => {
  btn.onclick = () => {
    setCssModeUi(btn.dataset.val)
    chrome.storage.local.set({preferredCssMode: cssMode})
    $('cssDdMenu').classList.add('hidden')
  }
})
document.addEventListener('click', e => {
  if (!e.target.closest?.('.dd')) $('cssDdMenu').classList.add('hidden')
})

$('multiChk').onchange = () => chrome.storage.local.set({allowMultiPreview: $('multiChk').checked})
$('toFloatBtn').onclick = () =>
  chrome.runtime.sendMessage({type: 'SWITCH_TO_FLOAT'}, () => window.close())

$('pickBtn').onclick = async () => {
  const [tab] = await chrome.tabs.query({active: true, currentWindow: true})
  if (!tab?.id || /^chrome:|^edge:|^about:|^chrome-extension:/.test(tab.url || '')) return
  await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['content.js']})
  await chrome.scripting.executeScript({
    target: {tabId: tab.id},
    func: m => window.__WEB_EXPORT__.startPicker(m),
    args: [cssMode],
  })
}

$('openPreviewBtn').onclick = () => {
  chrome.runtime.sendMessage({type: 'OPEN_PREVIEW', hash: snapshot?.hash || ''}, () =>
    window.close()
  )
}

$('copyBtn').onclick = async () => {
  if (!snapshot) return
  await navigator.clipboard.writeText(buildDoc(snapshot))
  $('copyBtn').textContent = '已复制'
  setTimeout(() => ($('copyBtn').textContent = '复制代码'), 1200)
}
$('clearBtn').onclick = () => chrome.storage.local.remove('lockedSnapshot', () => render(null))

// 打开预览/导出页时自动关闭侧边栏
chrome.runtime.onMessage.addListener(m => {
  if (m?.type === 'CLOSE_SIDE_PANEL') window.close()
})

chrome.storage.onChanged.addListener((c, a) => {
  if (a !== 'local') return
  if (c.lockedSnapshot) render(c.lockedSnapshot.newValue)
  if (c.preferredCssMode?.newValue) setCssModeUi(c.preferredCssMode.newValue)
  if (c.allowMultiPreview) $('multiChk').checked = c.allowMultiPreview.newValue !== false
})

chrome.storage.local.get(['lockedSnapshot', 'preferredCssMode', 'allowMultiPreview'], r => {
  setCssModeUi(r.preferredCssMode || 'stylesheet')
  $('multiChk').checked = r.allowMultiPreview !== false
  render(r.lockedSnapshot || null)
})

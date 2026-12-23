const $ = id => document.getElementById(id)
const A4_W = 794,
  A4_H = 1123,
  SNAP_DIST = 6,
  MAX_HISTORY = 40

let snapshot = null,
  editable = false,
  inspectMode = false
let selectedEl = null,
  savedRange = null,
  selRatio = null
let saveTimer = null,
  histTimer = null
let rawContentH = A4_H,
  viewZoom = 1,
  fitVal = '',
  hasAutoFit = false
let crop = {editing: false, applied: false, top: 0, bottom: 0}
let padX = 0,
  padY = 0
let marginPaired = true,
  paddingPaired = true
let historyStack = [],
  historyIndex = -1

const wait = ms => new Promise(r => setTimeout(r, ms))
const activeHash = () => decodeURIComponent(location.hash.replace(/^#/, ''))
const resolveName = (tpl, s) => {
  const n = new Date(),
    p = v => String(v).padStart(2, '0')
  return (
    (tpl || '记录-{date}')
      .replace(/\{title\}/g, s?.title || 'export')
      .replace(/\{site\}/g, s?.site || 'web')
      .replace(/\{date\}/g, `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`)
      .replace(/\{time\}/g, `${p(n.getHours())}${p(n.getMinutes())}`)
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim()
      .slice(0, 80) || 'export'
  )
}
const normDim = v => {
  const t = String(v ?? '').trim()
  return !t ? '' : /^-?\d+(\.\d+)?$/.test(t) ? `${t}px` : t
}
const toHex = rgb => {
  const m = String(rgb || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  return m
    ? '#' + [m[1], m[2], m[3]].map(x => (+x).toString(16).padStart(2, '0')).join('')
    : '#18181b'
}
const elLabel = el => {
  if (!el) return ''
  const cls =
    typeof el.className === 'string' && el.className.trim()
      ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
      : ''
  const r = el.getBoundingClientRect()
  return `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls} (${Math.round(r.width)}×${Math.round(r.height)})`
}
const getInnerHtml = () =>
  $('previewFrame').contentDocument?.getElementById('__exp_root')?.innerHTML ??
  (snapshot?.html || '')

function getNodePath(el) {
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (!root || !el || !root.contains(el) || el === root) return null
  const path = []
  let cur = el
  while (cur && cur !== root) {
    const p = cur.parentElement
    if (!p) return null
    path.unshift(Array.prototype.indexOf.call(p.children, cur))
    cur = p
  }
  return path
}

function getNodeByPath(path) {
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (!root || !Array.isArray(path)) return null
  let cur = root
  for (const idx of path) {
    if (!cur?.children?.[idx]) return null
    cur = cur.children[idx]
  }
  return cur === root ? null : cur
}

// ===== 撤销 / 重做历史栈 =====
function updateHistoryBtns() {
  $('undoBtn').disabled = !snapshot || historyIndex <= 0
  $('redoBtn').disabled = !snapshot || historyIndex >= historyStack.length - 1
}

function captureHistoryEntry() {
  return {
    html: getInnerHtml(),
    crop: {...crop, editing: false},
    padX,
    padY,
    onePage: $('chkOnePage').checked,
    center: $('chkCenter').checked,
    selectedPath: getNodePath(selectedEl),
  }
}

function pushHistory(immediate = true) {
  if (!snapshot) return
  const commit = () => {
    const entry = captureHistoryEntry()
    const cur = historyStack[historyIndex]
    if (
      cur &&
      cur.html === entry.html &&
      cur.padX === entry.padX &&
      cur.padY === entry.padY &&
      cur.onePage === entry.onePage &&
      cur.center === entry.center &&
      JSON.stringify(cur.crop) === JSON.stringify(entry.crop)
    ) {
      return
    }
    historyStack = historyStack.slice(0, historyIndex + 1)
    historyStack.push(entry)
    if (historyStack.length > MAX_HISTORY) historyStack.shift()
    historyIndex = historyStack.length - 1
    updateHistoryBtns()
    saveHashState(true)
  }
  clearTimeout(histTimer)
  if (immediate) commit()
  else histTimer = setTimeout(commit, 350)
}

function applyHistoryEntry(entry) {
  const doc = $('previewFrame').contentDocument
  const root = doc?.getElementById('__exp_root')
  if (!entry || !root) return

  crop = {...entry.crop, editing: false}
  padX = entry.padX
  padY = entry.padY
  $('chkOnePage').checked = entry.onePage
  $('chkCenter').checked = entry.center
  root.innerHTML = entry.html
  doc.querySelectorAll('img').forEach(img => img.setAttribute('draggable', 'false'))

  selectedEl = entry.selectedPath ? getNodeByPath(entry.selectedPath) : null
  savedRange = null
  renderHiddenList()
  applyInjectedCss()
  syncFields(selectedEl)
  updateHistoryBtns()
  saveHashState(true)
}

function undo() {
  if (historyIndex <= 0) return
  clearTimeout(histTimer)
  historyIndex--
  applyHistoryEntry(historyStack[historyIndex])
  $('statusLine').textContent = `已撤销 (${historyIndex + 1}/${historyStack.length})`
}

function redo() {
  if (historyIndex >= historyStack.length - 1) return
  clearTimeout(histTimer)
  historyIndex++
  applyHistoryEntry(historyStack[historyIndex])
  $('statusLine').textContent = `已重做 (${historyIndex + 1}/${historyStack.length})`
}

function buildOuterInlineStyle(d) {
  return d?.rootInlineCss ? `${d.rootInlineCss};color-scheme:light` : 'color-scheme:light'
}

function stripAtRule(css = '', name) {
  let out = '',
    i = 0
  const re = new RegExp(`@${name}\\b`, 'gi')
  while (i < css.length) {
    re.lastIndex = i
    const m = re.exec(css)
    if (!m) {
      out += css.slice(i)
      break
    }
    out += css.slice(i, m.index)
    const b = css.indexOf('{', m.index)
    if (b === -1) break
    if (name === 'media' && !/\bprint\b/i.test(css.slice(m.index, b))) {
      out += css.slice(m.index, b + 1)
      i = b + 1
      continue
    }
    let d = 1,
      j = b + 1
    while (j < css.length && d > 0) {
      if (css[j] === '{') d++
      else if (css[j] === '}') d--
      j++
    }
    i = j
  }
  return out
}

function getMetrics() {
  const onePage = $('chkOnePage').checked,
    center = onePage && $('chkCenter').checked
  const useCrop = crop.applied && crop.bottom > crop.top + 20
  const cropTop = useCrop ? Math.round(crop.top) : 0
  const contentH = useCrop ? Math.round(crop.bottom - crop.top) : Math.max(80, rawContentH)
  const px = Math.max(0, Math.min(200, Math.round(Number(padX) || 0)))
  const maxSafe = Math.max(0, Math.floor((A4_H - contentH) / 2))
  const rawPy = center ? maxSafe : Math.max(0, Math.round(Number(padY) || 0))

  let py = rawPy,
    warn = '',
    msg = ''
  if (onePage) {
    if (contentH > A4_H) {
      py = 0
      warn = 'err'
      msg = `超出单页 A4 ${contentH - A4_H}px，建议裁剪或取消「一页 A4」`
    } else if (contentH + rawPy * 2 > A4_H) {
      py = maxSafe
      warn = 'warn'
      msg = `上下 padding 已限制为安全值 ${maxSafe}px（内容高 ${contentH}px）`
    }
  }
  const sheetH = onePage ? A4_H : Math.max(A4_H, contentH + py * 2)
  return {onePage, center, useCrop, cropTop, contentH, px, py, rawPy, maxSafe, sheetH, warn, msg}
}

function updateZoomUi(sheetH) {
  $('zoomVal').textContent = `${Math.round(viewZoom * 100)}%`
  $('paperWrap').style.transform = `scale(${viewZoom})`
  $('paperScaleBox').style.width = `${Math.round(A4_W * viewZoom)}px`
  $('paperScaleBox').style.height = `${Math.round(sheetH * viewZoom)}px`
}

function setZoom(next) {
  viewZoom = Math.max(0.3, Math.min(2.5, Math.round(next * 100) / 100))
  updateZoomUi(getMetrics().sheetH)
}

function fitZoom() {
  const pane = $('canvasPane'),
    m = getMetrics()
  const availW = Math.max(240, pane.clientWidth - 40),
    availH = Math.max(240, pane.clientHeight - 40)
  setZoom(Math.min(1.2, Math.min(availW / A4_W, availH / m.sheetH)))
}

function updatePairModeUi() {
  $('marginBox').classList.toggle('paired', marginPaired)
  $('marginPairBtn').classList.toggle('active', marginPaired)
  $('marginPairBtn').textContent = marginPaired ? '成对' : '分边'
  $('lblMt').textContent = marginPaired ? '上下' : '上'
  $('lblMl').textContent = marginPaired ? '左右' : '左'

  $('paddingBox').classList.toggle('paired', paddingPaired)
  $('paddingPairBtn').classList.toggle('active', paddingPaired)
  $('paddingPairBtn').textContent = paddingPaired ? '成对' : '分边'
  $('lblPt').textContent = paddingPaired ? '上下' : '上'
  $('lblPl').textContent = paddingPaired ? '左右' : '左'
}

function updateUi() {
  const m = getMetrics()
  $('chkCenter').disabled = !m.onePage
  if (!m.onePage) $('chkCenter').checked = false

  const lockPadY = (m.onePage && m.center) || (m.onePage && m.contentH > A4_H)
  $('padYInput').disabled = lockPadY
  $('padYInput').max = String(m.onePage ? m.maxSafe : 400)
  $('padYInput').classList.toggle('warn', m.warn === 'warn')
  if (lockPadY) $('padYInput').value = m.py
  else if (document.activeElement !== $('padYInput')) $('padYInput').value = m.rawPy
  if (document.activeElement !== $('padXInput')) $('padXInput').value = m.px

  $('toggleCropBtn').textContent = crop.applied ? '重调裁剪' : crop.editing ? '收起' : '裁剪'
  $('toggleCropBtn').classList.toggle('active', crop.editing)
  $('applyCropBtn').classList.toggle('hidden', !crop.editing)
  $('resetCropBtn').classList.toggle('hidden', !crop.applied && !crop.editing)

  const st = $('statusLine')
  st.classList.toggle('warn', m.warn === 'warn')
  st.classList.toggle('err', m.warn === 'err')
  if (!snapshot) {
    st.textContent = '未加载内容'
    return
  }
  st.textContent =
    m.msg ||
    `A4 ${A4_W}×${m.sheetH}px · 内容 ${m.contentH}px · 上下 ${m.py}px · 左右 ${m.px}px${m.useCrop ? ' · 已裁剪' : ''} · Ctrl+Z撤销`
}

function saveHashState(immediate = false) {
  if (!snapshot?.hash) return
  const run = async () => {
    const html = getInnerHtml()
    snapshot.html = html
    const {editStateByHash = {}} = await chrome.storage.local.get('editStateByHash')
    editStateByHash[snapshot.hash] = {
      html,
      crop,
      padX,
      padY,
      onePage: $('chkOnePage').checked,
      center: $('chkCenter').checked,
      inspectMode,
      filenameTemplate: $('filenameInput').value,
      historyStack: historyStack.slice(-20),
      historyIndex: Math.min(historyIndex, 19),
      updatedAt: Date.now(),
    }
    chrome.storage.local.set({editStateByHash}, () => updateUi())
  }
  clearTimeout(saveTimer)
  if (immediate) run()
  else saveTimer = setTimeout(run, 150)
}

function setTextEditMode(on) {
  editable = Boolean(on)
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (root) root.contentEditable = editable ? 'true' : 'false'
  $('btnTextEdit').classList.toggle('active', editable)
  $('btnTextEdit').textContent = editable ? '退出改字' : '编辑文字'
  if (!editable) savedRange = null
  updateTextHint()
}

function updateTextHint() {
  const hint = $('textSelHint')
  if (!editable) {
    hint.classList.add('hidden')
    return
  }
  hint.classList.remove('hidden')
  if (savedRange && !savedRange.collapsed) {
    hint.textContent = `已划选 ${savedRange.toString().length} 字：颜色、B/I/U、字号只作用于选中文字。`
    hint.classList.add('active-sel')
  } else {
    hint.textContent = '已开启编辑：可直接输入/Enter 换行；划选局部文字可单独改色。'
    hint.classList.remove('active-sel')
  }
}

function exitModesBeforeExport() {
  if (editable) setTextEditMode(false)
  if (inspectMode) {
    inspectMode = false
    $('toggleInspectBtn').classList.remove('active')
    $('inspectorPane').classList.add('hidden')
    selectedEl = null
    savedRange = null
    updateHl(null)
    showGuides(null, null)
  }
  if (crop.editing) {
    crop.editing = false
    crop.applied = true
    applyInjectedCss()
  }
}

function applyInjectedCss() {
  const f = $('previewFrame'),
    doc = f.contentDocument
  if (!doc?.head) return
  const root = doc.getElementById('__exp_root')
  if (!root) return

  doc.getElementById('__exp_injected')?.remove()
  const ow = doc.getElementById('__exp_crop_win')
  if (ow && ow.parentNode) {
    ow.parentNode.insertBefore(root, ow)
    ow.remove()
  }

  const px0 = Math.max(0, Math.min(200, Math.round(Number(padX) || 0)))
  const st = doc.createElement('style')
  st.id = '__exp_injected'
  st.textContent = `
    html{width:${A4_W}px!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;background:#fff!important}
    body{width:${A4_W}px!important;height:auto!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;overflow-x:hidden!important;background:#fff!important}
    #__exp_root{display:flow-root!important;width:${A4_W}px!important;padding:0 ${px0}px!important;margin:0!important;box-sizing:border-box!important;background:#fff!important;outline:none!important}
    #__exp_root>*{width:100%!important;max-width:100%!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
  `
  doc.head.appendChild(st)
  f.style.width = `${A4_W}px`
  $('paperWrap').style.width = `${A4_W}px`
  f.style.height = '1px'
  rawContentH = Math.ceil(Math.max(root.getBoundingClientRect().height, root.scrollHeight, 80))

  if (crop.editing) {
    f.style.height = `${rawContentH}px`
    $('paperWrap').style.height = `${rawContentH}px`
    updateZoomUi(rawContentH)
    renderCropOverlay()
    updateUi()
    return
  }

  if (!$('chkOnePage').checked) $('chkCenter').checked = false
  const m = getMetrics()
  if (m.useCrop) {
    const win = doc.createElement('div')
    win.id = '__exp_crop_win'
    root.parentNode.insertBefore(win, root)
    win.appendChild(root)
  }
  st.textContent = `
    @page{size:A4 portrait;margin:0}
    html{width:${A4_W}px!important;height:auto!important;margin:0!important;padding:0!important;border:0!important;background:#fff!important}
    body{width:${A4_W}px!important;${m.onePage ? `height:${A4_H}px!important;overflow:hidden!important;` : `min-height:${A4_H}px!important;height:auto!important;overflow-x:hidden!important;`}margin:0!important;padding:${m.py}px ${m.px}px!important;border:0!important;box-sizing:border-box!important;background:#fff!important;background-image:none!important}
    ${m.useCrop ? `#__exp_crop_win{position:relative!important;width:100%!important;height:${m.contentH}px!important;overflow:hidden!important;background:#fff!important}#__exp_root{display:flow-root!important;position:relative!important;top:-${m.cropTop}px!important;width:100%!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:#fff!important;outline:none!important}` : `#__exp_root{display:flow-root!important;width:100%!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:#fff!important;outline:none!important}`}
    #__exp_root>*{width:100%!important;max-width:100%!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
  `
  f.style.height = `${m.sheetH}px`
  $('paperWrap').style.height = `${m.sheetH}px`
  updateZoomUi(m.sheetH)
  renderCropOverlay()
  updateUi()
}

function buildDoc(d, htmlOverride, {forExport = false} = {}) {
  const title = resolveName($('filenameInput').value, d)
  const links = (d.styleLinks || []).map(u => `<link rel="stylesheet" href="${u}">`).join('\n')
  const cleanCss = stripAtRule(stripAtRule(d.stylesText || '', 'page'), 'media')
  const outerInline = buildOuterInlineStyle(d)
  const m = getMetrics()

  if (!forExport) {
    return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><base href="${d.url}"><title>${title}</title>${links}
    <style>${cleanCss}</style>
    <style id="__exp_clean">
      :root{color-scheme:light!important}
      html,body{border:0!important;background:#fff!important;background-image:none!important;color-scheme:light!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
      #__exp_root,#__exp_root *,#__exp_root::before,#__exp_root::after,#__exp_root *::before,#__exp_root *::after{box-shadow:none!important;text-shadow:none!important;filter:none!important;backdrop-filter:none!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
      #__ds_hl{position:fixed;pointer-events:none;border:2px solid #2563eb;background:rgba(37,99,235,.06);z-index:2147483646;display:none;box-sizing:border-box}
      #__ds_gx{position:fixed;top:0;bottom:0;width:1px;background:#ec4899;pointer-events:none;z-index:2147483647;display:none}
      #__ds_gy{position:fixed;left:0;right:0;height:1px;background:#ec4899;pointer-events:none;z-index:2147483647;display:none}
    </style></head><body><div id="__exp_root" style="${outerInline}">${htmlOverride ?? d.html}</div><div id="__ds_hl"></div><div id="__ds_gx"></div><div id="__ds_gy"></div></body></html>`
  }

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><base href="${d.url}"><title>${title}</title>${links}
  <style>${cleanCss}</style>
  <style id="__exp_out">
    :root{color-scheme:light!important}@page{size:A4 portrait;margin:0}
    html,body{margin:0!important;padding:0!important;border:0!important;background:#fff!important;color-scheme:light!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
    #__exp_sheet{width:${A4_W}px!important;${m.onePage ? `height:${A4_H}px!important;overflow:hidden!important;` : `min-height:${A4_H}px!important;height:auto!important;`}padding:${m.py}px ${m.px}px!important;box-sizing:border-box!important;background:#fff!important}
    ${m.useCrop ? `#__exp_crop_win{position:relative!important;width:100%!important;height:${m.contentH}px!important;overflow:hidden!important;background:#fff!important}#__exp_root{display:flow-root!important;position:relative!important;top:-${m.cropTop}px!important;width:100%!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:#fff!important}` : `#__exp_root{display:flow-root!important;width:100%!important;margin:0!important;padding:0!important;box-sizing:border-box!important;background:#fff!important}`}
    #__exp_root>*{width:100%!important;max-width:100%!important;margin-left:0!important;margin-right:0!important;box-sizing:border-box!important}
    #__exp_root,#__exp_root *,#__exp_root::before,#__exp_root::after,#__exp_root *::before,#__exp_root *::after{box-shadow:none!important;text-shadow:none!important;filter:none!important;backdrop-filter:none!important;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
  </style></head><body><div id="__exp_sheet">${m.useCrop ? `<div id="__exp_crop_win"><div id="__exp_root" style="${outerInline}">${htmlOverride ?? d.html}</div></div>` : `<div id="__exp_root" style="${outerInline}">${htmlOverride ?? d.html}</div>`}</div></body></html>`
}

function renderCropOverlay() {
  const show = crop.editing && Boolean(snapshot)
  $('cropOverlay').classList.toggle('hidden', !show)
  if (!show) return
  const h = Math.max(80, rawContentH)
  crop.top = Math.max(0, Math.min(h - 30, Math.round(crop.top)))
  if (!crop.bottom || crop.bottom > h || crop.bottom <= crop.top + 20) crop.bottom = h
  $('cropShadeTop').style.top = '0px'
  $('cropShadeTop').style.height = `${crop.top}px`
  $('cropShadeBottom').style.top = `${crop.bottom}px`
  $('cropShadeBottom').style.height = `${Math.max(0, h - crop.bottom)}px`
  $('cropLineTop').style.top = `${crop.top}px`
  $('cropTopTag').textContent = `${crop.top}px`
  $('cropLineBottom').style.top = `${crop.bottom}px`
  $('cropBottomTag').textContent = `${crop.bottom}px (${crop.bottom - crop.top})`
}

function bindCropDrag(id, edge) {
  let drag = false,
    sy = 0,
    ov = 0
  $(id).addEventListener('mousedown', e => {
    e.preventDefault()
    e.stopPropagation()
    drag = true
    sy = e.clientY
    ov = edge === 'top' ? crop.top : crop.bottom
    $('previewFrame').style.pointerEvents = 'none'
  })
  window.addEventListener('mousemove', e => {
    if (!drag) return
    const dy = (e.clientY - sy) / viewZoom
    if (edge === 'top') crop.top = Math.max(0, Math.min(crop.bottom - 30, Math.round(ov + dy)))
    else crop.bottom = Math.max(crop.top + 30, Math.min(rawContentH, Math.round(ov + dy)))
    renderCropOverlay()
  })
  window.addEventListener('mouseup', () => {
    if (!drag) return
    drag = false
    $('previewFrame').style.pointerEvents = 'auto'
    saveHashState(true)
  })
}
bindCropDrag('cropLineTop', 'top')
bindCropDrag('cropLineBottom', 'bottom')
$('toggleCropBtn').onclick = () => {
  if (!snapshot) return
  crop.editing = !crop.editing
  if (crop.editing && (!crop.bottom || crop.bottom <= crop.top + 20)) {
    crop.top = 0
    crop.bottom = rawContentH
  }
  applyInjectedCss()
}
$('applyCropBtn').onclick = () => {
  if (!snapshot) return
  crop.editing = false
  crop.applied = true
  applyInjectedCss()
  pushHistory(true)
}
$('resetCropBtn').onclick = () => {
  crop = {editing: false, applied: false, top: 0, bottom: 0}
  applyInjectedCss()
  pushHistory(true)
}

function renderHiddenList() {
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  const list = $('hiddenList')
  list.innerHTML = ''
  if (!root) {
    $('hiddenSection').classList.add('hidden')
    return
  }
  const hiddenEls = Array.from(root.querySelectorAll('[data-we-hidden="1"]'))
  $('hiddenCount').textContent = String(hiddenEls.length)
  $('hiddenSection').classList.toggle('hidden', hiddenEls.length === 0)

  hiddenEls.forEach(el => {
    const row = document.createElement('div')
    row.className = 'hidden-item'
    const name = document.createElement('span')
    name.className = 'hidden-name'
    name.textContent = elLabel(el).replace(/\s*\(0×0\)/, '') || el.tagName.toLowerCase()
    const btn = document.createElement('button')
    btn.className = 'btn out sm'
    btn.textContent = '恢复'
    btn.onclick = () => {
      el.removeAttribute('data-we-hidden')
      const prev = el.getAttribute('data-we-prev-disp')
      el.removeAttribute('data-we-prev-disp')
      if (prev) el.style.setProperty('display', prev)
      else el.style.removeProperty('display')
      renderHiddenList()
      applyInjectedCss()
      selectedEl = el
      syncFields(el)
      pushHistory(true)
    }
    row.append(name, btn)
    list.appendChild(row)
  })
}

$('restoreAllHiddenBtn').onclick = () => {
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (!root) return
  root.querySelectorAll('[data-we-hidden="1"]').forEach(el => {
    el.removeAttribute('data-we-hidden')
    const prev = el.getAttribute('data-we-prev-disp')
    el.removeAttribute('data-we-prev-disp')
    if (prev) el.style.setProperty('display', prev)
    else el.style.removeProperty('display')
  })
  renderHiddenList()
  applyInjectedCss()
  pushHistory(true)
}

function showGuides(gx, gy) {
  const doc = $('previewFrame').contentDocument
  if (!doc) return
  const lx = doc.getElementById('__ds_gx'),
    ly = doc.getElementById('__ds_gy')
  if (lx) {
    lx.style.display = gx != null ? 'block' : 'none'
    if (gx != null) lx.style.left = `${gx}px`
  }
  if (ly) {
    ly.style.display = gy != null ? 'block' : 'none'
    if (gy != null) ly.style.top = `${gy}px`
  }
}

function collectSnapTargets(el) {
  const doc = $('previewFrame').contentDocument,
    root = doc?.getElementById('__exp_root')
  const px = Math.max(0, Math.round(Number(padX) || 0))
  const xs = [px, A4_W / 2, A4_W - px],
    ys = [0, A4_H / 2, A4_H]
  if (!root) return {xs, ys}
  for (const node of Array.from(root.querySelectorAll('*'))) {
    if (node === el || el.contains(node) || node.contains(el)) continue
    const r = node.getBoundingClientRect()
    if (r.width < 8 || r.height < 8) continue
    xs.push(r.left, r.left + r.width / 2, r.right)
    ys.push(r.top, r.top + r.height / 2, r.bottom)
  }
  return {xs, ys}
}

function openInspector() {
  if (!inspectMode) {
    inspectMode = true
    $('toggleInspectBtn').classList.add('active')
    $('inspectorPane').classList.remove('hidden')
    saveHashState()
  }
}

function updateHl(el) {
  const hl = $('previewFrame').contentDocument?.getElementById('__ds_hl')
  if (!hl) return
  if (!el || !inspectMode) {
    hl.style.display = 'none'
    return
  }
  const r = el.getBoundingClientRect()
  Object.assign(hl.style, {
    display: 'block',
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  })
}

const CTRLS = [
  'selParentBtn',
  'selHideBtn',
  'fixResetPosBtn',
  'stPosX',
  'stPosY',
  'fmtBoldBtn',
  'fmtItalicBtn',
  'fmtUnderlineBtn',
  'fmtAlignL',
  'fmtAlignC',
  'fmtAlignR',
  'stKeepRatio',
  'stWidth',
  'stHeight',
  'stRadius',
  'fitDdBtn',
  'fixImgAutoBtn',
  'fixImgFullBtn',
  'fixImgCircleBtn',
  'fixNoShadowBtn',
  'fixNoBorderBtn',
  'fixAutoHeightBtn',
  'fixNoClipBtn',
  'stFontSize',
  'stLineHeight',
  'stColorPicker',
  'stColorText',
  'stBgPicker',
  'stBgText',
  'stMt',
  'stMb',
  'stMl',
  'stMr',
  'stPt',
  'stPb',
  'stPl',
  'stPr',
  'stRawStyle',
  'applyRawBtn',
]
const setEn = ok => {
  CTRLS.forEach(id => ($(id).disabled = !ok))
  document.querySelectorAll('.stp-btn').forEach(b => (b.disabled = !ok))
}
const getXY = el => {
  const cs = $('previewFrame').contentWindow.getComputedStyle(el)
  return {
    x: Math.round(parseFloat(el.style.left || (cs.position === 'relative' ? cs.left : 0)) || 0),
    y: Math.round(parseFloat(el.style.top || (cs.position === 'relative' ? cs.top : 0)) || 0),
  }
}

function setFitDd(val) {
  fitVal = val || ''
  const labels = {
    '': '默认',
    cover: 'cover 裁满',
    contain: 'contain 完整',
    fill: 'fill 拉伸',
    none: 'none 原始',
  }
  $('fitDdText').textContent = labels[fitVal] || '默认'
  document
    .querySelectorAll('#fitDdMenu .dd-opt')
    .forEach(b => b.classList.toggle('active', b.dataset.val === fitVal))
}

function syncFields(el) {
  if (!el) {
    $('selLabel').textContent = '点击或双击左侧元素开始微调'
    selRatio = null
    setEn(false)
    updateHl(null)
    return
  }
  const cs = $('previewFrame').contentWindow.getComputedStyle(el),
    r = el.getBoundingClientRect(),
    pos = getXY(el)
  selRatio =
    el.tagName === 'IMG' && el.naturalWidth > 0 && el.naturalHeight > 0
      ? el.naturalWidth / el.naturalHeight
      : r.width > 0 && r.height > 0
        ? r.width / r.height
        : null
  setEn(true)
  $('selLabel').textContent = elLabel(el)
  $('stPosX').value = pos.x
  $('stPosY').value = pos.y

  const fw = parseInt(cs.fontWeight, 10) || 400
  $('fmtBoldBtn').classList.toggle('active', fw >= 600 || cs.fontWeight === 'bold')
  $('fmtItalicBtn').classList.toggle('active', cs.fontStyle === 'italic')
  $('fmtUnderlineBtn').classList.toggle(
    'active',
    (cs.textDecorationLine || cs.textDecoration || '').includes('underline')
  )
  $('fmtAlignL').classList.toggle('active', cs.textAlign === 'left' || cs.textAlign === 'start')
  $('fmtAlignC').classList.toggle('active', cs.textAlign === 'center')
  $('fmtAlignR').classList.toggle('active', cs.textAlign === 'right')

  $('stColorPicker').value = toHex(cs.color)
  if (document.activeElement !== $('stColorText'))
    $('stColorText').value = el.style.color || toHex(cs.color)
  const bg = cs.backgroundColor
  $('stBgPicker').value = !bg || bg === 'rgba(0, 0, 0, 0)' ? '#ffffff' : toHex(bg)
  if (document.activeElement !== $('stBgText')) $('stBgText').value = el.style.backgroundColor || bg

  $('stWidth').value = el.style.width || `${Math.round(r.width)}px`
  $('stHeight').value = el.style.height || `${Math.round(r.height)}px`
  $('stRadius').value = el.style.borderRadius || cs.borderRadius || ''
  setFitDd(
    el.style.objectFit || (cs.objectFit === 'fill' && el.tagName !== 'IMG' ? '' : cs.objectFit)
  )
  $('fitDdBtn').disabled = el.tagName !== 'IMG' && el.tagName !== 'VIDEO'
  $('stFontSize').value = parseInt(cs.fontSize, 10) || ''
  $('stLineHeight').value = cs.lineHeight === 'normal' ? '' : cs.lineHeight
  $('stMt').value = parseInt(cs.marginTop, 10) || 0
  $('stMb').value = parseInt(cs.marginBottom, 10) || 0
  $('stMl').value = parseInt(cs.marginLeft, 10) || 0
  $('stMr').value = parseInt(cs.marginRight, 10) || 0
  $('stPt').value = parseInt(cs.paddingTop, 10) || 0
  $('stPb').value = parseInt(cs.paddingBottom, 10) || 0
  $('stPl').value = parseInt(cs.paddingLeft, 10) || 0
  $('stPr').value = parseInt(cs.paddingRight, 10) || 0
  $('stRawStyle').value = el.getAttribute('style') || ''
  updateHl(el)
}

function applyStyleToSelection(prop, val) {
  const doc = $('previewFrame').contentDocument,
    win = $('previewFrame').contentWindow
  const root = doc?.getElementById('__exp_root')
  if (!doc || !win || !root || !savedRange || savedRange.collapsed) return false

  const r = savedRange
  if (r.endContainer.nodeType === 3 && r.endOffset < r.endContainer.length && r.endOffset > 0)
    r.endContainer.splitText(r.endOffset)
  if (
    r.startContainer.nodeType === 3 &&
    r.startOffset > 0 &&
    r.startOffset < r.startContainer.length
  )
    r.setStart(r.startContainer.splitText(r.startOffset), 0)

  const walker = doc.createTreeWalker(
    r.commonAncestorContainer.nodeType === 3
      ? r.commonAncestorContainer.parentNode
      : r.commonAncestorContainer,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: n =>
        !n.nodeValue || !r.intersectsNode(n)
          ? NodeFilter.FILTER_REJECT
          : root.contains(n)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT,
    }
  )
  const textNodes = []
  let cur
  while ((cur = walker.nextNode())) textNodes.push(cur)
  if (!textNodes.length) return false

  const spans = []
  for (const tn of textNodes) {
    const parent = tn.parentElement
    let span
    if (parent && parent.tagName === 'SPAN' && parent.childNodes.length === 1 && parent !== root)
      span = parent
    else {
      span = doc.createElement('span')
      tn.parentNode.insertBefore(span, tn)
      span.appendChild(tn)
    }
    if (val === '' || val == null) span.style.removeProperty(prop)
    else span.style.setProperty(prop, String(val), 'important')
    spans.push(span)
  }

  const newRange = doc.createRange()
  newRange.setStartBefore(spans[0])
  newRange.setEndAfter(spans[spans.length - 1])
  savedRange = newRange.cloneRange()
  const sel = win.getSelection()
  sel.removeAllRanges()
  sel.addRange(newRange)
  applyInjectedCss()
  return true
}

function setInline(prop, val, immediateHist = false, allowTextSel = false) {
  if (allowTextSel && editable && savedRange && !savedRange.collapsed) {
    if (applyStyleToSelection(prop, val)) {
      pushHistory(immediateHist)
      return
    }
  }
  if (!selectedEl) return
  if (val === '' || val == null) selectedEl.style.removeProperty(prop)
  else selectedEl.style.setProperty(prop, String(val), 'important')
  $('stRawStyle').value = selectedEl.getAttribute('style') || ''
  $('selLabel').textContent = elLabel(selectedEl)
  applyInjectedCss()
  updateHl(selectedEl)
  pushHistory(immediateHist)
}

function attachNudge(el) {
  el?.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const step = e.shiftKey ? 10 : 1,
      cur = parseInt(el.value, 10) || 0
    const min = el.min !== '' ? Number(el.min) : -9999,
      max = el.max !== '' ? Number(el.max) : 9999
    el.value = String(Math.max(min, Math.min(max, cur + (e.key === 'ArrowUp' ? step : -step))))
    el.dispatchEvent(new Event('input', {bubbles: true}))
  })
}
;[
  'padYInput',
  'padXInput',
  'stPosX',
  'stPosY',
  'stFontSize',
  'stMt',
  'stMb',
  'stMl',
  'stMr',
  'stPt',
  'stPb',
  'stPl',
  'stPr',
].forEach(id => attachNudge($(id)))

function handleWheelZoom(e) {
  if (!(e.ctrlKey || e.metaKey)) return
  e.preventDefault()
  setZoom(viewZoom + (e.deltaY < 0 ? 0.1 : -0.1))
}
$('canvasPane').addEventListener('wheel', handleWheelZoom, {passive: false})

function handleUndoRedoShortcut(e) {
  const mod = e.ctrlKey || e.metaKey
  if (!mod) return
  const tag = e.target?.tagName
  if ((tag === 'INPUT' || tag === 'TEXTAREA') && !e.target.closest?.('#__exp_root')) return
  const k = e.key.toLowerCase()
  if (k === 'z' && !e.shiftKey) {
    if (!editable) {
      e.preventDefault()
      undo()
    }
  } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
    if (!editable) {
      e.preventDefault()
      redo()
    }
  }
}
window.addEventListener('keydown', handleUndoRedoShortcut)

function bindFrameEvents() {
  const doc = $('previewFrame').contentDocument,
    win = $('previewFrame').contentWindow
  if (!doc || !win) return
  doc.querySelectorAll('img').forEach(img => img.setAttribute('draggable', 'false'))
  doc.addEventListener('wheel', handleWheelZoom, {passive: false})
  doc.addEventListener('keydown', handleUndoRedoShortcut)

  const captureSelection = () => {
    if (!editable) return
    const root = doc.getElementById('__exp_root'),
      sel = win.getSelection()
    if (!root || !sel || sel.rangeCount === 0) return
    const r = sel.getRangeAt(0)
    if (!root.contains(r.commonAncestorContainer)) return
    if (!r.collapsed) savedRange = r.cloneRange()
    else {
      savedRange = null
      const node =
        r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement
      if (node && root.contains(node) && node !== root) {
        selectedEl = node
        syncFields(selectedEl)
      }
    }
    updateTextHint()
  }
  doc.addEventListener('mouseup', () => setTimeout(captureSelection, 0))
  doc.addEventListener('keyup', captureSelection)
  doc.addEventListener('selectionchange', captureSelection)

  doc.addEventListener(
    'dblclick',
    e => {
      if (editable) return
      const root = doc.getElementById('__exp_root')
      if (!root || !root.contains(e.target) || e.target === root) return
      e.preventDefault()
      e.stopPropagation()
      openInspector()
      selectedEl = e.target
      syncFields(selectedEl)
    },
    true
  )

  let dragEl = null,
    dsx = 0,
    dsy = 0,
    ox = 0,
    oy = 0,
    baseRect = null,
    targets = null,
    moved = false
  doc.addEventListener(
    'mousedown',
    e => {
      if (!inspectMode || editable) return
      const root = doc.getElementById('__exp_root')
      if (!root || !root.contains(e.target) || e.target === root) return
      if ((e.target === selectedEl || e.target.tagName === 'IMG') && e.button === 0) {
        e.preventDefault()
        e.stopPropagation()
        selectedEl = e.target
        syncFields(selectedEl)
        dragEl = selectedEl
        const p = getXY(dragEl)
        ox = p.x
        oy = p.y
        dsx = e.clientX
        dsy = e.clientY
        baseRect = dragEl.getBoundingClientRect()
        targets = collectSnapTargets(dragEl)
        moved = false
      }
    },
    true
  )

  doc.addEventListener(
    'mousemove',
    e => {
      if (!dragEl) return
      const dx = e.clientX - dsx,
        dy = e.clientY - dsy
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true
      if (!moved) return

      let nx = Math.round(ox + dx),
        ny = Math.round(oy + dy),
        gx = null,
        gy = null
      const curL = baseRect.left + dx,
        curCx = curL + baseRect.width / 2,
        curR = curL + baseRect.width
      let bestDx = SNAP_DIST + 1
      for (const tx of targets.xs)
        for (const edge of [curL, curCx, curR]) {
          const diff = tx - edge
          if (Math.abs(diff) < Math.abs(bestDx)) {
            bestDx = diff
            gx = tx
          }
        }
      if (Math.abs(bestDx) <= SNAP_DIST) nx = Math.round(ox + dx + bestDx)
      else gx = null

      const curT = baseRect.top + dy,
        curCy = curT + baseRect.height / 2,
        curB = curT + baseRect.height
      let bestDy = SNAP_DIST + 1
      for (const ty of targets.ys)
        for (const edge of [curT, curCy, curB]) {
          const diff = ty - edge
          if (Math.abs(diff) < Math.abs(bestDy)) {
            bestDy = diff
            gy = ty
          }
        }
      if (Math.abs(bestDy) <= SNAP_DIST) ny = Math.round(oy + dy + bestDy)
      else gy = null

      if (win.getComputedStyle(dragEl).position === 'static')
        dragEl.style.setProperty('position', 'relative', 'important')
      dragEl.style.setProperty('left', `${nx}px`, 'important')
      dragEl.style.setProperty('top', `${ny}px`, 'important')
      $('stPosX').value = nx
      $('stPosY').value = ny
      $('stRawStyle').value = dragEl.getAttribute('style') || ''
      updateHl(dragEl)
      showGuides(gx, gy)
    },
    true
  )

  const end = () => {
    if (!dragEl) return
    const mv = moved
    dragEl = null
    showGuides(null, null)
    if (mv) {
      applyInjectedCss()
      pushHistory(true)
    }
  }
  doc.addEventListener('mouseup', end, true)
  window.addEventListener('mouseup', end)

  doc.addEventListener(
    'click',
    e => {
      if (!inspectMode || editable) return
      const root = doc.getElementById('__exp_root')
      if (!root || !root.contains(e.target) || e.target === root) return
      e.preventDefault()
      e.stopPropagation()
      selectedEl = e.target
      syncFields(selectedEl)
    },
    true
  )

  doc.addEventListener(
    'mouseover',
    e => {
      if (!inspectMode || dragEl || editable) return
      const root = doc.getElementById('__exp_root')
      if (root && root.contains(e.target) && e.target !== root) {
        e.target.style.cursor =
          e.target === selectedEl || e.target.tagName === 'IMG' ? 'move' : 'pointer'
        if (!selectedEl) updateHl(e.target)
      }
    },
    true
  )

  doc.addEventListener('input', () => {
    if (editable) {
      applyInjectedCss()
      pushHistory(false)
    }
  })
}

function setMainBtns(ok) {
  ;['copyBtn', 'htmlBtn', 'pngBtn', 'pdfBtn', 'toggleCropBtn', 'toggleInspectBtn'].forEach(
    id => ($(id).disabled = !ok)
  )
}

function renderFrame(htmlOverride, initHistory = false) {
  if (!snapshot) return
  document.title = resolveName($('filenameInput').value, snapshot)
  selectedEl = null
  savedRange = null
  syncFields(null)
  $('previewFrame').onload = async () => {
    bindFrameEvents()
    renderHiddenList()
    applyInjectedCss()
    if (!hasAutoFit) {
      fitZoom()
      hasAutoFit = true
    }
    if (editable) setTextEditMode(true)
    if (initHistory && historyStack.length === 0) {
      historyStack = [captureHistoryEntry()]
      historyIndex = 0
    }
    updateHistoryBtns()
    await wait(450)
    applyInjectedCss()
  }
  $('previewFrame').srcdoc = buildDoc(snapshot, htmlOverride, {forExport: false})
}

function loadSnapshot() {
  const h = activeHash()
  chrome.storage.local.get(['snapshots', 'lockedSnapshot', 'editStateByHash'], r => {
    const baseSnap = (h && r.snapshots?.[h]) || r.lockedSnapshot || null
    if (!baseSnap) {
      snapshot = null
      historyStack = []
      historyIndex = -1
      setMainBtns(false)
      updateHistoryBtns()
      $('emptyState').classList.remove('hidden')
      $('paperScaleBox').classList.add('hidden')
      $('pageTitle').textContent = '未加载内容'
      $('hashBadge').classList.add('hidden')
      $('sizeMeta').textContent = ''
      updateUi()
      return
    }

    const saved = r.editStateByHash?.[baseSnap.hash]
    snapshot = {...baseSnap, originalHtml: baseSnap.originalHtml ?? baseSnap.html}
    if (saved) {
      if (saved.html != null) snapshot.html = saved.html
      if (saved.crop)
        crop = {
          editing: false,
          applied: Boolean(saved.crop.applied),
          top: Number(saved.crop.top) || 0,
          bottom: Number(saved.crop.bottom) || 0,
        }
      if (saved.padX != null) padX = Number(saved.padX) || 0
      if (saved.padY != null) padY = Number(saved.padY) || 0
      if (saved.onePage != null) $('chkOnePage').checked = Boolean(saved.onePage)
      if (saved.center != null) $('chkCenter').checked = Boolean(saved.center)
      if (saved.filenameTemplate != null) $('filenameInput').value = saved.filenameTemplate
      if (saved.inspectMode) {
        inspectMode = true
        $('toggleInspectBtn').classList.add('active')
        $('inspectorPane').classList.remove('hidden')
      }
      historyStack = Array.isArray(saved.historyStack) ? saved.historyStack : []
      historyIndex =
        typeof saved.historyIndex === 'number'
          ? Math.min(saved.historyIndex, historyStack.length - 1)
          : historyStack.length - 1
    } else {
      crop = {editing: false, applied: false, top: 0, bottom: 0}
      padX = 0
      padY = 0
      $('chkOnePage').checked = true
      $('chkCenter').checked = true
      historyStack = []
      historyIndex = -1
    }

    hasAutoFit = false
    if (!h && snapshot.hash) history.replaceState(null, '', `#${encodeURIComponent(snapshot.hash)}`)
    chrome.runtime.sendMessage({type: 'REGISTER_PREVIEW_TAB', hash: snapshot.hash}).catch(() => {})

    setMainBtns(true)
    $('emptyState').classList.add('hidden')
    $('paperScaleBox').classList.remove('hidden')
    $('pageTitle').textContent = snapshot.title || snapshot.selectorLabel
    $('hashBadge').textContent = `#${snapshot.hash}`
    $('hashBadge').classList.remove('hidden')
    $('sizeMeta').textContent = `${snapshot.width}×${snapshot.height}`
    renderFrame(snapshot.html, true)
  })
}

$('undoBtn').onclick = undo
$('redoBtn').onclick = redo
$('zoomOutBtn').onclick = () => setZoom(viewZoom - 0.1)
$('zoomInBtn').onclick = () => setZoom(viewZoom + 0.1)
$('zoomFitBtn').onclick = fitZoom

$('chkOnePage').onchange = () => {
  if (!$('chkOnePage').checked) $('chkCenter').checked = false
  applyInjectedCss()
  pushHistory(true)
}
$('chkCenter').onchange = () => {
  applyInjectedCss()
  pushHistory(true)
}
$('padXInput').oninput = () => {
  padX = Math.max(0, Math.min(200, Number($('padXInput').value) || 0))
  applyInjectedCss()
  pushHistory(false)
}
$('padYInput').oninput = () => {
  if ($('chkCenter').checked) return
  padY = Math.max(0, Math.min(400, Number($('padYInput').value) || 0))
  applyInjectedCss()
  pushHistory(false)
}
$('filenameInput').oninput = () => saveHashState()

$('fitDdBtn').onclick = e => {
  e.stopPropagation()
  $('fitDdMenu').classList.toggle('hidden')
}
document.querySelectorAll('#fitDdMenu .dd-opt').forEach(b => {
  b.onclick = () => {
    setFitDd(b.dataset.val)
    setInline('object-fit', b.dataset.val, true)
    $('fitDdMenu').classList.add('hidden')
  }
})
document.addEventListener('click', e => {
  if (!e.target.closest?.('.dd')) $('fitDdMenu').classList.add('hidden')
})

$('toggleInspectBtn').onclick = () => {
  inspectMode = !inspectMode
  $('toggleInspectBtn').classList.toggle('active', inspectMode)
  $('inspectorPane').classList.toggle('hidden', !inspectMode)
  if (!inspectMode) setTextEditMode(false)
  updateHl(selectedEl)
  saveHashState(true)
}

$('btnTextEdit').onclick = () => {
  setTextEditMode(!editable)
  if (editable) {
    if (!selectedEl) {
      const first =
        $('previewFrame').contentDocument?.getElementById('__exp_root')?.firstElementChild
      if (first) {
        selectedEl = first
        syncFields(first)
      }
    }
    $('previewFrame').contentDocument?.getElementById('__exp_root')?.focus()
  } else {
    pushHistory(true)
  }
}

$('selParentBtn').onclick = () => {
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (selectedEl?.parentElement && selectedEl.parentElement !== root) {
    selectedEl = selectedEl.parentElement
    syncFields(selectedEl)
  }
}
$('selHideBtn').onclick = () => {
  if (!selectedEl) return
  const prevDisp = selectedEl.style.display
  if (prevDisp) selectedEl.setAttribute('data-we-prev-disp', prevDisp)
  selectedEl.setAttribute('data-we-hidden', '1')
  selectedEl.style.setProperty('display', 'none', 'important')
  selectedEl = null
  syncFields(null)
  renderHiddenList()
  applyInjectedCss()
  pushHistory(true)
}
$('resetAllBtn').onclick = () => {
  if (!snapshot) return
  setTextEditMode(false)
  crop = {editing: false, applied: false, top: 0, bottom: 0}
  padX = 0
  padY = 0
  $('chkOnePage').checked = true
  $('chkCenter').checked = true
  const raw = snapshot.originalHtml ?? snapshot.html
  const root = $('previewFrame').contentDocument?.getElementById('__exp_root')
  if (root) {
    root.innerHTML = raw
    renderHiddenList()
    applyInjectedCss()
    selectedEl = null
    syncFields(null)
    pushHistory(true)
  } else {
    renderFrame(raw, false)
  }
}

$('fmtBoldBtn').onclick = () => {
  const on = !$('fmtBoldBtn').classList.contains('active')
  $('fmtBoldBtn').classList.toggle('active', on)
  setInline('font-weight', on ? '700' : '400', true, true)
}
$('fmtItalicBtn').onclick = () => {
  const on = !$('fmtItalicBtn').classList.contains('active')
  $('fmtItalicBtn').classList.toggle('active', on)
  setInline('font-style', on ? 'italic' : 'normal', true, true)
}
$('fmtUnderlineBtn').onclick = () => {
  const on = !$('fmtUnderlineBtn').classList.contains('active')
  $('fmtUnderlineBtn').classList.toggle('active', on)
  setInline('text-decoration', on ? 'underline' : 'none', true, true)
}
;[
  ['fmtAlignL', 'left'],
  ['fmtAlignC', 'center'],
  ['fmtAlignR', 'right'],
].forEach(([id, align]) => {
  $(id).onclick = () => {
    ;['fmtAlignL', 'fmtAlignC', 'fmtAlignR'].forEach(b => $(b).classList.toggle('active', b === id))
    setInline('text-align', align, true)
  }
})

$('stColorPicker').oninput = e => {
  $('stColorText').value = e.target.value
  setInline('color', e.target.value, false, true)
}
$('stColorText').oninput = e => {
  const v = e.target.value.trim()
  if (!v) {
    setInline('color', '', false, true)
    return
  }
  if (CSS.supports('color', v)) {
    setInline('color', v, false, true)
    if (selectedEl)
      $('stColorPicker').value = toHex(
        $('previewFrame').contentWindow.getComputedStyle(selectedEl).color
      )
  }
}
$('stBgPicker').oninput = e => {
  $('stBgText').value = e.target.value
  setInline('background-color', e.target.value, false, true)
}
$('stBgText').oninput = e => {
  const v = e.target.value.trim()
  if (!v) {
    setInline('background-color', '', false, true)
    return
  }
  if (CSS.supports('color', v)) {
    setInline('background-color', v, false, true)
    if (selectedEl) {
      const bg = $('previewFrame').contentWindow.getComputedStyle(selectedEl).backgroundColor
      if (bg !== 'rgba(0, 0, 0, 0)') $('stBgPicker').value = toHex(bg)
    }
  }
}

const applyPos = () => {
  if (!selectedEl) return
  if ($('previewFrame').contentWindow.getComputedStyle(selectedEl).position === 'static')
    selectedEl.style.setProperty('position', 'relative', 'important')
  setInline('left', $('stPosX').value === '' ? '0px' : `${$('stPosX').value}px`, false)
  setInline('top', $('stPosY').value === '' ? '0px' : `${$('stPosY').value}px`, false)
}
$('stPosX').oninput = applyPos
$('stPosY').oninput = applyPos
$('fixResetPosBtn').onclick = () => {
  if (!selectedEl) return
  selectedEl.style.removeProperty('left')
  selectedEl.style.removeProperty('top')
  $('stPosX').value = 0
  $('stPosY').value = 0
  $('stRawStyle').value = selectedEl.getAttribute('style') || ''
  updateHl(selectedEl)
  pushHistory(true)
}
$('stWidth').oninput = e => {
  if (!selectedEl) return
  const n = normDim(e.target.value)
  setInline('width', n, false)
  const m = n.match(/^(\d+(?:\.\d+)?)px$/)
  if (m && $('stKeepRatio').checked && selRatio) {
    const h = `${Math.round(+m[1] / selRatio)}px`
    $('stHeight').value = h
    setInline('height', h, false)
  }
}
$('stHeight').oninput = e => {
  if (!selectedEl) return
  const n = normDim(e.target.value)
  setInline('height', n, false)
  const m = n.match(/^(\d+(?:\.\d+)?)px$/)
  if (m && $('stKeepRatio').checked && selRatio) {
    const w = `${Math.round(+m[1] * selRatio)}px`
    $('stWidth').value = w
    setInline('width', w, false)
  }
}
$('stRadius').oninput = e => setInline('border-radius', normDim(e.target.value), false)
$('fixImgAutoBtn').onclick = () => {
  $('stHeight').value = 'auto'
  setInline('height', 'auto', true)
}
$('fixImgFullBtn').onclick = () => {
  $('stWidth').value = '100%'
  setInline('width', '100%', false)
  $('stHeight').value = 'auto'
  setInline('height', 'auto', true)
}
$('fixImgCircleBtn').onclick = () => {
  if (!selectedEl) return
  const sz = Math.round(selectedEl.getBoundingClientRect().width) || 100
  $('stWidth').value = `${sz}px`
  $('stHeight').value = `${sz}px`
  $('stRadius').value = '50%'
  setInline('width', `${sz}px`, false)
  setInline('height', `${sz}px`, false)
  setInline('border-radius', '50%', false)
  if (selectedEl.tagName === 'IMG') {
    setFitDd('cover')
    setInline('object-fit', 'cover', true)
  } else pushHistory(true)
}
$('fixNoShadowBtn').onclick = () => setInline('box-shadow', 'none', true)
$('fixNoBorderBtn').onclick = () => setInline('border', 'none', true)
$('fixAutoHeightBtn').onclick = () => {
  setInline('height', 'auto', false)
  setInline('max-height', 'none', true)
}
$('fixNoClipBtn').onclick = () => setInline('overflow', 'visible', true)
$('stFontSize').oninput = e =>
  setInline('font-size', e.target.value ? `${e.target.value}px` : '', false, true)
$('stLineHeight').oninput = e => setInline('line-height', e.target.value.trim(), false)

function updatePairModeUi() {
  $('marginBox').classList.toggle('paired', marginPaired)
  $('marginPairBtn').classList.toggle('active', marginPaired)
  $('marginPairBtn').textContent = marginPaired ? '成对' : '分边'
  $('lblMt').textContent = marginPaired ? '上下' : '上'
  $('lblMl').textContent = marginPaired ? '左右' : '左'

  $('paddingBox').classList.toggle('paired', paddingPaired)
  $('paddingPairBtn').classList.toggle('active', paddingPaired)
  $('paddingPairBtn').textContent = paddingPaired ? '成对' : '分边'
  $('lblPt').textContent = paddingPaired ? '上下' : '上'
  $('lblPl').textContent = paddingPaired ? '左右' : '左'
}
$('marginPairBtn').onclick = () => {
  marginPaired = !marginPaired
  updatePairModeUi()
}
$('paddingPairBtn').onclick = () => {
  paddingPaired = !paddingPaired
  updatePairModeUi()
}

const bindSpacingInput = (id, props, isPairCheck) => {
  $(id).oninput = e => {
    const val = e.target.value === '' ? '' : `${e.target.value}px`
    if (isPairCheck()) {
      setInline(props[0], val, false)
      setInline(props[1], val, false)
      if (props[0] === 'margin-top') $('stMb').value = e.target.value
      if (props[0] === 'margin-left') $('stMr').value = e.target.value
      if (props[0] === 'padding-top') $('stPb').value = e.target.value
      if (props[0] === 'padding-left') $('stPr').value = e.target.value
    } else {
      setInline(props[0], val, false)
    }
  }
}
bindSpacingInput('stMt', ['margin-top', 'margin-bottom'], () => marginPaired)
bindSpacingInput('stMb', ['margin-bottom'], () => false)
bindSpacingInput('stMl', ['margin-left', 'margin-right'], () => marginPaired)
bindSpacingInput('stMr', ['margin-right'], () => false)
bindSpacingInput('stPt', ['padding-top', 'padding-bottom'], () => paddingPaired)
bindSpacingInput('stPb', ['padding-bottom'], () => false)
bindSpacingInput('stPl', ['padding-left', 'padding-right'], () => paddingPaired)
bindSpacingInput('stPr', ['padding-right'], () => false)

document.querySelectorAll('.stp-btn').forEach(btn => {
  btn.onclick = e => {
    const inp = $(btn.dataset.for)
    if (!inp || inp.disabled) return
    const step = Number(btn.dataset.step) * (e.shiftKey ? 5 : 1)
    const cur = parseInt(inp.value, 10) || 0
    inp.value = String(cur + step)
    inp.dispatchEvent(new Event('input', {bubbles: true}))
    pushHistory(true)
  }
})
updatePairModeUi()

$('applyRawBtn').onclick = () => {
  if (!selectedEl) return
  selectedEl.setAttribute('style', $('stRawStyle').value)
  $('selLabel').textContent = elLabel(selectedEl)
  applyInjectedCss()
  updateHl(selectedEl)
  pushHistory(true)
}

const loadImg = u =>
  new Promise((res, rej) => {
    const i = new Image()
    i.onload = () => res(i)
    i.onerror = rej
    i.src = u
  })
const cap = () =>
  new Promise((res, rej) =>
    chrome.runtime.sendMessage({type: 'CAPTURE_VISIBLE_TAB'}, r =>
      r?.ok && r.dataUrl ? res(r.dataUrl) : rej(new Error(r?.error || '截图失败'))
    )
  )

$('pngBtn').onclick = async () => {
  if (!snapshot) return
  exitModesBeforeExport()
  saveHashState(true)
  const host = $('exportCloneHost'),
    m = getMetrics()
  $('pngBtn').disabled = true
  $('statusLine').textContent = '正在导出图片...'

  const cloneFrame = document.createElement('iframe')
  cloneFrame.style.cssText = `display:block;border:0;width:${A4_W}px;height:${m.sheetH}px;background:#fff;`
  host.innerHTML = ''
  host.appendChild(cloneFrame)

  try {
    await new Promise(res => {
      cloneFrame.onload = res
      cloneFrame.srcdoc = buildDoc(snapshot, getInnerHtml(), {forExport: true})
    })
    await wait(450)
    document.body.classList.add('capturing')
    window.scrollTo(0, 0)
    await wait(220)

    const vw = window.innerWidth,
      vh = window.innerHeight
    const first = await cap(),
      fi = await loadImg(first)
    const dx = fi.naturalWidth / vw,
      dy = fi.naturalHeight / vh
    const cvs = document.createElement('canvas')
    cvs.width = Math.round(A4_W * dx)
    cvs.height = Math.round(m.sheetH * dy)
    const ctx = cvs.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, cvs.width, cvs.height)

    let y = 0,
      isFirst = true
    while (y < m.sheetH) {
      let url = first
      if (isFirst) {
        window.scrollTo(0, 0)
        isFirst = false
      } else {
        window.scrollTo(0, y)
        await wait(600)
        url = await cap()
      }
      const img = await loadImg(url),
        sy = window.scrollY,
        dh = Math.min(vh, m.sheetH - y)
      const srcY = Math.round((y - sy) * dy),
        sw = Math.min(img.naturalWidth, Math.round(A4_W * dx)),
        sh = Math.min(img.naturalHeight - srcY, Math.round(dh * dy))
      if (sw > 0 && sh > 0) ctx.drawImage(img, 0, srcY, sw, sh, 0, Math.round(y * dy), sw, sh)
      if (y + vh >= m.sheetH) break
      y += vh
    }

    const name = resolveName($('filenameInput').value, snapshot),
      a = document.createElement('a')
    a.href = cvs.toDataURL('image/png')
    a.download = `${name}.png`
    a.click()
    $('statusLine').textContent = `已导出 ${name}.png (${cvs.width}×${cvs.height})`
  } catch (e) {
    $('statusLine').textContent = `导出失败：${e.message}`
  } finally {
    document.body.classList.remove('capturing')
    host.innerHTML = ''
    window.scrollTo(0, 0)
    $('pngBtn').disabled = false
  }
}

$('pdfBtn').onclick = async () => {
  if (!snapshot) return
  exitModesBeforeExport()
  saveHashState(true)
  try {
    const title = resolveName($('filenameInput').value, snapshot)
    const html = buildDoc(snapshot, getInnerHtml(), {forExport: true})
    const {printJobs = {}} = await chrome.storage.local.get('printJobs')
    printJobs[snapshot.hash] = {title, html, createdAt: Date.now()}
    const pruned = Object.fromEntries(
      Object.entries(printJobs)
        .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0))
        .slice(0, 4)
    )
    await chrome.storage.local.set({printJobs: pruned})
    chrome.runtime.sendMessage({type: 'OPEN_PRINT_TAB', hash: snapshot.hash}, res => {
      if (chrome.runtime.lastError || !res?.ok) {
        $('statusLine').textContent =
          `打开打印页失败：${chrome.runtime.lastError?.message || res?.error || '未知错误'}`
      }
    })
  } catch (e) {
    $('statusLine').textContent = `打印准备失败：${e.message}`
  }
}

$('copyBtn').onclick = async () => {
  if (!snapshot) return
  exitModesBeforeExport()
  saveHashState(true)
  await navigator.clipboard.writeText(buildDoc(snapshot, getInnerHtml(), {forExport: true}))
  $('statusLine').textContent = '已复制 HTML + CSS'
}

$('htmlBtn').onclick = () => {
  if (!snapshot) return
  exitModesBeforeExport()
  saveHashState(true)
  const name = resolveName($('filenameInput').value, snapshot)
  const url = URL.createObjectURL(
    new Blob([buildDoc(snapshot, getInnerHtml(), {forExport: true})], {
      type: 'text/html;charset=utf-8',
    })
  )
  const a = document.createElement('a')
  a.href = url
  a.download = `${name}.html`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  $('statusLine').textContent = `已导出 ${name}.html`
}

window.addEventListener('pagehide', () => saveHashState(true))
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveHashState(true)
})
window.addEventListener('hashchange', loadSnapshot)
chrome.runtime.onMessage.addListener(m => {
  if (m?.type === 'REFRESH_PREVIEW') loadSnapshot()
})
loadSnapshot()

;(() => {
  const KEY = '__WEB_EXPORT__'
  if (window[KEY]?.stopPicker) window[KEY].stopPicker()

  const PROPS = [
    'display',
    'position',
    'top',
    'right',
    'bottom',
    'left',
    'z-index',
    'float',
    'clear',
    'box-sizing',
    'overflow',
    'overflow-x',
    'overflow-y',
    'width',
    'min-width',
    'max-width',
    'height',
    'min-height',
    'max-height',
    'margin-top',
    'margin-right',
    'margin-bottom',
    'margin-left',
    'padding-top',
    'padding-right',
    'padding-bottom',
    'padding-left',
    'flex',
    'flex-direction',
    'flex-wrap',
    'flex-grow',
    'flex-shrink',
    'flex-basis',
    'justify-content',
    'align-items',
    'align-self',
    'align-content',
    'gap',
    'row-gap',
    'column-gap',
    'grid-template-columns',
    'grid-template-rows',
    'grid-column',
    'grid-row',
    'place-items',
    'font-family',
    'font-size',
    'font-weight',
    'font-style',
    'font-variant',
    'line-height',
    'letter-spacing',
    'word-spacing',
    'text-align',
    'text-decoration',
    'text-transform',
    'text-indent',
    'white-space',
    'word-break',
    'overflow-wrap',
    'vertical-align',
    'color',
    'background-color',
    'background-image',
    'background-position',
    'background-size',
    'background-repeat',
    'background-clip',
    'background-origin',
    'border-top',
    'border-right',
    'border-bottom',
    'border-left',
    'border-radius',
    'box-shadow',
    'opacity',
    'visibility',
    'transform',
    'transform-origin',
    'filter',
    'list-style-type',
    'list-style-position',
    'border-collapse',
    'border-spacing',
    'table-layout',
    'object-fit',
    'object-position',
    'fill',
    'stroke',
    'stroke-width',
  ]

  const isHost = el => el && el.nodeType === 1 && el.hasAttribute?.('data-we-ui')
  const fnv = str => {
    let h = 2166136261
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    return (h >>> 0).toString(36).padStart(7, '0')
  }
  const toAbs = (u, base = location.href) => {
    if (!u || /^(data:|blob:|#|javascript:)/.test(u)) return u
    try {
      return new URL(u, base).href
    } catch {
      return u
    }
  }
  const absSrcset = ss =>
    ss
      .split(',')
      .map(s => {
        const [u, d] = s.trim().split(/\s+/, 2)
        return u ? (d ? `${toAbs(u)} ${d}` : toAbs(u)) : ''
      })
      .filter(Boolean)
      .join(', ')

  function absolutizeCssUrls(css, baseUrl) {
    return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, q, raw) => {
      const t = raw.trim()
      if (/^(data:|blob:|#|https?:|\/\/)/i.test(t)) return full
      return `url("${toAbs(t, baseUrl)}")`
    })
  }

  const fetchCssViaBg = url =>
    new Promise(res => {
      chrome.runtime.sendMessage({type: 'FETCH_CSS', url}, r => res(r?.ok ? r.css : ''))
    })

  async function collectAllPageStyles() {
    const chunks = [],
      fallbackLinks = [],
      handled = new Set()

    const vars = [],
      rs = getComputedStyle(document.documentElement)
    for (let i = 0; i < rs.length; i++) {
      const p = rs[i]
      if (p.startsWith('--')) {
        const v = rs.getPropertyValue(p).trim()
        if (v) vars.push(`  ${p}: ${v};`)
      }
    }
    if (vars.length) chunks.push(`:root {\n${vars.join('\n')}\n}`)

    const linkTasks = []
    for (const sheet of Array.from(document.styleSheets)) {
      if (sheet.ownerNode) handled.add(sheet.ownerNode)
      if (sheet.href) {
        try {
          if (sheet.cssRules?.length) {
            chunks.push(
              `/* ${sheet.href} */\n${absolutizeCssUrls(
                Array.from(sheet.cssRules)
                  .map(r => r.cssText)
                  .join('\n'),
                sheet.href
              )}`
            )
          } else linkTasks.push(sheet.href)
        } catch {
          linkTasks.push(sheet.href)
        }
      } else if (sheet.ownerNode?.tagName === 'STYLE') {
        try {
          const css = sheet.cssRules
            ? Array.from(sheet.cssRules)
                .map(r => r.cssText)
                .join('\n')
            : ''
          chunks.push(absolutizeCssUrls(css || sheet.ownerNode.textContent || '', location.href))
        } catch {
          if (sheet.ownerNode.textContent?.trim())
            chunks.push(absolutizeCssUrls(sheet.ownerNode.textContent, location.href))
        }
      }
    }

    document.querySelectorAll('style').forEach(n => {
      if (!handled.has(n) && !isHost(n) && n.textContent?.trim())
        chunks.push(absolutizeCssUrls(n.textContent, location.href))
    })
    document.querySelectorAll('link[rel~="stylesheet"]').forEach(n => {
      if (!handled.has(n) && n.href) linkTasks.push(n.href)
    })

    if (Array.isArray(document.adoptedStyleSheets)) {
      for (const sheet of document.adoptedStyleSheets) {
        try {
          const css = Array.from(sheet.cssRules)
            .map(r => r.cssText)
            .join('\n')
          if (css.trim()) chunks.push(`/* adopted */\n${absolutizeCssUrls(css, location.href)}`)
        } catch {}
      }
    }

    const fetched = await Promise.all(
      Array.from(new Set(linkTasks)).map(async href => ({href, css: await fetchCssViaBg(href)}))
    )
    for (const {href, css} of fetched) {
      if (css.trim()) chunks.push(`/* ${href} */\n${absolutizeCssUrls(css, href)}`)
      else fallbackLinks.push(href)
    }

    return {stylesText: chunks.filter(Boolean).join('\n\n'), styleLinks: fallbackLinks}
  }

  function captureResolvedRootStyle(el) {
    const cs = getComputedStyle(el)
    const parts = []
    const baseProps = [
      'font-family',
      'font-size',
      'font-weight',
      'font-style',
      'line-height',
      'letter-spacing',
      'word-spacing',
      'text-align',
      'color',
      'background-color',
    ]
    for (const p of baseProps) {
      const v = cs.getPropertyValue(p).trim()
      if (v) parts.push(`${p}:${v}`)
    }
    for (let i = 0; i < cs.length; i++) {
      const p = cs[i]
      if (p.startsWith('--')) {
        const v = cs.getPropertyValue(p).trim()
        if (v) parts.push(`${p}:${v}`)
      }
    }
    return parts.join(';')
  }

  function cloneEl(el, mode) {
    const clone = el.cloneNode(true)
    const origs = [el, ...el.querySelectorAll('*')]
    const clones = [clone, ...clone.querySelectorAll('*')]
    for (let i = 0; i < origs.length; i++) {
      const o = origs[i],
        t = clones[i]
      if (!o || !t || o.nodeType !== 1) continue
      if (t.tagName === 'SCRIPT' || isHost(t)) {
        t.remove()
        continue
      }
      if (o.tagName === 'CANVAS') {
        try {
          const img = document.createElement('img'),
            r = o.getBoundingClientRect()
          img.src = o.toDataURL('image/png')
          img.style.width = `${r.width || o.width}px`
          img.style.height = `${r.height || o.height}px`
          t.replaceWith(img)
          continue
        } catch {}
      }
      if (t.tagName === 'IMG') {
        const src = o.currentSrc || o.getAttribute('src')
        if (src) t.setAttribute('src', toAbs(src))
        if (t.hasAttribute('srcset')) t.setAttribute('srcset', absSrcset(t.getAttribute('srcset')))
        t.removeAttribute('loading')
      } else if (t.tagName === 'SOURCE' && t.hasAttribute('srcset')) {
        t.setAttribute('srcset', absSrcset(t.getAttribute('srcset')))
      } else if (t.tagName === 'A' && t.hasAttribute('href')) {
        t.setAttribute('href', toAbs(t.getAttribute('href')))
      }
      if (mode === 'inline') {
        const cs = getComputedStyle(o),
          arr = []
        for (const p of PROPS) {
          const v = cs.getPropertyValue(p)
          if (v !== '') arr.push(`${p}: ${v}`)
        }
        t.setAttribute('style', arr.join('; '))
      }
    }
    clone.style.setProperty('position', 'relative', 'important')
    clone.style.setProperty('left', 'auto', 'important')
    clone.style.setProperty('top', 'auto', 'important')
    clone.style.setProperty('right', 'auto', 'important')
    clone.style.setProperty('bottom', 'auto', 'important')
    clone.style.setProperty('margin', '0 auto', 'important')
    clone.style.setProperty('box-shadow', 'none', 'important')
    return clone
  }

  async function buildSnapshot(el, mode) {
    const r = el.getBoundingClientRect()
    const {stylesText, styleLinks} = await collectAllPageStyles()
    const rootInlineCss = captureResolvedRootStyle(el)
    const html = cloneEl(el, mode).outerHTML
    const cls =
      typeof el.className === 'string' && el.className.trim()
        ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
        : ''
    const selectorLabel = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}`
    const hash = fnv(`${location.href}|${selectorLabel}|${html.slice(0, 3000)}|${html.length}`)

    return {
      hash,
      title: document.title || location.hostname,
      site: location.hostname.replace(/^www\./, ''),
      url: location.href,
      capturedAt: Date.now(),
      mode,
      selectorLabel,
      width: Math.max(200, Math.round(r.width)),
      height: Math.max(80, Math.round(r.height)),
      rootInlineCss,
      stylesText,
      styleLinks,
      html,
    }
  }

  function toast(txt, err = false) {
    const el = document.createElement('div')
    el.setAttribute('data-we-ui', '1')
    el.textContent = txt
    Object.assign(el.style, {
      all: 'initial',
      position: 'fixed',
      top: '16px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      padding: '7px 14px',
      borderRadius: '8px',
      background: err ? '#dc2626' : '#18181b',
      color: '#fff',
      fontSize: '12px',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif',
      boxShadow: '0 8px 24px rgba(0,0,0,0.2)',
      pointerEvents: 'none',
    })
    document.documentElement.appendChild(el)
    setTimeout(() => el.remove(), 2200)
  }

  let stopFn = null
  const stopPicker = () => {
    if (stopFn) {
      stopFn()
      stopFn = null
    }
  }

  function startPicker(mode = 'stylesheet') {
    stopPicker()
    let cur = null,
      active = true
    const box = document.createElement('div'),
      lbl = document.createElement('div'),
      tip = document.createElement('div')
    ;[box, lbl, tip].forEach(n => n.setAttribute('data-we-ui', '1'))
    Object.assign(box.style, {
      all: 'initial',
      position: 'fixed',
      zIndex: '2147483645',
      pointerEvents: 'none',
      border: '2px solid #2563eb',
      background: 'rgba(37,99,235,0.1)',
      borderRadius: '3px',
      display: 'none',
      boxSizing: 'border-box',
    })
    Object.assign(lbl.style, {
      all: 'initial',
      position: 'fixed',
      zIndex: '2147483646',
      pointerEvents: 'none',
      padding: '3px 8px',
      borderRadius: '4px',
      background: '#18181b',
      color: '#fff',
      fontSize: '11px',
      fontFamily: 'ui-monospace,monospace',
      display: 'none',
      whiteSpace: 'nowrap',
    })
    Object.assign(tip.style, {
      all: 'initial',
      position: 'fixed',
      bottom: '18px',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '2147483646',
      pointerEvents: 'none',
      padding: '7px 14px',
      borderRadius: '999px',
      background: 'rgba(24,24,27,0.92)',
      color: '#fff',
      fontSize: '12px',
      fontFamily: '-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif',
      boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
      whiteSpace: 'nowrap',
    })
    tip.textContent = '点击选中 · ↑↓←→ 调整层级 · Esc 退出'
    document.documentElement.append(box, lbl, tip)

    const draw = el => {
      if (!el || el === document.documentElement || isHost(el)) {
        box.style.display = 'none'
        lbl.style.display = 'none'
        return
      }
      cur = el
      const r = el.getBoundingClientRect()
      Object.assign(box.style, {
        display: 'block',
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      })
      const cls =
        typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
          : ''
      lbl.textContent = `${el.tagName.toLowerCase()}${cls}  ${Math.round(r.width)}×${Math.round(r.height)}`
      Object.assign(lbl.style, {
        display: 'block',
        left: `${Math.max(4, Math.min(window.innerWidth - 220, r.left))}px`,
        top: `${r.top > 26 ? r.top - 24 : r.bottom + 4}px`,
      })
    }

    const pick = async el => {
      if (!el) return
      stopPicker()
      toast('正在提取页面与样式...')
      try {
        const snapshot = await buildSnapshot(el, mode)
        chrome.runtime.sendMessage({type: 'SAVE_SNAPSHOT', payload: snapshot}, res => {
          if (res?.ok) chrome.runtime.sendMessage({type: 'OPEN_PREVIEW', hash: snapshot.hash})
          else toast(`保存失败：${res?.error || '内容过大'}`, true)
        })
      } catch (e) {
        toast(`提取失败：${e.message}`, true)
      }
    }

    const onMove = e => {
      if (!active) return
      const el = document.elementFromPoint(e.clientX, e.clientY)
      if (el && !isHost(el) && el !== cur) draw(el)
    }
    const onClick = e => {
      if (!active || isHost(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      pick(cur || e.target)
    }
    const onCtx = e => {
      if (!active) return
      e.preventDefault()
      e.stopPropagation()
      stopPicker()
    }
    const onKey = e => {
      if (!active) return
      if (e.key === 'Escape') {
        e.preventDefault()
        stopPicker()
      } else if (
        e.key === 'ArrowUp' &&
        cur?.parentElement &&
        cur.parentElement !== document.documentElement
      ) {
        e.preventDefault()
        draw(cur.parentElement)
      } else if (e.key === 'ArrowDown' && cur?.firstElementChild) {
        e.preventDefault()
        draw(cur.firstElementChild)
      } else if (e.key === 'ArrowLeft' && cur?.previousElementSibling) {
        e.preventDefault()
        draw(cur.previousElementSibling)
      } else if (e.key === 'ArrowRight' && cur?.nextElementSibling) {
        e.preventDefault()
        draw(cur.nextElementSibling)
      } else if (e.key === 'Enter' && cur) {
        e.preventDefault()
        pick(cur)
      }
    }

    document.addEventListener('mousemove', onMove, true)
    document.addEventListener('click', onClick, true)
    document.addEventListener('contextmenu', onCtx, true)
    document.addEventListener('keydown', onKey, true)
    stopFn = () => {
      active = false
      document.removeEventListener('mousemove', onMove, true)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('contextmenu', onCtx, true)
      document.removeEventListener('keydown', onKey, true)
      box.remove()
      lbl.remove()
      tip.remove()
    }
  }

  let floatHost = window[KEY]?.floatHost || null
  let floatCleanup = window[KEY]?.floatCleanup || null

  function removeFloat() {
    if (floatCleanup) {
      floatCleanup()
      floatCleanup = null
    }
    if (floatHost) {
      floatHost.remove()
      floatHost = null
    }
    if (window[KEY]) {
      window[KEY].floatHost = null
      window[KEY].floatCleanup = null
    }
  }

  function showFloat() {
    if (floatHost && document.contains(floatHost)) return
    removeFloat()
    floatHost = document.createElement('div')
    floatHost.setAttribute('data-we-ui', '1')
    Object.assign(floatHost.style, {
      all: 'initial',
      position: 'fixed',
      top: '20px',
      right: '20px',
      zIndex: '2147483644',
    })

    const sh = floatHost.attachShadow({mode: 'closed'})
    sh.innerHTML = `<style>
      *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
      .c{width:224px;background:#fff;border:1px solid #e4e4e7;border-radius:10px;box-shadow:0 12px 32px rgba(9,9,11,.15);color:#09090b;overflow:hidden}
      .h{display:flex;align-items:center;justify-content:space-between;padding:8px 10px;background:#fafafa;border-bottom:1px solid #e4e4e7;cursor:move;user-select:none}
      .t{font-size:12px;font-weight:700}.ib{width:22px;height:22px;border:0;border-radius:5px;background:transparent;color:#71717a;cursor:pointer;font-size:13px}.ib:hover{background:#e4e4e7;color:#09090b}
      .b{padding:10px;display:flex;flex-direction:column;gap:7px}.g{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      .btn{height:30px;border-radius:6px;border:1px solid #e4e4e7;background:#fff;color:#09090b;font-size:12px;font-weight:500;cursor:pointer}
      .btn:hover{background:#f4f4f5}.pri{background:#18181b;color:#fff;border-color:#18181b}.pri:hover{background:#27272a}
      .m{font-size:11px;color:#71717a;background:#f4f4f5;border-radius:6px;padding:5px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .pill{display:none;height:32px;padding:0 12px;border-radius:999px;background:#18181b;color:#fff;font-size:12px;font-weight:600;align-items:center;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.2)}
      .c.min .h,.c.min .b{display:none}.c.min{width:auto;background:transparent;border:0;box-shadow:none}.c.min .pill{display:flex}
    </style>
    <div class="c" id="c">
      <div class="h" id="h"><span class="t">网页导出</span><div><button class="ib" id="mn">—</button><button class="ib" id="cl">×</button></div></div>
      <div class="b">
        <div class="m" id="m">未选中内容</div>
        <button class="btn pri" id="pk">选择元素</button>
        <div class="g"><button class="btn" id="pv">预览导出</button><button class="btn" id="sd">侧边栏</button></div>
      </div>
      <div class="pill" id="pl">网页导出</div>
    </div>`

    const c = sh.getElementById('c'),
      h = sh.getElementById('h'),
      m = sh.getElementById('m')
    let lastHash = '',
      mode = 'stylesheet'
    const up = s => {
      lastHash = s?.hash || ''
      m.textContent = s ? `#${s.hash} · ${s.width}×${s.height}` : '未选中内容'
    }
    chrome.storage.local.get(['lockedSnapshot', 'preferredCssMode'], r => {
      up(r.lockedSnapshot)
      if (r.preferredCssMode) mode = r.preferredCssMode
    })
    const onSt = (ch, a) => {
      if (a === 'local' && ch.lockedSnapshot) up(ch.lockedSnapshot.newValue)
      if (a === 'local' && ch.preferredCssMode?.newValue) mode = ch.preferredCssMode.newValue
    }
    chrome.storage.onChanged.addListener(onSt)

    let dx = 0,
      dy = 0,
      mv = false
    const onDown = e => {
      if (e.target.tagName === 'BUTTON') return
      const r = floatHost.getBoundingClientRect()
      dx = e.clientX - r.left
      dy = e.clientY - r.top
      mv = true
    }
    const onMove = e => {
      if (!mv || !floatHost) return
      floatHost.style.left = `${Math.max(8, Math.min(window.innerWidth - 234, e.clientX - dx))}px`
      floatHost.style.top = `${Math.max(8, Math.min(window.innerHeight - 60, e.clientY - dy))}px`
      floatHost.style.right = 'auto'
    }
    const onUp = () => {
      mv = false
    }
    h.addEventListener('mousedown', onDown)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)

    sh.getElementById('mn').onclick = () => c.classList.add('min')
    sh.getElementById('pl').onclick = () => c.classList.remove('min')
    sh.getElementById('cl').onclick = removeFloat
    sh.getElementById('pk').onclick = () => startPicker(mode)
    sh.getElementById('pv').onclick = () =>
      chrome.runtime.sendMessage({type: 'OPEN_PREVIEW', hash: lastHash})
    sh.getElementById('sd').onclick = () =>
      chrome.runtime.sendMessage({type: 'SWITCH_TO_SIDE'}, r => {
        if (!r?.opened) toast('已切换为侧边栏模式，点右上角图标打开')
      })

    floatCleanup = () => {
      chrome.storage.onChanged.removeListener(onSt)
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    if (window[KEY]) {
      window[KEY].floatHost = floatHost
      window[KEY].floatCleanup = floatCleanup
    }
    document.documentElement.appendChild(floatHost)
  }

  chrome.runtime.onMessage.addListener(msg => {
    if (msg?.type === 'REMOVE_FLOAT_PANEL') removeFloat()
  })
  window[KEY] = {startPicker, stopPicker, showFloat, removeFloat, floatHost, floatCleanup}
})()

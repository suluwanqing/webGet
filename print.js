const key = decodeURIComponent(location.hash.replace(/^#/, ''))
const pTitle = document.getElementById('pTitle')
const mount = document.getElementById('we-mount')

document.getElementById('closeBtn').onclick = () => window.close()
document.getElementById('doPrintBtn').onclick = () => {
  window.focus()
  window.print()
}

chrome.storage.local.get('printJobs', res => {
  const job = res.printJobs?.[key]
  if (!job?.html) {
    mount.textContent = '未找到打印内容，请返回预览页重新点击「打印 PDF」。'
    return
  }

  document.title = job.title || '导出'
  pTitle.textContent = job.title || 'A4 打印预览'

  const parsed = new DOMParser().parseFromString(job.html, 'text/html')
  const base = parsed.querySelector('base')
  if (base) document.head.insertBefore(document.importNode(base, true), document.head.firstChild)

  const uiStyle = document.getElementById('__print_ui_style')
  parsed.head.querySelectorAll('link[rel~="stylesheet"], style').forEach(node => {
    document.head.insertBefore(document.importNode(node, true), uiStyle)
  })

  mount.innerHTML = parsed.body.innerHTML
})

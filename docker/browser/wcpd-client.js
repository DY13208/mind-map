// WCPD shell integration only. All decoding, input and streaming stay upstream.
(() => {
  const notify = ready => {
    window.__WCPD_STREAM_READY__ = ready
    if (window.parent !== window) window.parent.postMessage({ type: 'wcpd-browser-stream', ready }, window.location.origin)
  }
  window.addEventListener('wcpd-stream-ready', event => notify(event.detail?.ready === true))
  notify(false)
  function brand() {
    document.title = 'WCPD 浏览器'
    document.querySelectorAll('.sidebar-header > a').forEach(link => {
      link.setAttribute('aria-label', 'WCPD 浏览器')
      if (link.dataset.wcpdBrand !== 'true') {
        link.dataset.wcpdBrand = 'true'
        link.addEventListener('click', event => event.preventDefault())
      }
      const name = link.querySelector('h2')
      if (name && name.textContent !== 'WCPD') name.textContent = 'WCPD'
    })
  }
  document.addEventListener('DOMContentLoaded', () => {
    brand()
    new MutationObserver(brand).observe(document.body, { childList: true, subtree: true })
  })
})()

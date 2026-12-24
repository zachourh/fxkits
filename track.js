// Visitor statistics for the product makers, and a count of tech pack downloads.
(function () {
  var ID = 'G-NHE9S3ML7D'
  window.dataLayer = window.dataLayer || []
  window.gtag = window.gtag || function () { dataLayer.push(arguments) }
  gtag('js', new Date())
  gtag('config', ID)
  var tag = document.createElement('script')
  tag.async = true
  tag.src = 'https://www.googletagmanager.com/gtag/js?id=' + ID
  document.head.appendChild(tag)
  document.addEventListener('click', function (event) {
    var button = event.target.closest && event.target.closest('#mk-techpack')
    if (!button || button.disabled) return
    gtag('event', 'tech_pack_download', { product: location.pathname.split('/').filter(Boolean).pop() })
  }, true)
})()

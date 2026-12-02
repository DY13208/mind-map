from pathlib import Path

root = Path('/usr/share/selkies/selkies-dashboard')
core = root / 'selkies-core.js'
source = core.read_text()
anchor = 'console.log(`Stream started (UI elements hidden).`)'
marker = '/* WCPD first-frame hook v1 */'
if marker not in source and source.count(anchor) != 1:
    raise SystemExit('Upstream first-frame hook changed; review Selkies integration before updating')
signal = "window.dispatchEvent(new CustomEvent('wcpd-stream-ready',{detail:{ready:true}})),"
reset = "window.dispatchEvent(new CustomEvent('wcpd-stream-ready',{detail:{ready:false}})),"
if marker not in source:
    source = marker + '\n' + source.replace(anchor, signal + anchor)
    source = source.replace('Yi=!1,Y', 'Yi=!1,' + reset + 'Y')
    source = source.replace('Yi=!1,Zi=!1', 'Yi=!1,' + reset + 'Zi=!1')
core.write_text(source)
index = root / 'index.html'
html = index.read_text().replace('<title>Selkies</title>', '<title>WCPD 浏览器</title>')
if 'src="wcpd-client.js"' not in html:
    html = html.replace('<head>', '<head><script src="wcpd-client.js"></script><link rel="stylesheet" href="wcpd-client.css">', 1)
index.write_text(html)

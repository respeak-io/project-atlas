/** A small app to capture: pages with links and forms, a client-side part, and what is awkward. */
import { createServer } from 'node:http'

const page = (/** @type {string} */ title, /** @type {string} */ body, head = '') => `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<link rel="stylesheet" href="/style.css">${head}</head><body><h1>${title}</h1>${body}</body></html>`

const SVG = (/** @type {string} */ c) => `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="${c}"/></svg>`

const PAGES = {
  '/': page('Home', '<nav><a href="/shop">Shop</a> <a href="/login">Sign in</a> <a href="https://example.org/">Elsewhere</a></nav><i class="flag flag-de"></i>'),
  '/shop': page('Shop', '<a href="/item/1">First</a> <a href="/item/2">Second</a> <a href="/item/99">Third</a><p><a id="new" href="/welcome" target="_blank">In a new tab</a></p>'),
  '/item/1': page('Item 1', '<a href="../shop">Back</a>'),
  '/item/2': page('Item 2', '<a href="/shop">Back</a><button>Buy</button>'),
  '/login': page('Sign in', '<form method="post" action="/login"><input name="name" aria-label="Name"><button class="wide"><b id="child">Go in</b></button></form>'),
  '/search': page('Search', '<form action="/results"><input name="q" aria-label="Words"></form>'),
  '/results': page('Results', '<p>None</p>'),
  '/welcome': page('Welcome', '<p>Hello</p>'),
  '/dialog': page('Dialog', `<button id="open">Open</button><div style="height:1500px"></div><a href="/shop">Far below</a>
    <dialog><p>Really?</p><button id="yes">Yes</button><button id="no">No</button></dialog>
    <script>const d=document.querySelector('dialog');document.querySelector('#open').onclick=()=>d.showModal();
    document.querySelector('#no').onclick=()=>d.close();document.querySelector('#yes').onclick=()=>location.href='/welcome'</script>`),
  '/frame': page('Frame', `<button>Outside</button><iframe src="/framed" title="A frame" width="300" height="120"></iframe><p id="out"></p>
    <script>addEventListener('message',e=>{document.querySelector('#out').textContent=e.data})</script>`),
  '/framed': page('Framed', `<button onclick="parent.postMessage('Told','*')">Inside</button>`),
  '/panel': page('Panel', `<div id="panel" style="width:300px;height:200px;overflow:auto;border:2px solid;position:relative">
    <div style="width:900px;height:900px;position:relative">
    <button style="position:absolute;left:10px;top:10px;width:100px;height:30px">Left</button>
    <button style="position:absolute;left:410px;top:10px;width:100px;height:30px">Middle</button>
    <button style="position:absolute;left:640px;top:10px;width:100px;height:30px">Cut</button>
    <button style="position:absolute;left:410px;top:600px;width:100px;height:30px">Low</button></div></div>
    <div style="overflow:hidden;width:60px;height:20px"><button style="position:fixed;left:500px;top:300px">Escapes</button></div>
    <a href="/shop" style="position:absolute;left:-9999px">Skip</a>
    <script>document.querySelector('#panel').scrollLeft=400</script>`),
  '/bar': page('Bar', `<div style="height:2000px"></div><a href="/shop">End</a>
    <nav id="bar" style="position:fixed;bottom:0;left:50%;translate:-50%;width:400px;height:50px;background:red"><button>Menu</button></nav>`),
  '/state': page('State', `<input type="text" id="t" aria-label="Text"><input type="checkbox" id="c" aria-label="Box"><input type="password" id="p" aria-label="Secret">
    <canvas width="40" height="40"></canvas><p onclick="alert(1)">asset:text</p><a href="javascript:alert(1)">Script</a>
    <img src="/pic.svg" alt=""><script>const g=document.querySelector('canvas').getContext('2d');g.fillStyle='red';g.fillRect(0,0,40,40)</script>`),
  '/shell': page('Shell', `<div id="main" style="position:fixed;inset:60px 0 0 0;overflow:auto"><div style="height:1940px"></div><button style="height:30px;display:block">Last</button></div>`),
  '/live': page('Live', `<p id="n">0</p><script>new EventSource('/events').onmessage=e=>{document.querySelector('#n').textContent=e.data}</script>`),
  // Where a press can be missed: no control, a shadow root, a frame, only shown under the mouse.
  '/crowd': page('Crowd', `<button id="like">Like</button> <button id="more">More</button>
    <nav hidden><button onclick="this.textContent='Alerts on'">Alerts</button><button onclick="location.href='/welcome'">About</button></nav>
    <div id="card" onclick="location.href='/welcome'" style="padding:9px">A card</div><span id="host"></span>
    <iframe src="/leads" title="Inside" width="300" height="60"></iframe>
    <div class="row"><a href="/item/1">Item one <button class="del">Delete</button></a></div><style>.del{opacity:0}.row:hover .del{opacity:1}</style>
    <div class="row2">Item two <button class="gone">Remove</button></div><style>.gone{display:none}.row2:hover .gone{display:inline}</style>
    <dialog id="ask">Really?<button>Yes</button></dialog>
    <script>const $=(s)=>document.querySelector(s);$('#more').onclick=()=>{$('nav').hidden=false}
    addEventListener('keydown',e=>{if(e.key==='g')location.href='/welcome'})
    $('.gone').onclick=()=>{location.href='/welcome'};$('.del').onclick=e=>{e.preventDefault();$('#ask').showModal()}
    const b=document.createElement('button');b.textContent='Deep';b.onclick=()=>{location.href='/welcome'};$('#host').attachShadow({mode:'open'}).append(b)</script>`),
  '/sheet': page('Sheet', `<div id="rest"><button>Behind</button><div style="height:1500px"></div><a href="/shop">Far behind</a></div>
    <div role="dialog" id="s" hidden style="position:fixed;inset:200px 0 0"><button>Close</button></div>
    <div role="dialog" id="tip"><button>Got it</button></div>
    <script>if(location.search){document.querySelector('#rest').ariaHidden='true';document.querySelector('#tip').remove();document.querySelector('#s').hidden=false}</script>`),
  '/leads': page('Leads', `<button onclick="parent.location.href='/welcome'">Out</button>`),
  '/tick-page': page('Ticks', `<script>setInterval(()=>fetch('/tick'),200)</script>`),
  '/restless': page('Restless', `<script>setInterval(()=>fetch('/tick?t='+Math.random()),200)</script>`),
  '/hanging': page('Hanging', `<script>fetch('/hang')</script>`),
  '/moved': page('Moved', '<a href="/old">Old address</a> <a href="/shop">Shop</a>'),
  '/api-page': page('Api', `<p id="n">…</p><script>fetch('/api/thing').then(r=>r.json()).then(d=>{document.querySelector('#n').textContent=d.name+' '+new Date().getFullYear()})</script>`),
}

/** Different every time it is asked for: what a rule knows, what the app marks, and what nobody can know. */
const RESTLESS = {
  '/stamp': (/** @type {number} */ n) => page('Stamp', `<div style="font:30px monospace"><p>As of 12:${20 + (n % 10)}:07, order x${n % 10}k${n % 10}m4p9q2</p><p style="width:150px" data-atlas-varies>Lot ${n % 10}${n % 10}</p></div>`),
  '/names': (/** @type {number} */ n) => page('Names', `<p>Signed in</p><p class="p-4 guest-name" style="font-size:40px">Guest number ${n}</p><p>Welcome</p>`),
}

/** Every state is drawn anew, as frameworks do: no element outlives a click. */
const CLIENT = page('Client', `<main></main><script>
const main=document.querySelector('main')
const views={
 '/app':()=>'<button data-go="/app/list">Start</button><button data-again>Count</button>',
 '/app/list':()=>'<button data-go="/app/item/7">Seven</button><button data-menu>More</button><nav hidden><button data-go="/app/about">About</button></nav>',
 '/app/item/7':()=>'<p>Seven it is</p><button data-go="/app/list">Back</button>',
 '/app/about':()=>'<p>About this</p>'}
const draw=()=>{main.innerHTML=views[location.pathname]()}
main.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return
 if('again' in b.dataset)return draw()
 if('menu' in b.dataset){main.querySelector('nav').hidden=false;return}
 history.pushState(null,'',b.dataset.go);draw()})
addEventListener('popstate',draw);draw()</script>`)

export async function startApp() {
  let crashes = 1
  let times = 0
  /** @type {string[]} */
  const asked = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    const p = url.pathname
    asked.push(p)
    const send = (/** @type {number} */ code, /** @type {string} */ type, /** @type {string} */ body) => res.writeHead(code, { 'content-type': type }).end(body)
    if (req.method === 'POST' && p === '/login') return res.writeHead(303, { location: '/welcome' }).end()
    if (p === '/style.css') return send(200, 'text/css', `@import "/more.css";.flag{display:block;width:20px;height:20px}.flag-de{background:url(/flags/de.svg)}.flag-fr{background:url('/flags/fr.svg')}`)
    if (p === '/more.css') return send(200, 'text/css', 'body{font-family:sans-serif;color:#222}.wide{width:200px;height:40px}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}')
    if (p.startsWith('/flags/') || p === '/pic.svg') return send(200, 'image/svg+xml', SVG(p === '/pic.svg' ? 'green' : 'gold'))
    if (p === '/events') return void res.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 7\n\n')
    if (p === '/hang') return
    if (p === '/tick') return send(200, 'text/plain', '')
    if (p === '/old' && req.headers.referer?.endsWith('/moved')) return res.writeHead(302, { location: '/welcome' }).end()
    if (p === '/old') return send(200, 'text/html', page('Old', '<p>Old</p>'))
    if (p === '/shaky') return send(200, 'text/html', crashes-- > 0 ? page('Shaky', '<p class="crash">Crashed</p>') : page('Shaky', '<p>Fine now</p>'))
    if (p === '/always-broken') return send(200, 'text/html', page('Broken', '<p class="crash">Crashed</p>'))
    if (p.startsWith('/app')) return send(200, 'text/html', CLIENT)
    const restless = RESTLESS[/** @type {keyof typeof RESTLESS} */ (p)]
    if (restless) return send(200, 'text/html', restless(++times))
    const html = PAGES[/** @type {keyof typeof PAGES} */ (p)]
    return html ? send(200, 'text/html', html) : send(404, 'text/html', page('Nothing here', '<p>404</p>'))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)))
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address())
  return { base: `http://127.0.0.1:${port}`, asked, close: () => new Promise((done) => (server.closeAllConnections(), server.close(() => done(null)))) }
}

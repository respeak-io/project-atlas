/** A frozen page as a file of its own, two folders below the atlas. `asset:<file>` becomes a path. */
const attr = (/** @type {unknown} */ v) => String(v).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
const attrs = (/** @type {{ cls: string, style: string, attrs: [string, string][] }} */ n) =>
  [['class', n.cls], ['style', n.style], ...n.attrs].filter(([, v]) => v !== '' || !'class style'.includes(v))
    .filter(([k, v]) => !((k === 'class' || k === 'style') && !v))
    .map(([k, v]) => ` ${k}="${attr(v)}"`).join('')

/**
 * @param {{ title: string, lang: string, width: number, markup: string,
 *   html: { cls: string, style: string, attrs: [string, string][] },
 *   body: { cls: string, style: string, attrs: [string, string][] } }} snap
 * @param {(string | { file: string, media: string })[]} sheets file names in `assets/`, in cascade order
 */
export const standalone = (snap, sheets) => `<!doctype html>
<html lang="${attr(snap.lang)}"${attrs(snap.html)}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=${snap.width}">
<title>${attr(snap.title)}</title>
${sheets.map((s) => (typeof s === 'string' ? { file: s, media: '' } : s))
  .map((s) => `<link rel="stylesheet" href="../../assets/${s.file}"${s.media ? ` media="${attr(s.media)}"` : ''}>`).join('\n')}
<style>*,*::before,*::after{animation:none!important;transition:none!important}</style>
</head>
<body${attrs(snap.body)}>
${snap.markup.replace(/asset:(?=[0-9a-f]{16}\.)/g, '../../assets/')}
</body>
</html>
`

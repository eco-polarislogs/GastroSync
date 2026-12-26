/**
 * Fiş görseli: sunucunun ürettiği fiş satırları (/print/checks/{id}/preview) yazıcıya giden
 * ESC/POS çıktısıyla birebir aynıdır. Yazıcı olmadan bu satırlar ekranda gösterilir,
 * tarayıcıdan yazdırılır (PDF olarak kaydedilebilir) veya PNG resim olarak indirilir.
 */

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

/** 80 mm termal kâğıt görünümünde bağımsız HTML belge (yazdır / PDF için) */
export function receiptHtml(preview) {
  const body = (preview?.rows || []).map((r) => {
    if (r.kind === 'rule') return '<div class="rule"></div>'
    const cls = [r.align === 'center' ? 'c' : '', r.bold ? 'b' : '', r.big ? 'big' : ''].join(' ')
    if (r.kind === 'pair') return `<div class="pair ${cls}"><span>${esc(r.text)}</span><span>${esc(r.right)}</span></div>`
    return `<div class="${cls}">${esc(r.text)}</div>`
  }).join('')
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${esc(preview?.checkNo || 'Fiş')}</title>
<style>
@page { size: 80mm auto; margin: 4mm; }
* { box-sizing: border-box; }
body { margin: 0; background: #fff; color: #111; font: 12px/1.45 "Courier New", ui-monospace, monospace; white-space: pre-wrap; }
.paper { width: 72mm; margin: 0 auto; padding: 6px 0; }
.c { text-align: center; } .b { font-weight: 700; } .big { font-size: 16px; }
.pair { display: flex; justify-content: space-between; gap: 8px; } .pair span:last-child { white-space: nowrap; }
.rule { border-top: 1px dashed #111; margin: 6px 0; }
</style></head><body><div class="paper">${body}</div></body></html>`
}

/** Yeni pencerede yazdırma diyaloğunu açar; tarayıcıdan "PDF olarak kaydet" seçilebilir */
export function printReceipt(preview) {
  const w = window.open('', '_blank', 'width=420,height=720')
  if (!w) throw new Error('Açılır pencere engellendi; tarayıcıda bu siteye izin verin.')
  w.document.open()
  w.document.write(receiptHtml(preview))
  w.document.close()
  w.focus()
  setTimeout(() => { w.print() }, 250)
}

/** Fişi kanvasa çizip PNG olarak indirir (paylaşma / WhatsApp / e-posta için) */
export function downloadReceiptPng(preview, filename) {
  const rows = preview?.rows || []
  const scale = 2
  const W = 384 // 80 mm termal fiş ≈ 384 px
  const pad = 18
  const font = (r) => `${r.bold ? '700 ' : ''}${r.big ? 18 : 13}px "Courier New", monospace`
  const lineH = (r) => (r.kind === 'rule' ? 14 : r.big ? 26 : 19)
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')

  // Uzun metinleri satır genişliğine göre sar
  const layout = []
  rows.forEach((r) => {
    if (r.kind !== 'text') { layout.push(r); return }
    ctx.font = font(r)
    const words = String(r.text || '').split(' ')
    let cur = ''
    words.forEach((w) => {
      const next = cur ? `${cur} ${w}` : w
      if (ctx.measureText(next).width > W - pad * 2 && cur) { layout.push({ ...r, text: cur }); cur = w } else cur = next
    })
    layout.push({ ...r, text: cur })
  })

  const H = pad * 2 + layout.reduce((h, r) => h + lineH(r), 0) + 10
  canvas.width = W * scale
  canvas.height = H * scale
  ctx.scale(scale, scale)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#111111'
  ctx.textBaseline = 'top'
  let y = pad
  layout.forEach((r) => {
    if (r.kind === 'rule') {
      ctx.strokeStyle = '#111'
      ctx.setLineDash([4, 3])
      ctx.beginPath(); ctx.moveTo(pad, y + 6); ctx.lineTo(W - pad, y + 6); ctx.stroke()
      ctx.setLineDash([])
    } else if (r.kind === 'pair') {
      ctx.font = font(r)
      const right = String(r.right || '')
      const rw = ctx.measureText(right).width
      let left = String(r.text || '')
      while (left.length > 1 && ctx.measureText(left).width > W - pad * 2 - rw - 10) left = left.slice(0, -1)
      ctx.textAlign = 'left'; ctx.fillText(left, pad, y)
      ctx.textAlign = 'right'; ctx.fillText(right, W - pad, y)
    } else {
      ctx.font = font(r)
      ctx.textAlign = r.align === 'center' ? 'center' : 'left'
      ctx.fillText(String(r.text || ''), r.align === 'center' ? W / 2 : pad, y)
    }
    y += lineH(r)
  })

  const a = document.createElement('a')
  a.href = canvas.toDataURL('image/png')
  a.download = filename || `${preview?.checkNo || 'fis'}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
}

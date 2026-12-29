import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { ExportDoc } from './model'

const cache = new Map<string, Promise<string>>()
const load = (f: string, as: 'b64' | 'url' = 'b64') => {
  if (!cache.has(f)) cache.set(f, fetch(f).then(async r => { if (!r.ok) throw new Error(`Missing file ${f}`); const u = new Uint8Array(await r.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s) }).catch(e => { cache.delete(f); throw e }))
  return cache.get(f)!.then(b => (as === 'url' ? 'data:image/jpeg;base64,' + b : b))
}
const CJK = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/, ARAB = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFEFF]/
const NAVY: [number, number, number] = [16, 42, 84], GREY: [number, number, number] = [95, 107, 125]

export async function toPdf(d: ExportDoc): Promise<Blob> {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true })
  const all = JSON.stringify(d)
  const add = async (file: string, name: string, style: string) => { pdf.addFileToVFS(`${name}-${style}.ttf`, await load(file)); pdf.addFont(`${name}-${style}.ttf`, name, style) }
  await add('fonts/NotoSans-Regular.ttf', 'Noto', 'normal'); await add('fonts/NotoSans-Bold.ttf', 'Noto', 'bold')
  if (CJK.test(all)) { await add('fonts/NotoSansSC.ttf', 'CJK', 'normal') }
  if (ARAB.test(all)) { await add('fonts/NotoNaskhArabic.ttf', 'Arab', 'normal') }
  const fontOf = (s: string, bold = false): [string, string] => (CJK.test(s) ? ['CJK', 'normal'] : ARAB.test(s) ? ['Arab', 'normal'] : ['Noto', bold ? 'bold' : 'normal'])
  const W = 210, L = 18, R = 18, T = 34, B = 20, w = W - L - R, bottom = 297 - B
  let y = T
  const room = (h: number) => { if (y + h > bottom) { pdf.addPage(); y = T } }
  const text = (s: string, o: { size?: number; bold?: boolean; x?: number; color?: [number, number, number]; gap?: number; keep?: number } = {}) => {
    const size = o.size ?? 10, x = o.x ?? L, lh = size * 0.3528 * 1.42
    pdf.setFont(...fontOf(s, o.bold)); pdf.setFontSize(size); pdf.setTextColor(...(o.color ?? [30, 36, 48]))
    const lines = pdf.splitTextToSize(s, W - R - x) as string[]
    room(Math.min(lines.length, 2) * lh + (o.keep ?? 0))
    for (const l of lines) { room(lh); pdf.text(l, x, y + size * 0.3528); y += lh }
    y += o.gap ?? 1.2
  }
  text(d.title, { size: 17, bold: true, color: NAVY, gap: 0.5 })
  if (d.meeting) text(d.meeting, { size: 11, color: GREY, gap: 3 })
  const tbl = (head: string[] | null, rows: string[][], widths: number[], meta = false) => {
    autoTable(pdf, {
      startY: y, margin: { left: L, right: R, top: T, bottom: B }, head: head ? [head] : undefined, body: rows, theme: 'grid', rowPageBreak: 'avoid',
      styles: { font: 'Noto', fontSize: 9, cellPadding: 1.9, textColor: [30, 36, 48], lineColor: [213, 220, 230], lineWidth: 0.2, overflow: 'linebreak', valign: 'top' },
      headStyles: { fillColor: NAVY, textColor: 255, fontStyle: 'bold' }, alternateRowStyles: meta ? {} : { fillColor: [246, 248, 251] },
      columnStyles: Object.fromEntries(widths.map((p, i) => [i, { cellWidth: (w * p) / 100, ...(meta && i === 0 ? { fontStyle: 'bold', fillColor: [240, 244, 249], textColor: NAVY } : {}) }])) as any,
      didParseCell: c => { const s = c.cell.text.join(' '); const [f, st] = fontOf(s, c.cell.styles.fontStyle === 'bold'); if (f !== 'Noto') { c.cell.styles.font = f; c.cell.styles.fontStyle = st as any } },
    })
    y = (pdf as any).lastAutoTable.finalY + 4
  }
  for (const b of d.blocks) {
    if (b.t === 'h') { y += b.level === 1 ? 3 : 1.5; text(b.text, { size: b.level === 1 ? 12.5 : 11, bold: true, color: NAVY, gap: b.level === 1 ? 0.6 : 1, keep: 12 }); if (b.level === 1) { pdf.setDrawColor(213, 220, 230); pdf.setLineWidth(0.3); pdf.line(L, y, W - R, y); y += 2 } }
    else if (b.t === 'p') text(b.text, { bold: b.bold, keep: b.bold ? 6 : 0 })
    else if (b.t === 'li') { room(5); const p = pdf.getNumberOfPages(), y0 = y; pdf.setFillColor(...NAVY); text(b.text, { x: L + 5 }); const now = pdf.getNumberOfPages(); pdf.setPage(p); pdf.circle(L + 1.8, y0 + 2.2, 0.55, 'F'); pdf.setPage(now) }
    else if (b.t === 'meta') tbl(null, b.rows, [26, 74], true)
    else if (b.t === 'table') tbl(b.head, b.rows, b.widths)
    else { text(`${b.who}   ${b.time}${b.flag ? `   ${b.flag}` : ''}`, { size: 9, bold: true, color: b.flag ? [160, 82, 10] : NAVY, gap: 0, keep: 6 }); text(b.text, { gap: 2.6 }) }
  }
  const logo = await load('icons/logo-print.jpg', 'url').catch(() => '')
  const n = pdf.getNumberOfPages()
  const line = (s: string, x: number, yy: number, o: any = {}) => { pdf.setFont(...fontOf(s, o.bold)); pdf.text(s, x, yy, o.opt) }
  for (let i = 1; i <= n; i++) {
    pdf.setPage(i)
    if (logo) pdf.addImage(logo, 'JPEG', L, 9, 16.4, 16)
    pdf.setFontSize(11.5); pdf.setTextColor(...NAVY); line(d.company || 'Meeting', L + 21, 16, { bold: true })
    pdf.setFontSize(8.5); pdf.setTextColor(...GREY); line(cut(pdf, d.meeting, 105), L + 21, 21)
    line(d.date, W - R, 16, { opt: { align: 'right' } })
    if (d.draft) { pdf.setTextColor(178, 60, 20); line('DRAFT, not yet approved', W - R, 21, { opt: { align: 'right' }, bold: true }) }
    pdf.setDrawColor(...NAVY); pdf.setLineWidth(0.5); pdf.line(L, 28, W - R, 28)
    pdf.setDrawColor(213, 220, 230); pdf.setLineWidth(0.2); pdf.line(L, 284, W - R, 284)
    pdf.setFontSize(8); pdf.setTextColor(...GREY); line(`${d.title}. Prepared with Meeting Minutes AI`, L, 289); line(`Page ${i} of ${n}`, W - R, 289, { opt: { align: 'right' } })
  }
  pdf.setProperties({ title: `${d.title} - ${d.meeting}`, author: d.company, creator: 'Meeting Minutes AI' })
  return pdf.output('blob')
}
function cut(pdf: jsPDF, s: string, max: number) { if (pdf.getTextWidth(s) <= max) return s; while (s && pdf.getTextWidth(s + '…') > max) s = s.slice(0, -1); return s + '…' }

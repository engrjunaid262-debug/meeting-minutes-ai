import { AlignmentType, BorderStyle, Document, Footer, Header, HeadingLevel, ImageRun, Packer, PageNumber, Paragraph, ShadingType, TabStopType, Table, TableCell, TableRow, TextRun, WidthType, LevelFormat } from 'docx'
import type { ExportDoc } from './model'

const NAVY = '102A54', GREY = '5F6B7D', W = 9866
export async function toDocx(d: ExportDoc): Promise<Blob> {
  const logo = await fetch('icons/logo-print.jpg').then(r => r.arrayBuffer()).catch(() => null)
  const line = { style: BorderStyle.SINGLE, size: 4, color: 'D5DCE6' }, borders = { top: line, bottom: line, left: line, right: line }
  const cell = (t: string, pct: number, o: { head?: boolean; label?: boolean; alt?: boolean } = {}) => new TableCell({
    width: { size: Math.round((W * pct) / 100), type: WidthType.DXA }, borders, margins: { top: 70, bottom: 70, left: 100, right: 100 },
    shading: o.head ? { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' } : o.label ? { type: ShadingType.CLEAR, fill: 'F0F4F9', color: 'auto' } : undefined,
    children: [new Paragraph({ children: [new TextRun({ text: t, bold: o.head || o.label, color: o.head ? 'FFFFFF' : o.label ? NAVY : undefined, size: 19 })] })],
  })
  const table = (rows: TableRow[], widths: number[]) => new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: widths.map(p => Math.round((W * p) / 100)), rows })
  const body: (Paragraph | Table)[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(d.title)] }),
    ...(d.meeting ? [new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: d.meeting, color: GREY, size: 24 })] })] : []),
  ]
  for (const b of d.blocks) {
    if (b.t === 'h') body.push(new Paragraph({ heading: b.level === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2, children: [new TextRun(b.text)] }))
    else if (b.t === 'p') body.push(new Paragraph({ spacing: { after: 80, before: b.bold ? 120 : 0 }, keepNext: b.bold, children: [new TextRun({ text: b.text, bold: b.bold })] }))
    else if (b.t === 'li') body.push(new Paragraph({ numbering: { reference: 'b', level: 0 }, spacing: { after: 50 }, children: [new TextRun(b.text)] }))
    else if (b.t === 'say') body.push(new Paragraph({ keepNext: true, spacing: { before: 140 }, children: [new TextRun({ text: b.who, bold: true, color: NAVY }), new TextRun({ text: `   ${b.time}`, color: GREY, size: 18 }), ...(b.flag ? [new TextRun({ text: `   ${b.flag}`, color: 'A0520A', bold: true, size: 18 })] : [])] }), new Paragraph({ children: [new TextRun(b.text)] }))
    else {
      if (b.t === 'meta') body.push(table(b.rows.map(([k, v]) => new TableRow({ cantSplit: true, children: [cell(k, 26, { label: true }), cell(v, 74)] })), [26, 74]))
      else body.push(table([new TableRow({ tableHeader: true, children: b.head.map((h, i) => cell(h, b.widths[i], { head: true })) }), ...b.rows.map(r => new TableRow({ cantSplit: true, children: r.map((c, i) => cell(c, b.widths[i])) }))], b.widths))
      body.push(new Paragraph({ children: [] }))
    }
  }
  const right = [{ type: TabStopType.RIGHT, position: W }]
  const doc = new Document({
    title: `${d.title} - ${d.meeting}`, creator: d.company || 'Meeting Minutes AI', description: 'Prepared with Meeting Minutes AI',
    styles: {
      default: { document: { run: { font: 'Calibri', size: 21 } } },
      paragraphStyles: [
        { id: 'Title', name: 'Title', basedOn: 'Normal', next: 'Normal', run: { size: 36, bold: true, color: NAVY }, paragraph: { spacing: { after: 60 } } },
        { id: 'Heading1', name: 'heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 27, bold: true, color: NAVY }, paragraph: { spacing: { before: 280, after: 100 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { size: 23, bold: true, color: NAVY }, paragraph: { spacing: { before: 200, after: 80 }, keepNext: true, outlineLevel: 1 } },
      ],
    },
    numbering: { config: [{ reference: 'b', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 240 } } } }] }] },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1900, bottom: 1100, left: 1020, right: 1020, header: 500, footer: 500 } } },
      headers: { default: new Header({ children: [new Paragraph({ tabStops: right, border: { bottom: { style: BorderStyle.SINGLE, size: 10, color: NAVY, space: 6 } }, children: [...(logo ? [new ImageRun({ type: 'jpg', data: logo, transformation: { width: 50, height: 49 } })] : []), new TextRun({ text: `   ${d.company || 'Meeting'}`, bold: true, color: NAVY, size: 24 }), new TextRun({ text: `\t${d.date}${d.draft ? '   DRAFT, not yet approved' : ''}`, color: d.draft ? 'B23C14' : GREY, size: 17 })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ tabStops: right, children: [new TextRun({ text: `${d.title}. Prepared with Meeting Minutes AI\tPage `, color: GREY, size: 16 }), new TextRun({ children: [PageNumber.CURRENT], color: GREY, size: 16 }), new TextRun({ text: ' of ', color: GREY, size: 16 }), new TextRun({ children: [PageNumber.TOTAL_PAGES], color: GREY, size: 16 })] })] }) },
      children: body,
    }],
  })
  return Packer.toBlob(doc)
}

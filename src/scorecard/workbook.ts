import type { AppLanguage } from '../adapters/language'
import type { MatchResults } from './results'
import type { WorkbookContext } from './workbook-data'
import { reportSheets, type ReportSheet } from './workbook-sheets'
import { zipText } from './zip'

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

// 只写数值和内联文本，不把用户填写的名称当成公式、超链接或 XML。
function escapeText(text: string) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/_x([0-9a-f]{4})_/gi, '_x005F_x$1_')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 样式 0–3 为默认、标题、说明和表头。4–8 与 9–13 为白底和灰底的相同五种单元格。
function styles() {
  const font = (size: number, color: string, bold = false) =>
    `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/></font>`
  const fill = (color: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`
  const xf = (fontId: number, fillId = 0, format = 0, align = 'left', border = 0) =>
    `<xf numFmtId="${format}" fontId="${fontId}" fillId="${fillId}" borderId="${border}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="${align}" vertical="center" wrapText="1"/></xf>`
  const cells = [xf(0), xf(1), xf(2), xf(3, 2, 0, 'center', 1)]
  for (const bg of [0, 3]) {
    cells.push(xf(4, bg), xf(4, bg, 0, 'center'), xf(5, bg, 165, 'center'),
      xf(6, bg, 165, 'center'), xf(4, bg, 164, 'center'))
  }
  for (const format of [10, 166]) cells.push(xf(4, 0, format, 'center'), xf(4, 3, format, 'center'))
  return xml + `<styleSheet xmlns="${ns}">
<numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/><numFmt numFmtId="165" formatCode="+#,##0;-#,##0;0"/><numFmt numFmtId="166" formatCode="[h]:mm:ss"/></numFmts>
<fonts count="7">${font(11, '282828')}${font(16, '202020', true)}${font(10, '666666')}${font(11, '242424', true)}${font(11, '282828')}${font(11, '222222', true)}${font(11, 'B42318', true)}</fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fill('EDEDED')}${fill('FAFAFA')}</fills>
<borders count="2"><border/><border><bottom style="thin"><color rgb="FFC8C8C8"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${cells.length}">${cells.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
}

function textCell(address: string, style: number, value: string) {
  if (value.length > 32767) throw new Error('Excel text too long')
  return `<c r="${address}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeText(value)}</t></is></c>`
}

function row(index: number, height: number, cells: string) {
  return `<row r="${index}" ht="${height}" customHeight="1">${cells}</row>`
}

function textHeight(value: string, width: number) {
  const lines = value.split('\n').reduce((n, line) =>
    n + Math.max(1, Math.ceil(line.replace(/[^\x00-\xff]/g, 'xx').length / (width - 2))), 0)
  return Math.min(408, lines * 16 + 5)
}

function* sheetXml(sheet: ReportSheet) {
  const { columns } = sheet
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  const last = letters[columns.length - 1]
  const widths = columns.map(([, w], i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')
  const header = columns.map(([label], i) => textCell(letters[i] + '3', 3, label)).join('')
  const headingHeight = Math.max(32, ...columns.map(([label, width]) => textHeight(label, width - 2)))
  let chunk = xml + `<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${widths}</cols><sheetData>` + row(1, 32, textCell('A1', 1, sheet.title)) +
    row(2, 26, textCell('A2', 2, sheet.note)) + row(3, headingHeight, header)
  let n = 3
  for (const values of sheet.rows()) {
    if (++n > 1048576 || !last || values.length !== columns.length) throw new Error('Invalid sheet dimensions')
    const stripe = n % 2
    const base = stripe ? 9 : 4
    let height = 21
    const cells = values.map((value, i) => {
      const address = letters[i] + n
      if (value === null) return `<c r="${address}" s="${base}"/>`
      const [, width, format] = columns[i]
      if (typeof value === 'string') {
        height = Math.max(height, textHeight(value, width))
        return textCell(address, base, value)
      }
      if (!Number.isFinite(value)) throw new Error('Invalid result')
      let style = base + 1
      if (format === 'date') style = base + 4
      else if (format === 'percent') style = 14 + stripe
      else if (format === 'duration') style = 16 + stripe
      else if ((format === 'points' || format === 'penalty') && Number.isInteger(value)) {
        style = base + (format === 'penalty' && value < 0 ? 3 : 2)
      }
      if (Math.abs(value) >= 1e15) return textCell(address, style, String(value))
      return `<c r="${address}" s="${style}"><v>${value}</v></c>`
    }).join('')
    chunk += row(n, height, cells)
    if (chunk.length >= 64 * 1024) {
      yield chunk
      chunk = ''
    }
  }
  yield chunk + `</sheetData><autoFilter ref="A3:${last}${n}"/>` +
    `<mergeCells count="2"><mergeCell ref="A1:${last}1"/><mergeCell ref="A2:${last}2"/></mergeCells>` +
    '<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>' +
    '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>'
}

function pack(sheets: ReportSheet[]) {
  const content = sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${mime}worksheet+xml"/>`).join('')
  const tabs = sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
  const links = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
  const files: Record<string, string | Iterable<string>> = {
    '[Content_Types].xml': xml + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>${content}</Types>`,
    '_rels/.rels': xml + `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': xml + `<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${tabs}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': xml + `<Relationships xmlns="${packageRel}">${links}<Relationship Id="styles" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': styles(),
  }
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s) })
  return zipText(files)
}

export function resultsXlsx(results: MatchResults, language: AppLanguage, context?: readonly WorkbookContext[]) {
  return pack(reportSheets(results, language, context))
}

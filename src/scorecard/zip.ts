// 使用仅含压缩器的发行文件，避免 uni-app 把上游源码注释里的 C 预处理指令当成条件编译。
import pako from 'pako/dist/pako_deflate.min.js'

function utf8(text: string) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text)
  // 部分微信运行环境没有 TextEncoder。
  const out = new Uint8Array(text.length * 3)
  let pos = 0
  for (let i = 0; i < text.length; i++) {
    let code = text.codePointAt(i)!
    if (code > 0xffff) i++
    else if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd
    if (code < 0x80) {
      out[pos++] = code
      continue
    }
    if (code < 0x800) out[pos++] = 0xc0 | (code >> 6)
    else {
      if (code < 0x10000) out[pos++] = 0xe0 | (code >> 12)
      else {
        out[pos++] = 0xf0 | (code >> 18)
        out[pos++] = 0x80 | ((code >> 12) & 63)
      }
      out[pos++] = 0x80 | ((code >> 6) & 63)
    }
    out[pos++] = 0x80 | (code & 63)
  }
  return out.subarray(0, pos)
}

// ZIP 条目使用原始 DEFLATE。每块写入后即可释放 XML，最终只拼接各表的压缩数据。
export function zipText(files: Record<string, string | Iterable<string>>): ArrayBuffer {
  const crcTable = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let n = i
    for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1
    crcTable[i] = n
  }
  const entries = Object.entries(files).map(([key, source]) => {
    const deflate = new pako.Deflate({ raw: true, level: 1 })
    let size = 0
    let crc = -1
    for (const text of typeof source === 'string' ? [source] : source) {
      const bytes = utf8(text)
      size += bytes.length
      for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255]
      if (!deflate.push(bytes, false)) throw new Error('Cannot compress worksheet')
    }
    if (!deflate.push(new Uint8Array(0), true)) throw new Error('Cannot finish worksheet')
    return { name: utf8(key), data: deflate.result, size, crc: ~crc }
  })
  const directory = entries.reduce((sum, e) => sum + 30 + e.name.length + e.data.length, 0)
  const directorySize = entries.reduce((sum, e) => sum + 46 + e.name.length, 0)
  const buffer = new ArrayBuffer(directory + directorySize + 22)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  const u16 = (at: number, n: number) => view.setUint16(at, n, true)
  const u32 = (at: number, n: number) => view.setUint32(at, n, true)
  let offset = 0
  let cursor = directory
  for (const { name, data, size, crc } of entries) {
    // 本地文件头和中央目录共用版本、时间、CRC、长度字段。
    u32(offset, 0x04034b50)
    u16(offset + 4, 20)
    u16(offset + 6, 0x0800)
    u16(offset + 8, 8)
    u16(offset + 12, 33) // DOS 日期下限 1980-01-01
    u32(offset + 14, crc)
    u32(offset + 18, data.length)
    u32(offset + 22, size)
    u16(offset + 26, name.length)
    bytes.set(name, offset + 30)
    bytes.set(data, offset + 30 + name.length)
    u32(cursor, 0x02014b50)
    u16(cursor + 4, 20)
    bytes.set(bytes.subarray(offset + 4, offset + 30), cursor + 6)
    u32(cursor + 42, offset)
    bytes.set(name, cursor + 46)
    cursor += 46 + name.length
    offset += 30 + name.length + data.length
  }
  u32(cursor, 0x06054b50)
  u16(cursor + 8, entries.length)
  u16(cursor + 10, entries.length)
  u32(cursor + 12, directorySize)
  u32(cursor + 16, directory)
  return buffer
}

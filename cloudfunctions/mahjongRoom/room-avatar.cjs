const MAX_AVATAR_BYTES = 40 * 1024
const MAX_AVATAR_SIDE = 128
const MAX_BASE64_LENGTH = Math.ceil(MAX_AVATAR_BYTES / 3) * 4
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const PNG_METADATA = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf'])
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2])
const JPEG_METADATA = new Set([0xe1, 0xed, 0xfe])

function validSize(width, height) {
  return width > 0 && height > 0 && width <= MAX_AVATAR_SIDE && height <= MAX_AVATAR_SIDE
}

function pngThumbnail(image) {
  if (image.length < 33 || !image.subarray(0, 8).equals(PNG_SIGNATURE) ||
    image.readUInt32BE(8) !== 13 || image.toString('ascii', 12, 16) !== 'IHDR' ||
    !validSize(image.readUInt32BE(16), image.readUInt32BE(20))) return

  const chunks = [PNG_SIGNATURE]
  let hasData = false
  for (let offset = 8; offset + 12 <= image.length;) {
    const length = image.readUInt32BE(offset)
    const end = offset + length + 12
    if (end > image.length) return
    const type = image.toString('ascii', offset + 4, offset + 8)
    if ((type === 'IHDR' && offset !== 8) || type === 'acTL') return
    if (!PNG_METADATA.has(type)) chunks.push(image.subarray(offset, end))
    if (type === 'IDAT' && length > 0) hasData = true
    if (type === 'IEND') {
      if (hasData && length === 0 && end === image.length) return Buffer.concat(chunks)
      return
    }
    offset = end
  }
}

function jpegThumbnail(image) {
  if (image.length < 4 || image.readUInt16BE(0) !== 0xffd8 || image.readUInt16BE(image.length - 2) !== 0xffd9) return

  const segments = [image.subarray(0, 2)]
  let hasFrame = false
  for (let offset = 2; offset + 4 <= image.length;) {
    const start = offset
    if (image[offset] !== 0xff) return
    while (image[offset] === 0xff) offset++
    const marker = image[offset++]
    if (offset + 2 > image.length) return
    const length = image.readUInt16BE(offset)
    const end = offset + length
    if (length < 2 || end > image.length - 2) return
    if (JPEG_FRAME_MARKERS.has(marker)) {
      if (hasFrame || length < 8 || !validSize(image.readUInt16BE(offset + 5), image.readUInt16BE(offset + 3))) return
      hasFrame = true
    }
    if (marker === 0xda) {
      if (hasFrame && end < image.length - 2) return Buffer.concat([...segments, image.subarray(start)])
      return
    }
    if (!JPEG_METADATA.has(marker)) segments.push(image.subarray(start, end))
    offset = end
  }
}

function avatarDataUrl(avatar) {
  const mime = avatar?.mime
  const data = avatar?.data
  if ((mime !== 'image/png' && mime !== 'image/jpeg') ||
    typeof data !== 'string' || !data.length || data.length > MAX_BASE64_LENGTH) return
  const image = Buffer.from(data, 'base64')
  if (image.length > MAX_AVATAR_BYTES || image.toString('base64') !== data) return
  const thumbnail = mime === 'image/png' ? pngThumbnail(image) : jpegThumbnail(image)
  if (thumbnail) return `data:${mime};base64,${thumbnail.toString('base64')}`
}

module.exports = { avatarDataUrl }

const { randomBytes } = require('node:crypto')

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const MAX_CODE_BYTES = 128 * 1024
const ENV_VERSIONS = new Set(['develop', 'trial', 'release'])

function makeScene() {
  // 24 random bytes fill WeChat's 32-character scene field without padding.
  return randomBytes(24).toString('base64url')
}

function isScene(value) {
  return typeof value === 'string' && value.length === 32 && /^[A-Za-z0-9_-]+$/.test(value)
}

function isRoomCodeVersion(value) {
  return ENV_VERSIONS.has(value)
}

function roomCodeDataUrl(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length <= PNG_SIGNATURE.length || bytes.length > MAX_CODE_BYTES) return
  const image = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes)
  if (image.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return `data:image/png;base64,${image.toString('base64')}`
  }
  if (image.readUInt16BE(0) === 0xffd8 && image[2] === 0xff && image.readUInt16BE(image.length - 2) === 0xffd9) {
    return `data:image/jpeg;base64,${image.toString('base64')}`
  }
}

module.exports = { makeScene, isScene, isRoomCodeVersion, roomCodeDataUrl }

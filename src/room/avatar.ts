import type { RoomAvatar } from './types'

declare const wx: {
  compressImage(options: {
    src: string
    quality: number
    compressedWidth: number
    compressedHeight: number
    success(result: { tempFilePath: string }): void
    fail(): void
  }): void
  getFileSystemManager(): {
    readFile(options: {
      filePath: string
      encoding: 'base64'
      success(result: { data: string }): void
      fail(): void
    }): void
  }
}

const thumbnailSize = 96
const maxThumbnailBytes = 40 * 1024

export async function prepareRoomAvatar(path: string): Promise<RoomAvatar> {
  const readFailed = () => new Error('头像处理失败，请重新选择。')
  const thumbnail = await new Promise<string>((resolve, reject) => {
    wx.compressImage({
      src: path,
      quality: 75,
      compressedWidth: thumbnailSize,
      compressedHeight: thumbnailSize,
      success: ({ tempFilePath }) => resolve(tempFilePath),
      fail: () => reject(readFailed()),
    })
  })
  const data = await new Promise<string>((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: thumbnail,
      encoding: 'base64',
      success: (result) => resolve(result.data),
      fail: () => reject(readFailed()),
    })
  })
  if (data.length > Math.ceil(maxThumbnailBytes / 3) * 4) {
    throw new Error('头像压缩后仍然太大，请选择其他图片。')
  }
  if (data.startsWith('/9j/')) return { mime: 'image/jpeg', data }
  if (data.startsWith('iVBORw0KGgo')) return { mime: 'image/png', data }
  throw new Error('请选择 JPG 或 PNG 头像。')
}

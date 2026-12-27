/// <reference types="vite/client" />

import type { RoomActions, RoomSnapshot } from './types'
// #ifdef MP-WEIXIN
import { wechatUpdates } from '../adapters/wechat-update'
// #endif

declare const wx: {
  cloud?: {
    init(options: { env: string; traceUser: boolean }): void
    callFunction(options: {
      name: string
      data: Record<string, unknown>
      config: { env: string }
    }): Promise<{ result?: unknown }>
  }
} | undefined

export class RoomError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly snapshot?: RoomSnapshot,
  ) {
    super(message)
    this.name = 'RoomError'
  }
}

type RoomResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; snapshot?: RoomSnapshot }

let initializedEnvironment: string | undefined

export function selectRoomTarget(version: string | undefined, testEnv: string, releaseEnv: string) {
  const release = version === 'release'
  const env = release
    ? releaseEnv
    : version === 'develop' || version === 'trial' ? testEnv : ''
  if (!env) throw new RoomError('CONFIG', '当前版本尚未配置多人房间云环境。')
  return { env, functionName: release ? 'mahjongRoomProd' : 'mahjongRoom' }
}

export function makeOperationId(): string {
  return [Date.now().toString(36), Math.random().toString(36).slice(2), Math.random().toString(36).slice(2)].join('-')
}

export function getRoomMessage(error: unknown): string {
  return error instanceof RoomError ? error.message : '房间服务暂时不可用，请重试。'
}

export async function callRoom<Action extends keyof RoomActions>(
  action: Action,
  input: RoomActions[Action]['input'],
): Promise<RoomActions[Action]['output']> {
  if (typeof wx === 'undefined' || !wx.cloud) {
    throw new RoomError('CONFIG', '请在微信小程序中使用多人房间。')
  }
  const version = uni.getAccountInfoSync?.()?.miniProgram?.envVersion
  const { env, functionName } = selectRoomTarget(
    version,
    String(import.meta.env.VITE_ROOM_CLOUD_TEST || '').trim(),
    String(import.meta.env.VITE_ROOM_CLOUD_RELEASE || '').trim(),
  )
  let response: { result?: unknown }
  // #ifdef MP-WEIXIN
  const releaseUpdate = wechatUpdates.hold()
  // #endif
  try {
    if (initializedEnvironment !== env) {
      wx.cloud.init({ env, traceUser: false })
      initializedEnvironment = env
    }
    // 含处罚的写入用独立动作名，让尚未升级的云函数明确拒绝，避免静默丢失四家分差。
    const wireAction = action === 'record' && 'draft' in input && input.draft.penalties?.length ? 'recordWithPenalties'
      : action === 'backupPersonal' && 'match' in input && input.match.records.some(row => row.penalties?.length) ? 'backupWithPenalties'
      : action
    response = await wx.cloud.callFunction({
      name: functionName, data: { ...input, action: wireAction, penaltyVersion: 1 }, config: { env },
    })
  } catch {
    throw new RoomError('OFFLINE', '暂未收到房间服务响应，请检查网络后重试。')
  } finally {
    // #ifdef MP-WEIXIN
    releaseUpdate()
    // #endif
  }
  const result = response.result as RoomResult<RoomActions[Action]['output']> | undefined
  if (result?.ok === true) return result.data
  if (result?.ok === false) throw new RoomError(result.code, result.message, result.snapshot)
  throw new RoomError('OFFLINE', '房间服务返回了无法识别的结果，请重试。')
}

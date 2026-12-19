const cloud = require('wx-server-sdk')
const { createCloudRepository, purgeExpired } = require('./repository.cjs')
const { createRoomService } = require('./service.cjs')
const { createPersonalBackupRepository, createPersonalBackupService, isPersonalBackupAction } = require('./personal-backup.cjs')
const deployment = require('./deployment.cjs')
const { historyPage } = require('./history.cjs')
const rules = require('./scoring/matches.js')
const roomFans = require('./scoring/room-fans.js')
const roomRules = { ...rules, FAN_OPTIONS: roomFans.ROOM_FAN_OPTIONS }

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database({ throwOnNotFound: false })
const handleRoom = createRoomService(createCloudRepository(db, deployment.collectionPrefix), roomRules, { generateRoomCode })
const handlePersonalBackup = createPersonalBackupService(createPersonalBackupRepository(db, deployment.collectionPrefix), rules)

async function generateRoomCode({ scene, envVersion }) {
  const result = await cloud.openapi.wxacode.getUnlimited({
    scene,
    page: 'pages/room/join',
    envVersion,
    checkPath: envVersion === 'release',
    width: 280,
  })
  return result.buffer
}

function isCleanupTrigger(event, wxContext) {
  return event?.Type === 'Timer' &&
    event.TriggerName === 'purgeExpiredRooms' &&
    !event.action &&
    !wxContext.OPENID &&
    !wxContext.UNIONID &&
    !/client|http|web/i.test(wxContext.SOURCE ?? process.env.TCB_SOURCE ?? '')
}

exports.main = async (event) => {
  const wxContext = cloud.getWXContext()
  if (isCleanupTrigger(event, wxContext)) return purgeExpired(db, Date.now(), deployment.collectionPrefix)

  const expectedAppId = deployment.appId || process.env.MAHJONG_MINIPROGRAM_APPID
  if (expectedAppId && wxContext.APPID !== expectedAppId) {
    return { ok: false, code: 'FORBIDDEN', message: '该小程序未授权访问计分房间' }
  }
  try {
    const actor = { appId: wxContext.APPID, openId: wxContext.OPENID }
    if (event?.action === 'historyPage') return await historyPage(db, deployment.collectionPrefix, event, actor)
    const handler = isPersonalBackupAction(event?.action) ? handlePersonalBackup : handleRoom
    const input = deployment.roomCodeVersion && event?.action === 'getRoomCode'
      ? { ...event, envVersion: deployment.roomCodeVersion }
      : event
    return await handler(input, actor)
  } catch (error) {
    console.error('Room operation failed', { code: error?.code ?? error?.errCode })
    return { ok: false, code: 'OFFLINE', message: '房间服务暂不可用，请稍后重试' }
  }
}

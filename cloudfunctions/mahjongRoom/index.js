const cloud = require('wx-server-sdk')
const { createCloudRepository, purgeExpired } = require('./repository.cjs')
const { createRoomService } = require('./service.cjs')
const { createPersonalBackupRepository, createPersonalBackupService, isPersonalBackupAction } = require('./personal-backup.cjs')
const deployment = require('./deployment.cjs')
const { historyPage } = require('./history.cjs')
const rules = require('./scoring/matches.js')
const { legacyResult } = require('./compat.cjs')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database({ throwOnNotFound: false })
const handleRoom = createRoomService(createCloudRepository(db, deployment.collectionPrefix), rules, { generateRoomCode })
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
    const input = { ...event, legacyClient: event?.penaltyVersion !== 1 }
    if (input.action === 'recordWithPenalties') input.action = 'record'
    if (input.action === 'backupWithPenalties') input.action = 'backupPersonal'
    if (deployment.roomCodeVersion && input.action === 'getRoomCode') input.envVersion = deployment.roomCodeVersion
    const handler = isPersonalBackupAction(input.action) ? handlePersonalBackup : handleRoom
    const result = input.action === 'historyPage'
      ? await historyPage(db, deployment.collectionPrefix, input, actor)
      : await handler(input, actor)
    return input.legacyClient ? legacyResult(result) : result
  } catch (error) {
    console.error('Room operation failed', { code: error?.code ?? error?.errCode })
    return { ok: false, code: 'OFFLINE', message: '房间服务暂不可用，请稍后重试' }
  }
}

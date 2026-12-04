const cloud = require('wx-server-sdk')
const { createCloudRepository, purgeExpired } = require('./repository.cjs')
const { createRoomService } = require('./service.cjs')
const rules = require('./scoring/matches.js')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database({ throwOnNotFound: false })
const handleRoom = createRoomService(createCloudRepository(db), rules)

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
  if (isCleanupTrigger(event, wxContext)) return purgeExpired(db, Date.now())

  const expectedAppId = process.env.MAHJONG_MINIPROGRAM_APPID
  if (expectedAppId && wxContext.APPID !== expectedAppId) {
    return { ok: false, code: 'FORBIDDEN', message: '该小程序未授权访问计分房间' }
  }
  try {
    return await handleRoom(event, { appId: wxContext.APPID, openId: wxContext.OPENID })
  } catch (error) {
    console.error('Room operation failed', { code: error?.code ?? error?.errCode })
    return { ok: false, code: 'OFFLINE', message: '房间服务暂不可用，请稍后重试' }
  }
}

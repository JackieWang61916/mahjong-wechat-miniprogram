export const FAN_OPTIONS = [
  { id: 1, name: '大四喜', fan: 88 }, { id: 2, name: '大三元', fan: 88 }, { id: 3, name: '绿一色', fan: 88 },
  { id: 4, name: '九莲宝灯', fan: 88 }, { id: 5, name: '四杠', fan: 88 }, { id: 6, name: '连七对', fan: 88 }, { id: 7, name: '十三幺', fan: 88 },
  { id: 8, name: '清幺九', fan: 64 }, { id: 9, name: '小四喜', fan: 64 }, { id: 10, name: '小三元', fan: 64 }, { id: 11, name: '字一色', fan: 64 },
  { id: 12, name: '四暗刻', fan: 64 }, { id: 13, name: '一色双龙会', fan: 64 }, { id: 14, name: '一色四同顺', fan: 48 }, { id: 15, name: '一色四节高', fan: 48 },
  { id: 16, name: '一色四步高', fan: 32 }, { id: 17, name: '三杠', fan: 32 }, { id: 18, name: '混幺九', fan: 32 },
  { id: 19, name: '七对', fan: 24 }, { id: 20, name: '七星不靠', fan: 24 }, { id: 21, name: '全双刻', fan: 24 }, { id: 22, name: '清一色', fan: 24 },
  { id: 23, name: '一色三同顺', fan: 24 }, { id: 24, name: '一色三节高', fan: 24 }, { id: 25, name: '全大', fan: 24 }, { id: 26, name: '全中', fan: 24 }, { id: 27, name: '全小', fan: 24 },
  { id: 28, name: '清龙', fan: 16 }, { id: 29, name: '三色双龙会', fan: 16 }, { id: 30, name: '一色三步高', fan: 16 }, { id: 31, name: '全带五', fan: 16 },
  { id: 32, name: '三同刻', fan: 16 }, { id: 33, name: '三暗刻', fan: 16 }, { id: 34, name: '全不靠', fan: 12 }, { id: 35, name: '组合龙', fan: 12 },
  { id: 36, name: '大于五', fan: 12 }, { id: 37, name: '小于五', fan: 12 }, { id: 38, name: '三风刻', fan: 12 },
  { id: 39, name: '花龙', fan: 8 }, { id: 40, name: '推不倒', fan: 8 }, { id: 41, name: '三色三同顺', fan: 8 }, { id: 42, name: '三色三节高', fan: 8 },
  { id: 43, name: '无番和', fan: 8 }, { id: 44, name: '妙手回春', fan: 8 }, { id: 45, name: '海底捞月', fan: 8 }, { id: 46, name: '杠上开花', fan: 8 }, { id: 47, name: '抢杠和', fan: 8 },
  { id: 48, name: '碰碰和', fan: 6 }, { id: 49, name: '混一色', fan: 6 }, { id: 50, name: '三色三步高', fan: 6 }, { id: 51, name: '五门齐', fan: 6 }, { id: 52, name: '全求人', fan: 6 }, { id: 53, name: '双暗杠', fan: 6 }, { id: 54, name: '双箭刻', fan: 6 },
  { id: 55, name: '全带幺', fan: 4 }, { id: 56, name: '不求人', fan: 4 }, { id: 57, name: '双明杠', fan: 4 }, { id: 58, name: '和绝张', fan: 4 },
  { id: 59, name: '门清', fan: 2 }, { id: 60, name: '平和', fan: 2 }, { id: 61, name: '断幺', fan: 2 }, { id: 62, name: '暗杠', fan: 2 }, { id: 63, name: '双同刻', fan: 2 },
  { id: 64, name: '双暗刻', fan: 2 }, { id: 65, name: '圈风刻', fan: 2 }, { id: 66, name: '门风刻', fan: 2 }, { id: 67, name: '箭刻', fan: 2 }, { id: 68, name: '四归一', fan: 2 },
]
export const FAN_GROUPS = Array.from(new Set(FAN_OPTIONS.map((fan) => fan.fan))).sort((a, b) => a - b).map((fan) => ({ fan, items: FAN_OPTIONS.filter((item) => item.fan === fan) }))

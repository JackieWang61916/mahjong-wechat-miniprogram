import type { MatchRecord } from '../../core/matches'
import { showMessage } from '../../adapters/feedback'
import { tr } from '../../adapters/language'
import { deleteMatch } from '../../adapters/storage'

let confirming = false

export async function confirmHistoryDeletion(match: MatchRecord, stillVisible: () => boolean): Promise<boolean> {
  if (confirming) return false
  confirming = true
  try {
    const title = match.name || tr('未命名对局', 'Untitled match')
    const players = match.names.filter(Boolean).join(' / ')
    const summary = [title, players, tr(`已记录 ${match.records.length} 盘`, `${match.records.length} hands`)]
      .filter(Boolean).join(' · ')
    const confirmed = await new Promise<boolean>(resolve => {
      uni.showModal({
        title: tr('删除本机对局？', 'Delete local match?'),
        content: summary + tr('。删除后无法撤销，已有云端备份不受影响。', '. Cannot be undone. Cloud backups will be kept.'),
        cancelText: tr('取消', 'Cancel'),
        confirmText: tr('删除', 'Delete'),
        confirmColor: '#b91c1c',
        success: result => resolve(result.confirm),
        fail: () => resolve(false),
      })
    })
    if (!confirmed || !stillVisible()) return false
    if (deleteMatch(match.id, match)) return true
    showMessage(tr('记录已变化或无法读取，请重新核对', 'Match changed or unavailable. Check again.'))
    return false
  } finally {
    confirming = false
  }
}

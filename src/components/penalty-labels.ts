import { tr } from '../adapters/language'
import type { PenaltyKind } from '../core/penalties'

export function penaltyLabel(kind: PenaltyKind) {
  if (kind === 'underMin') return tr('错和', 'Below 8 fan')
  if (kind === 'wrongTile') return tr('和错牌', 'Wrong tile')
  return tr('诈和', 'Not ready')
}

export function signedPoints(n: number) {
  return n > 0 ? '+' + n : String(n)
}

export type RoomInvitation = { token: string; expiresAt: number; version: number }

export function canShareRoomInvitation(
  invitation: RoomInvitation | null | undefined,
  roomVersion: number | undefined,
  now: number,
  editable: boolean,
  connection: 'loading' | 'current' | 'offline' | 'unavailable',
) {
  return Boolean(
    invitation && roomVersion !== undefined && invitation.version === roomVersion
      && invitation.expiresAt > now && editable && connection === 'current',
  )
}

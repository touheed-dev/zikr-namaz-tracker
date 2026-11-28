/**
 * What happens when the current user leaves a friend challenge, mirroring the
 * server rule (leave_challenge / app_private.hand_over_challenges):
 *  - a member simply leaves;
 *  - the owner hands the challenge to another member who joined, if any;
 *  - otherwise (nobody else joined) the challenge is deleted.
 * Earned reward points are kept in every case.
 *
 * @param {{ isOwner?: boolean, members?: Array<{ id: string, status: string }> }} c
 * @param {string} [myId]
 * @returns {{ kind: 'leave' | 'handover' | 'delete', label: string, done: string }}
 */
export function leaveAction(c, myId) {
  if (!c?.isOwner) return { kind: 'leave', label: 'Leave', done: 'Left challenge' };
  const othersJoined = (c.members || []).some((m) => m.status === 'accepted' && m.id !== myId);
  if (othersJoined) {
    return { kind: 'handover', label: 'Leave', done: 'Left challenge. It continues for the others.' };
  }
  return { kind: 'delete', label: 'Delete', done: 'Challenge deleted' };
}

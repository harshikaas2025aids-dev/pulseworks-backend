export function buildConversationId(userIdA, userIdB) {
  const sorted = [String(userIdA), String(userIdB)].sort();
  return `dm_${sorted[0]}_${sorted[1]}`;
}

export function parseConversationParticipants(conversationId) {
  if (typeof conversationId !== 'string') return null;
  const match = /^dm_([a-f\d]{24})_([a-f\d]{24})$/i.exec(conversationId);
  if (!match) return null;
  return [match[1], match[2]];
}

export function isConversationParticipant(conversationId, userId) {
  const participants = parseConversationParticipants(conversationId);
  if (!participants) return false;
  return participants.includes(String(userId));
}

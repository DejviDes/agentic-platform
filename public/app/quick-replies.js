// Quick replies (quick_replies tool, 2026-12-01): which buttons are shown under the last message of a conversation.
// Only the main conversation, only after the turn ended, and only until the user (or a session in the Claude app) sends another message.
// Pure function without DOM, tested in tests/quick-replies.test.mjs; the mobile app has the same rule in public/mobile/app.js quickReplies().
export function openQuickReplies(v, sp, running = ['running', 'pending']) {
  if (!v || v.parent || running.includes(v.status) || !Array.isArray(sp)) return null;
  for (let i = sp.length - 1; i >= 0; i--) {
    const s = sp[i];
    if (s?.type === 'user' || s?.type === 'fromApp') return null;
    if (s?.type === 'replies') return s.replies?.length ? s : null;
  }
  return null;
}

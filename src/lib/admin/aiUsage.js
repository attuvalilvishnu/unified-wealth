const monthOf = (now) => new Date(now).toISOString().slice(0, 7);

/** AI questions asked this month, from the count kept in `app_metadata`. */
export function aiQuestionsThisMonth(appMetadata, now = Date.now()) {
  const usage = appMetadata?.ai_usage;
  return usage?.month === monthOf(now) ? Number(usage.count) || 0 : 0;
}

/** The count after one more question; it starts again each month. */
export function withOneMoreQuestion(appMetadata, now = Date.now()) {
  return { month: monthOf(now), count: aiQuestionsThisMonth(appMetadata, now) + 1 };
}

/**
 * Counts one AI question for the admin page. Kept in `app_metadata`, which only the server can
 * change. Never fails the answer.
 */
export async function countAiQuestion(admin, user) {
  if (!admin || !user?.id) return;
  try {
    await admin.auth.admin.updateUserById(user.id, {
      app_metadata: { ...user.app_metadata, ai_usage: withOneMoreQuestion(user.app_metadata) },
    });
  } catch {
    // Only the count is lost.
  }
}

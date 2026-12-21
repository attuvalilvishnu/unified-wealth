/** Everyone with notifications on at least one device, with their saved choices. */
export async function loadPushUsers(admin) {
  const { data: rows, error } = await admin.from('push_subscriptions').select('user_id');
  if (error) throw new Error('Could not load the devices.');
  const ids = Array.from(new Set((rows || []).map((row) => row.user_id)));
  const users = await Promise.all(
    ids.map(async (id) => (await admin.auth.admin.getUserById(id)).data?.user || null)
  );
  return users.filter(Boolean);
}

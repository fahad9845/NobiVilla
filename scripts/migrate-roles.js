module.exports = async function migrateRoles(User) {
  await User.updateMany({ role: { $in: ['superadmin', 'owner'] } }, { $set: { role: 'admin' } });
  await User.updateMany({ role: 'host' }, { $set: { role: 'user' } });
  await User.updateMany({ $or: [{ role: { $exists: false } }, { role: null }, { role: '' }] }, { $set: { role: 'user' } });
  const indexes = await User.collection.indexes();
  if (indexes.some(index => index.name === 'single_platform_owner')) {
    await User.collection.dropIndex('single_platform_owner');
  }
};

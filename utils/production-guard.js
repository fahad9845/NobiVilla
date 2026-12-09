module.exports = async function () {
  if (process.env.NODE_ENV !== 'production') return;
  const User = require('../models/user');
  if (await User.exists({developmentCredential:true})) throw Error('Rotate development credentials before production startup.');
  if (await User.exists({role:'owner'})) throw Error('Migrate the legacy owner account before production startup.');
};

const E = require('./ExpressError');
module.exports = async req => {
  const authenticatedAt = Date.parse(req.session.loginAt || '');
  if (Number.isFinite(authenticatedAt) && Date.now() - authenticatedAt < 5 * 60000) return;
  if (typeof req.body.currentPassword !== 'string' || req.body.currentPassword.length > 128 || !(await req.user.authenticate(req.body.currentPassword)).user) throw new E(403,'Reauthenticate with your current password before changing administrator access.');
  req.session.loginAt = new Date().toISOString();
};

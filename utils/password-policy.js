const E = require('./ExpressError');
exports.confirm = body => {
  if (typeof body.password !== 'string' || body.password.length < 10 || body.password.length > 128) throw new E(400, 'Use a password containing 10–128 characters.');
  if (body.password !== body.confirmPassword) throw new E(400, 'Passwords must match.');
};
exports.loginPath = user => (user.role === 'admin' ? '/admin/login' : user.role === 'partner' ? '/partner/login' : '/login');
exports.signOut = (req,res,next,query='') => {
  const destination = exports.loginPath(req.user) + query;
  req.logout(error => {
    if(error)return next(error);
    req.session.destroy(error => {if(error)return next(error);res.clearCookie('nobivilla.sid');res.redirect(destination);});
  });
};

const router=require('express').Router();
const mongoose=require('mongoose');
const Joi=require('joi');
const {validate}=require('../schema');
const {isloggedIn,isAdmin,requireVerifiedEmail}=require('../middleware');
const {emailConfigured,sendHostApplicationSubmissionEmail,sendHostApplicationApprovalEmail,sendHostApplicationRejectionEmail}=require('../utils/notify');
const Application=require('../models/application');
const Audit=require('../models/audit');
const User=require('../models/user');
const Notification=require('../models/notification');
const ErrorResponse=require('../utils/ExpressError');
const Settings=require('../models/settings');
router.get('/admin/settings',isloggedIn,ownerOnly,async(req,res)=>{
  res.render('dashboard/settings',{setting:await Settings.findById('hosting')});
});
function ownerOnly(req,res,next){
  if(req.user.role!=='superadmin')throw new ErrorResponse(403,'Platform owner required.');
  next();
}
router.post('/admin/settings',isloggedIn,ownerOnly,async(req,res)=>{
  if(req.body.action !== 'hosting') await require('../utils/owner-reauth')(req);
  await mongoose.connection.transaction(async session=>{
    if(req.body.action==='hosting'){
      const enabled=req.body.enabled==='yes';
      await Settings.updateOne({_id:'hosting'},{$set:{acceptApplications:enabled}},{upsert:true,session});
      await Audit.create([{actor:req.user._id,action:'hosting intake '+enabled,target:'hosting'}],{session});
    }else{
      const action=req.body.action;
      if(!['grant','revoke'].includes(action))throw new ErrorResponse(400,'Invalid action.');
      const allowed=['hosts','properties','bookings','users','reports'];
      const scopes=[].concat(req.body.permissions||[]).filter(v=>allowed.includes(v));
      const user=await User.findOneAndUpdate({email:String(req.body.email).trim().toLowerCase(),role:action==='grant'?{$in:['admin','user']}:'admin'},{$set:{role:action==='grant'?'admin':'user',permissions:scopes},$inc:{authVersion:1}},{session});
      if(!user)throw new ErrorResponse(404,'Eligible account not found.');
      await Audit.create([{actor:req.user._id,action,target:user.id,reason:scopes.join(', ')}],{session});
    }
  });
  res.redirect('/admin/settings');
});
router.get('/become-host',isloggedIn,async(req,res)=>{
  if(req.user.role==='host')return res.redirect('/host');
  res.render('users/hosting',{application:await Application.findOne({user:req.user._id})});
});
router.post('/become-host',isloggedIn,requireVerifiedEmail,async(req,res)=>{
  if(req.user.role!=='user')throw new ErrorResponse(403,'Customer account required.');
  if((await Settings.findById('hosting'))?.acceptApplications===false)throw new ErrorResponse(409,'Host applications are currently closed.');
  const {_csrf,...input}=req.body;
  const field=Joi.string().trim().max(150).required();
  const data=validate(Joi.object({name:field,email:Joi.string().email({tlds:{allow:false}}).required(),phone:Joi.string().pattern(/^[+0-9 ()-]{7,22}$/).required(),city:field,state:field,propertyType:field,experience:Joi.string().max(1000).allow(''),reason:Joi.string().trim().min(5).max(1500).required(),terms:Joi.string().valid('yes').required()}),input);
  let createdApp;
  await mongoose.connection.transaction(async session=>{
    [createdApp]=await Application.create([{...data,user:req.user._id}],{session});
    const owners=await User.find({role:'superadmin',suspended:false}).session(session);
    await Notification.insertMany(owners.map(o=>({user:o._id,message:'Host application awaiting approval.',href:'/admin/host-applications'})),{session});
  });
  if(emailConfigured()){try{await sendHostApplicationSubmissionEmail(req.user,createdApp);}catch{/* Non-fatal */}}
  req.flash('success','Your host application has been submitted successfully. Our NobiVilla team will review your application before activating your hosting account.');
  res.redirect('/become-host');
});
router.get('/admin/host-applications',isloggedIn,isAdmin,async(req,res)=>{
  res.redirect('/'+(req.user.role==='superadmin'?'owner':'admin')+'/dashboard?section=applications');
});
router.post('/admin/host-applications/:id',isloggedIn,isAdmin,async(req,res)=>{
  const status=req.body.status,reason=String(req.body.reason||'').trim().slice(0,500);
  if(status!=='under review' && req.user.role!=='superadmin')throw new ErrorResponse(403,'Platform owner approval required.');
  if(!['under review','approved','rejected','suspended'].includes(status)||(['rejected','suspended'].includes(status)&&!reason))throw new ErrorResponse(400,'Choose a decision and give a reason for rejection or suspension.');
  let appDoc;
  await mongoose.connection.transaction(async session=>{
    const app=await Application.findById(req.params.id).session(session);
    if(!app||app.user.equals(req.user._id))throw new ErrorResponse(403,'Independent review required.');
    if(app.status==='approved' && req.user.role==='admin')throw new ErrorResponse(403,'Owner required to change an approved host.');
    const result=await User.updateOne({_id:app.user,role:{$in:['user','host']}},{$set:{role:status==='approved'?'host':'user'}},{session});
    if(!result.matchedCount)throw new ErrorResponse(409,'Account role cannot be changed here.');
    app.status=status;app.decision=reason;await app.save({session});
    if(status==='suspended')await require('../models/listing').updateMany({owner:app.user,status:'approved'},{$set:{status:'suspended',moderationReason:reason}},{session});
    await Audit.create([{actor:req.user._id,target:app.id,action:'host '+status,reason}],{session});
    await Notification.create([{user:app.user,message:'Host application '+status+'. '+reason,href:'/become-host'}],{session});
    appDoc=app;
  });
  if(emailConfigured()&&appDoc&&['approved','rejected'].includes(status)){
    try{const applicant=await User.findById(appDoc.user);if(status==='approved')await sendHostApplicationApprovalEmail(applicant,appDoc,reason);else await sendHostApplicationRejectionEmail(applicant,appDoc,reason);}catch{/* Non-fatal */}
  }
  res.redirect('/admin/host-applications');
});
module.exports=router;

const router=require('express').Router();
const Trip=require('../models/trip');
const Listing=require('../models/listing');
const Joi=require('joi');
const {validate}=require('../schema');
router.use(require('../middleware').isloggedIn);
router.get('/',async(req,res)=>{
  const trips=await Trip.find({owner:req.user._id}).sort({updatedAt:-1});
  const saved=await Listing.find({status:'approved',_id:{$in:req.user.wishlist}}).select('title');
  res.render('pages/planner',{trips,saved,title:'My trip planner'});
});
router.post('/',async(req,res)=>{
  const {_csrf,id,properties,...input}=req.body;
  const value=validate(Joi.object({
    destination:Joi.string().trim().max(120).required(),start:Joi.date().iso().required(),
    end:Joi.date().iso().min(Joi.ref('start')).required(),budget:Joi.number().min(0).required(),
    expenses:Joi.number().min(0).required(),itinerary:Joi.string().max(8000).allow(''),
    notes:Joi.string().max(4000).allow('')
  }),input);
  const ids=properties ? [].concat(properties) : [];
  if(ids.some(key=>!req.user.wishlist.some(item=>String(item)===key)))return res.sendStatus(400);
  value.properties=ids;
  if(id){
    const result=await Trip.updateOne({_id:id,owner:req.user._id},{$set:value});
    if(!result.matchedCount)return res.sendStatus(404);
  } else await Trip.create({...value,owner:req.user._id});
  res.redirect('/planner');
});
module.exports=router;

const mongoose=require('mongoose');
module.exports=mongoose.model('AdminActivity',new mongoose.Schema({actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},actorRole:String,result:{type:String,default:'success'},action:String,target:String,reason:String},{timestamps:true}));

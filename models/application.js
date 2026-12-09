const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  user:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,unique:true},
  reference:{type:String,unique:true,default:()=>require('node:crypto').randomUUID()},
  name:String,email:String,phone:String,city:String,state:String,experience:String,propertyType:String,reason:String,
  documents:[{name:String,mime:String,data:{type:Buffer,select:false}}],
  status:{type:String,enum:['pending','under review','approved','rejected','suspended'],default:'pending'},decision:String
},{timestamps:true});
module.exports=mongoose.model('HostApplication',schema);

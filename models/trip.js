const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  owner: {type:mongoose.Schema.Types.ObjectId,ref:'User',required:true,index:true},
  destination:{type:String,required:true,maxlength:120},
  start:Date,end:Date,budget:Number,expenses:Number,itinerary:String,notes:String,
  properties:[{type:mongoose.Schema.Types.ObjectId,ref:'Listing'}]
},{timestamps:true});
module.exports=mongoose.model('Trip',schema);

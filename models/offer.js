const mongoose = require('mongoose');
module.exports = mongoose.model('Offer', new mongoose.Schema({
  code:{type:String,required:true,unique:true,uppercase:true,trim:true},
  kind:{type:String,enum:['percentage','fixed'],required:true},
  amount:{type:Number,required:true,min:0.01},
  minimum:{type:Number,default:0,min:0},
  starts:{type:Date,required:true}, ends:{type:Date,required:true},
  limit:{type:Number,required:true,min:1}, used:{type:Number,default:0,min:0},
  active:{type:Boolean,default:true}
},{timestamps:true}));

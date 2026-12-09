const {createHash}=require('node:crypto');
const defaults=["8c0b1540f3199aaa29c8ae13ad68ef9a82da6d313536ce67aa099df83a35883e","2858aafa0974d5a712dd64f5be1cb328f5594846d689723622efed0ec043a3fd","369d29e6ed6d293583206ea7f6555e79f94f3e47dfb1ebf38033edda0a603b8b"];
module.exports=password=>typeof password==='string'&&defaults.includes(createHash('sha256').update(password).digest('hex'));

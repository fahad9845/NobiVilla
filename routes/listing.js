const router = require('express').Router();
const controller = require('../controllers/listings');
const { isloggedIn, isOwner, isAdministrator, validateCsrf } = require('../middleware');
const { upload } = require('../utils/uploads');
router.get('/', controller.index);
router.get('/new', isloggedIn, isAdministrator, controller.rendernewForm);
router.post('/', isloggedIn, isAdministrator, upload, validateCsrf, controller.createListing);
router.get('/suggestions',async(req,res)=>{
  const term=String(req.query.q||'').trim().toLowerCase().slice(0,80);
  const records=await require('../models/listing').find(controller.publicStatus).select('title location state country category amenities price image.url').lean();
  const results=new Map();
  for(const item of records){
    const options=term ? [['Property',item.title],['Destination',item.location],['State',item.state],['Country',item.country],['Category',item.category],...(item.amenities||[]).map(a=>['Amenity',a])] : [['Destination',item.location]];
    for(const [kind,label] of options){
      if(!label)continue;
      const normalized=label.toLowerCase();
      const near=term.length>=3 && normalized.split(/\s+/).some(word=>oneEdit(term,word));
      if(!normalized.includes(term)&&!near)continue;
      const url=kind==='Property'?'/listings/'+item._id:'/listings?'+new URLSearchParams({[kind==='Amenity'?'amenity':kind==='Category'?'category':'q']:label});
      const result=results.get(url)||{label,kind,url,image:item.image?.url,count:0,price:item.price,rank:normalized.startsWith(term)?0:near?2:1};
      result.count++;result.price=Math.min(result.price,item.price);results.set(url,result);
    }
  }
  res.json([...results.values()].sort((a,b)=>a.rank-b.rank||b.count-a.count||a.label.localeCompare(b.label)).slice(0,7));
});
function oneEdit(a,b){
  if(Math.abs(a.length-b.length)>1)return false;
  let i=0,j=0,errors=0;
  while(i<a.length&&j<b.length){
    if(a[i]===b[j]){i++;j++;continue;}
    if(++errors>1)return false;
    if(a.length>=b.length)i++;
    if(b.length>=a.length)j++;
  }
  return errors+a.length-i+b.length-j<=1;
}
router.get('/:id', controller.showListing);
router.get('/:id/edit', isloggedIn, isOwner, controller.renderEditForm);
router.put('/:id', isloggedIn, isOwner, upload, validateCsrf, controller.updateListing);
router.delete('/:id', isloggedIn, isOwner, controller.destroyListing);
router.post('/:id/wishlist', isloggedIn, controller.wishlist);
module.exports = router;

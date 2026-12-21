// One small index per month. A photo set is read only when a device needs that meal.
// Keep deleted versions so an offline edit never silently resurrects a deleted record.
const {randomUUID}=require('node:crypto');
const {getSecret,isAuthorized}=require('./_auth');
const store=require('./_journal');
const uuid = s => typeof s==='string' && /^[a-f0-9]{32}$/.test(s);
const validMonth = s => typeof s==='string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const dateOK = d => typeof d==='string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
function clean(item) {
  if(!item || !uuid(item.id)||!uuid(item.version)||!dateOK(item.date)) return;
  const header = {id:item.id,version:item.version,date:item.date};
  if(item.deleted===true) return {...header,deleted:true};
  const {time,meal,note,pics}=item;
  if(typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||
    !['早餐','午餐','晚餐','练前','练后','加餐'].includes(meal)||typeof note!=='string'||note.length>2000||
    !Array.isArray(pics)||pics.length>3 || !pics.every(p=>typeof p==='string' && p.length<=640000 &&
      /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(p))) return;
  const result={...header,time,meal,note:note.trim(),count:pics.length};
  for(const field of ['kcal','protein','carbs','fat']) {
    const val=item[field]??null;
    if(val!==null && (!Number.isFinite(val)||val<0||val>(field==='kcal'?20000:2500)))return;
    result[field]=val;
  }
  if(!result.note && !result.count && [result.kcal,result.protein,result.carbs,result.fat].every(v=>v===null))return;
  return result;
}
module.exports=async (req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  if(!getSecret() || !isAuthorized(req))return res.status(401).json({error:'Unauthorized'});
  if(!store.enabled)return res.status(503).json({localOnly:true});
  const {month,id,version}=req.query||{};
  if(!validMonth(month))return res.status(400).json({error:'Invalid month'});
  const key='intake:v1:'+month;
  try{
    if(req.method==='GET'){
      const {data}=await store.read(key);
      if(id!==undefined){
        if(!uuid(id)||!uuid(version))return res.status(400).json({error:'Invalid id'});
        const row=data?.[id];
        if(!row?.photoKey||row.version!==version)return res.status(404).json({error:'Not found'});
        const pics=(await store.read(row.photoKey)).data;
        if(!Array.isArray(pics))throw Error('Missing photo');
        return res.status(200).json({pics});
      }
      return res.status(200).json({entries:Object.values(data||{}).map(({photoKey,...entry})=>entry)});
    }
    if(req.method!=='PUT')return res.status(405).json({error:'Method not allowed'});
    if(req.headers['x-log-write']!=='1')return res.status(403).json({error:'Unauthorized'});
    let p=req.body;
    if(typeof p==='string'){try{p=JSON.parse(p)}catch{p=null}}
    const row=clean(p?.entry);
    if(!row || !row.date.startsWith(month+'-') || !(p.base===null||uuid(p.base)))return res.status(400).json({error:'Invalid entry'});
    const current=await store.read(key),entries=current.data||{},old=entries[row.id];
    if(old?.version===row.version)return res.status(200).json({ok:true});
    if((old?.version??null)!==p.base)return res.status(409).json({conflict:true});
    if(row.count){
      row.photoKey='intake:photos:'+randomUUID();
      if(!await store.write(row.photoKey,p.entry.pics)) throw Error('Upload failed');
    }
    entries[row.id]=row;
    if(!await store.write(key,entries,current.version)){
      if(row.photoKey)await store.remove(row.photoKey).catch(()=>{});
      return res.status(409).json({retry:true});
    }
    if(old?.photoKey)await store.remove(old.photoKey).catch(()=>{});
    return res.status(200).json({ok:true});
  }catch(e){
    return res.status(502).json({error:'无法完成本次同步'});
  }
};

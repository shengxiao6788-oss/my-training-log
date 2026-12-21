const { isAuthorized, getSecret } = require('./_auth');
const store = require('./_journal');
const key = 'ppl_training_log:v1';
function pauses(){
  const result = {};
  try {
    for (const [date,n] of Object.entries(JSON.parse(process.env.TRAINING_PAUSES||'{}'))) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isInteger(n) && n>0 && n<=28) result[date]=n;
    }
  } catch {}
  return result;
}
function nutrition(){
  try {
    const {targets,presets}=JSON.parse(process.env.NUTRITION_SETTINGS||'{}');
    return {targets,presets};
  } catch { return {}; }
}
module.exports = async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if (!getSecret() || !isAuthorized(req)) return res.status(401).json({error:'Unauthorized'});
  const metadata={pauses:pauses(),nutrition:nutrition(),localOnly:!store.enabled};
  if (!store.enabled) return res.status(req.method==='GET'?200:503).json(metadata);
  try {
    const {data,version}=await store.read(key);
    if (data && !Number.isSafeInteger(data.revision)) throw Error('Invalid revision');
    const rec=data || {revision:0,touched:0,body:null};
    if(req.method==='GET'){
      const same = rec.revision>0 && req.headers['x-log-revision']===String(rec.revision);
      return res.status(200).json({...metadata, same,revision:rec.revision,touched:rec.touched,...(same?{}:{body:rec.body})});
    }
    if(req.method!=='PUT') return res.status(405).json({error:'Method not allowed'});
    let p=req.body;
    if(typeof p==='string') {try{p=JSON.parse(p)}catch{p=null}}
    if(req.headers['x-log-write']!=='1'|| !p?.body || p.body.schema!=='ppl-setlog-cn-v1' ||
      !Array.isArray(p.body.days) || p.body.days.length!==28 || !Array.isArray(p.body.weeks) || p.body.weeks.length!==4){
      return res.status(400).json({error:'Invalid log'});
    }
    const revision=rec.revision+1, touched=Date.now();
    if(p.revision!==rec.revision || !(await store.write(key,{revision,touched,body:p.body},version)))
      return res.status(409).json({error:'Revision conflict',revision:rec.revision});
    return res.status(200).json({revision,touched});
  }catch(e){
    return res.status(502).json({error:'同步暂时不可用，本机记录已保留',pauses:metadata.pauses});
  }
};

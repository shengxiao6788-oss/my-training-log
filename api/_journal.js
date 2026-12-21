// Private storage only. Existing Redis training records keep their original key.
const { get, put, del, BlobPreconditionFailedError } = require('@vercel/blob');
const url = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').replace(/\/+$/, '');
const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const redis = Boolean(url && token);
const blob = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const enabled = blob || redis;
const isRedis = key => key === 'ppl_training_log:v1' ? redis : !blob && redis;
const pathname = key => 'journal/'+key.replace(/:/g,'/')+'.json';

async function cmd(args) {
  const res = await fetch(url, {method:'POST', headers:{
    Authorization:'Bearer '+token, 'Content-Type':'application/json'
  }, body:JSON.stringify(args), signal:AbortSignal.timeout(10000)});
  if (!res.ok) throw Error('Redis unavailable');
  const data = await res.json();
  if (data.error) throw Error('Redis command failed');
  return data.result;
}

async function read(key) {
  if (isRedis(key)) {
    const raw = await cmd(['GET',key]);
    return {data:raw ? JSON.parse(raw) : null, version:raw || null};
  }
  // Compressed GET responses can have a weak ETag. Conditional updates need
  // the original object's strong ETag, returned for the identity encoding.
  const result = await get(pathname(key),{
    access:'private', useCache:false, headers:{'accept-encoding':'identity'}
  });
  if (!result) return {data:null,version:null};
  if (result.statusCode !== 200 || !result.blob.etag) throw Error('Missing blob version');
  return {data:await new Response(result.stream).json(), version:result.blob.etag};
}

// Compare and set. Null means create, never overwrite an object just created on another device.
async function write(key, value, version=null) {
  const body=JSON.stringify(value);
  if (isRedis(key)) {
    if (version===null) return (await cmd(['SET',key,body,'NX']))==='OK';
    return (await cmd(['EVAL',
      "if redis.call('get',KEYS[1])==ARGV[1] then redis.call('set',KEYS[1],ARGV[2]);return 1 else return 0 end",
      1,key,version,body]))===1;
  }
  try {
    await put(pathname(key), body, {access:'private', contentType:'application/json',
      addRandomSuffix:false, ...(version ? {allowOverwrite:true,ifMatch:version} : {})});
    return true;
  } catch(e) {
    if (e instanceof BlobPreconditionFailedError || (!version && /already exists/i.test(e.message))) return false;
    throw e;
  }
}
async function remove(key) {
  if(isRedis(key)) return cmd(['DEL',key]);
  await del(pathname(key),{access:'private'});
}
module.exports={enabled, read, write, remove};

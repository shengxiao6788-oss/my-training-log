// Food belongs to a Shanghai calendar date, independent of the 28-day workout cycle.
window.Intake=(()=>{
  'use strict';
  const group=['早餐','午餐','练前','晚餐','练后','加餐'];
  const fields=['kcal','carbs','protein','fat'];
  const labels=['热量','碳水','蛋白质','脂肪'];
  let targets=[],presets=[];
  // The public app contains no individual nutrition profile.
  function configure(settings){
    const t=settings?.targets,p=settings?.presets;
    targets=Array.isArray(t)&&t.length===4&&t.every(v=>Number.isFinite(v)&&v>0)?t:[];
    presets=Array.isArray(p)?p.filter(row=>Array.isArray(row)&&row.length===7&&
      typeof row[0]==='string'&&group.includes(row[1])&&typeof row[2]==='string'&&row[2].length<=2000&&
      row.slice(3).every((v,i)=>Number.isFinite(v)&&v>=0&&v<=max(i))):[];
    if(initialized){showPresets();summary()}
  }
  function showPresets(){
    const el=idOf('preset');
    el.hidden=!presets.length;
    el.innerHTML='<option value="">常吃组合</option>'+presets.map(([name],i)=>`<option value="${i}">${esc(name)}</option>`).join('');
  }
  const dateFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function now(){
    const t=Object.fromEntries(dateFmt.formatToParts(new Date()).map(x=>[x.type,x.value]));
    return {date:t.year+'-'+t.month+'-'+t.day,time:t.hour+':'+t.minute};
  }
  const plus=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
  const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
  const estimateTime=t=>t<'10:30'?'早餐':t<'14:30'?'午餐':t<'17:00'?'加餐':t<'21:00'?'晚餐':'加餐';
  const format=v=>v==null?'—':String(Math.round(v*10)/10);
  const unit=i=>i===0?' kcal':' g';
  const empty=r=>!r.note&&!r.pics.length&&fields.every(f=>r[f]==null);
  const pendingNumbers=r=>fields.some(f=>r[f]==null);
  const max=i=>i===0?20000:2500;
  let date=now().date, meal, editing=null, pics=[], rows=[], mode='checking', initialized=false, saving=false, processing=false;
  let lastDate=now().date, book, painting=0, syncing=false, again=false, status='', lastPull=0;
  const monthOf=d=>d.slice(0,7);
  const ids=()=>document.getElementById('intake');
  const visible=()=>initialized&&!ids().hidden;
  const idOf=id=>document.getElementById('fi-'+id);
  const action=(key,content,cl='',attrs='')=>`<button type="button" data-f="${key}" class="${cl}" ${attrs}>${content}</button>`;
  const numInputs=()=>fields.map((f,i)=>`<label>${labels[i]}<small>${unit(i)}</small><input type="number" inputmode="decimal" min="0" max="${max(i)}" step="any" placeholder="—" id="fi-${f}"></label>`).join('');
  const val=f=>idOf(f).value;
  const formData=()=>({note:val('note').trim(),pics,time:val('time'),meal,date,
    ...Object.fromEntries(fields.map(k=>[k,val(k)===''?null:Number(val(k))]))});
  const dirty=()=>editing||processing||saving||!empty(formData());

  // Indexes keep the normal reading path limited to one day of images.
  function db(){
    if(!book)book=new Promise((resolve,reject)=>{
      const req=indexedDB.open('training-intake-v1',1);
      req.onupgradeneeded=()=>{
        const table=req.result.createObjectStore('meals',{keyPath:'id'});
        table.createIndex('date','date');table.createIndex('queued','queued');
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{req.result.onversionchange=()=>{req.result.close();book=null};resolve(req.result)};
    });
    return book;
  }
  async function read(fn){
    const d=await db();
    return new Promise((resolve,reject)=>{
      const req=fn(d.transaction('meals').objectStore('meals'));
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
  }
  // Compare under a single read/write transaction so a stale tab can't erase a newer edit.
  async function change(id,fn){
    const d=await db();
    return new Promise((resolve,reject)=>{
      const tx=d.transaction('meals','readwrite'),table=tx.objectStore('meals'),req=table.get(id);
      let result=false;
      req.onsuccess=()=>{
        const changes=fn(req.result);
        if(changes){for(const row of changes)table.put(row);result=true}
      };
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error);
    });
  }
  function failure(){
    toast('无法写入本机，请检查浏览器的可用空间或隐私设置');
    status='本机存储不可用，请先备份';showStatus();
  }
  async function request(month,params='',body){
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),30000);
    try{
      const res=await fetch('/api/intake?month='+month+params,{cache:'no-store',credentials:'same-origin',signal:controller.signal,
        ...(body?{method:'PUT',headers:{'Content-Type':'application/json','X-Log-Write':'1'},body:JSON.stringify(body)}:{})});
      if(res.status===401||res.status===403){mode='signin';throw Error('login')}
      const data=await res.json();
      if(data.localOnly)mode='local';
      if(!res.ok&&res.status!==409)throw Error('network');
      return data;
    }finally{clearTimeout(timer)}
  }
  async function push(row){
    let data;
    const month=monthOf(row.date);
    for(let i=0;i<3;i++){
      data=await request(month,'',{entry:row,base:row.base});
      if(!data.retry)break;
    }
    if(data.conflict){
      // Restore the remote version during pull and keep any competing edit as a distinct local record.
      const remote=(await request(month)).entries.find(x=>x.id===row.id);
      if(!remote)throw Error('missing');
      const incoming=await withPhotos(remote);
      await change(row.id,local=>{
        if(local?.version!==row.version)return;
        if(row.deleted)return [incoming];
        const copy={...row,id:uid(),version:uid(),base:null,queued:1};
        return [incoming,copy];
      });
      toast(row.deleted?'另一台设备更新了这餐，已保留新版，请核对后再删除':'两台设备修改了同一餐，已保留两份，请核对');
      again=true;return;
    }
    if(!data.ok)throw Error('retry');
    await change(row.id,local=>local&&[local.version===row.version
      ?{...local,queued:0,base:row.version}
      :local.queued&&local.base===row.base?{...local,base:row.version}:local]);
  }
  async function withPhotos(row){
    const pics=row.count?(await request(monthOf(row.date),'&id='+row.id+'&version='+row.version)).pics:[];
    return {...row,queued:0,base:row.version,pics};
  }
  async function pull(month){
    const {entries}=await request(month);
    for(const meta of entries){
      const old=await read(t=>t.get(meta.id));
      if(old?.queued||old?.version===meta.version)continue;
      const row=await withPhotos(meta);
      await change(row.id,cur=>cur?.version===old?.version?[row]:null);
      if(row.date===date&&visible())await paint();
    }
  }
  async function sync(){
    if(mode!=='cloud'||!initialized)return;
    if(syncing){again=true;return}
    syncing=true;status='正在同步饮食…';showStatus();
    try{
      if(!navigator.onLine)throw Error('offline');
      const month=monthOf(date);
      const queue=await read(t=>t.index('queued').getAllKeys(1));
      for(const id of queue){
        const row=await read(t=>t.get(id));
        if(row?.queued)await push(row);
      }
      await pull(month);
      status='本月饮食已同步';lastPull=Date.now();
    }catch{
      status=mode==='cloud'?'同步未完成，记录保留在本机':'';
    }finally{
      syncing=false;
      if(visible())await paint();
      if(again){again=false;setTimeout(sync,300)}
    }
  }
  function setMode(next,settings){
    if(next!=='signin'&&JSON.stringify(settings)!==JSON.stringify({targets,presets}))configure(settings);
    if(next==='signin'&&targets.length)configure(null);
    const changed=mode!==next;
    mode=next;
    if(changed)status='';
    if(!initialized)return;
    showStatus();
    if(visible()){
      if(changed)showDate();
      if(changed||Date.now()-lastPull>60000)sync();
    }
  }
  function showStatus(){
    if(!initialized)return;
    const msg=status||({checking:'正在检查同步状态',local:'仅存本机，换设备前请备份',cloud:'可同步',signin:'仅存本机，登录后可检查同步'})[mode];
    idOf('status').textContent=msg;
    idOf('sync').textContent=mode==='signin'?'登录':mode==='local'?'检查连接':'刷新';
  }
  function showDate(){
    const today=now().date, day=new Date(date).getUTCDay(), start=plus(date,-((day+6)%7));
    idOf('date').value=date;
    idOf('today').disabled=date===today;
    idOf('week').innerHTML=Array.from('一二三四五六日',(name,i)=>{
      const d=plus(start,i);
      return action('day',`<span>${d===today?'今':name}</span><b>${+d.slice(8)}</b>`,'',`data-day="${d}" aria-label="${d}" aria-pressed="${d===date}"`);
    }).join('');
    idOf('pause').textContent=pauses[date]?names[type(pauses[date])]+'未训练 · 未计打卡':'';
  }
  function summary(){
    const totals=fields.map(f=>{
      const valid=rows.filter(r=>r[f]!=null);
      return valid.length?valid.reduce((sum,r)=>sum+r[f],0):null;
    });
    const unknown=rows.filter(pendingNumbers).length;
    const target=i=>targets.length?' / '+targets[i]:'';
    const progress=i=>!targets.length?'':`<div class="fi-track"><i style="width:${Math.min(100,(totals[i]||0)*100/targets[i])}%"></i></div>`;
    idOf('summary').innerHTML=`<div class="line spread"><span>已记热量</span><span class="fi-chip">${rows.length} 餐${unknown?' · '+unknown+' 餐待补':''}</span></div>
      <div class="fi-energy"><b>${format(totals[0])}</b>${target(0)} kcal</div>${progress(0)}
      <div class="fi-macros">${[1,2,3].map(i=>`<div><span>${labels[i]}</span><div><b>${format(totals[i])}</b>${target(i)} g</div>${progress(i)}</div>`).join('')}</div>
      ${unknown?'<p>仅合计已填的数值，空白项待补。</p>':''}`;
  }
  function images(arr,id){
    return arr.map((url,i)=>`<div class="fi-pic">
       ${action('zoom',`<img src="${esc(url)}" alt="餐食照片 ${i+1}">`,'',`data-ref="${id||''}" data-pos="${i}"`)}
       ${id?'':action('remove',icon('x'),'fi-remove',`data-pos="${i}" aria-label="移除照片 ${i+1}"`)}
    </div>`).join('');
  }
  function entries(){
    idOf('count').textContent=rows.length?' · '+rows.length:'';
    idOf('copy').disabled=!rows.length;
    idOf('list').innerHTML=rows.map(r=>{
      const nutrients=fields.map((f,i)=>r[f]===null?'':(i===0?'':labels[i]+' ')+format(r[f])+unit(i)).filter(Boolean);
      return `<article data-row="${r.id}">
        <div class="line spread"><h3>${esc(r.meal)} <time>${esc(r.time)}</time></h3>
        <div class="line">${action('edit',icon('pen')+'编辑','bare')}${action('delete',icon('trash'),'square','aria-label="删除这餐"')}</div></div>
        ${r.note?'<p>'+esc(r.note)+'</p>':''}
        ${r.pics.length?'<div class="fi-pics">'+images(r.pics,r.id)+'</div>':''}
        <div class="fi-values">${nutrients.map(v=>'<span>'+v+'</span>').join('')}${pendingNumbers(r)?'<em>营养待补</em>':''}</div>
        <small>${r.queued?(mode==='cloud'?'本机已存 · 待上传':'已存本机'):'已上传'}</small>
      </article>`;
    }).join('')||'<div class="fi-empty">'+icon('meal')+' 这一天还没有记录</div>';
  }
  async function paint(){
    const ticket=++painting;
    try{
      const saved=await read(t=>t.index('date').getAll(date));
      if(ticket!==painting)return;
      rows=saved.filter(r=>!r.deleted).sort((a,b)=>a.time.localeCompare(b.time));
      summary();entries();showStatus();
    }catch{failure()}
  }
  function selectMeal(v){
    meal=v;
    idOf('meals').querySelectorAll('button').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.meal===meal)));
  }
  function preview(){
    idOf('pics').innerHTML=images(pics);
    idOf('hint').textContent=processing?'正在压缩…':pics.length+'/3';
    for(const key of ['take','choose'])idOf(key).disabled=processing||pics.length>=3;
    idOf('submit').disabled=processing||saving;
  }
  function fill(row){
    editing=row||null;
    const time=row?.time||now().time;
    idOf('time').value=time;
    selectMeal(row?.meal||estimateTime(time));
    idOf('note').value=row?.note||'';
    pics=row?[...row.pics]:[];
    fields.forEach(f=>idOf(f).value=row?.[f]??'');
    idOf('numbers').open=!!row&&fields.some(f=>row[f]!=null);
    idOf('cancel').hidden=!row;
    idOf('title').textContent=row?'编辑这一餐':'记一餐';
    idOf('submit').innerHTML=icon('done')+(row?'保存修改':'保存这一餐');
    idOf('preset').value='';
    preview();
  }
  function preset(idx){
    if(idx==='')return;
    idOf('preset').value='';
    if((val('note').trim()||fields.some(f=>val(f)!==''))&&!confirm('用常吃组合替换当前描述和营养数值？已选照片会保留。'))return;
    const [,kind,note,...nums]=presets[idx];
    selectMeal(kind);idOf('note').value=note;
    fields.forEach((f,i)=>idOf(f).value=nums[i]);
    idOf('numbers').open=true;
  }
  async function compress(file){
    if(file.type&&!file.type.startsWith('image/'))throw Error();
    const url=URL.createObjectURL(file),img=new Image();
    try{
      await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url});
      const canvas=document.createElement('canvas');
      let scale=Math.min(1,1440/Math.max(img.naturalWidth,img.naturalHeight));
      for(let i=0;i<6;i++){
        canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        const jpg=canvas.toDataURL('image/jpeg',Math.max(.64,.86-.055*i));
        if(jpg.startsWith('data:image/jpeg;base64,/9j/')&&jpg.length<=640000)return jpg;
        scale*=.8;
      }
      throw Error();
    }finally{URL.revokeObjectURL(url)}
  }
  async function addPhotos(input){
    const files=Array.from(input.files);
    input.value='';
    if(processing||!files.length||saving)return;
    const room=3-pics.length;
    if(files.length>room)toast('每餐最多 3 张照片，已选取前 '+room+' 张');
    processing=true;preview();
    try{
      for(const file of files.slice(0,room)){
        try{pics.push(await compress(file));preview()}
        catch{toast('有照片未能读取，请换用 JPG、PNG 或截图')}
      }
    }finally{processing=false;preview()}
  }
  function zoom(url){
    if(!url)return;
    const dlg=idOf('viewer');
    dlg.querySelector('img').src=url;
    dlg.showModal();
  }
  function changeDate(next){
    if(next===date)return;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(next)||next<'2000-01-01'||next>'2099-12-31'||saving||processing||
        (dirty()&&!confirm('切换日期会放弃当前未保存的内容，继续吗？'))){
      idOf('date').value=date;return;
    }
    const different=monthOf(date)!==monthOf(next);
    date=next;rows=[];showDate();fill();summary();entries();paint();
    if(different)sync();
  }
  async function saveRow(row,old){
    if(saving||processing)return;
    saving=true;preview();
    try{
      row.id=old?.id||uid();row.version=uid();row.queued=1;
      const ok=await change(row.id,cur=>cur?.version===old?.version?[{...row,base:cur?.base||null}]:null);
      if(!ok){toast('这条记录已在别处修改，请核对后重新编辑');await paint();return}
      if(!row.deleted||editing?.id===row.id)fill();
      await paint();
      toast(row.deleted?'已删除这餐':mode==='cloud'?'本机已保存，正在上传':'已保存在本机');
      sync();
    }catch{failure()}
    finally{saving=false;preview()}
  }
  function submit(){
    if(!idOf('time').reportValidity())return;
    for(const f of fields){
      if(!idOf(f).validity.valid){idOf('numbers').open=true;idOf(f).reportValidity();return}
    }
    const row=formData();
    if(empty(row)){toast('写一句吃了什么，或加一张照片');idOf('note').focus();return}
    saveRow(row,editing);
  }
  function erase(row){
    if(confirm('删除 '+row.time+' 的'+row.meal+'记录和所附照片？'))saveRow({date:row.date,deleted:true,pics:[]},row);
  }
  async function copyDay(){
    const body=[date+' · 饮食记录',...rows.map(r=>{
      const nums=fields.map((f,i)=>r[f]==null?null:labels[i]+' '+r[f]+unit(i)).filter(Boolean);
      return [r.time+' '+r.meal,r.note,r.pics.length?r.pics.length+' 张照片（另附）':'',nums.join('，'),pendingNumbers(r)?'营养待补':''].filter(Boolean).join(' · ');
    })].join('\n');
    try{await navigator.clipboard.writeText(body);toast('已复制当日文字，照片请单独附上')}
    catch{modal('复制当日文字','<textarea readonly rows="8">'+esc(body)+'</textarea>'+btn('close','关闭'))}
  }

  async function backup(){
    try{
      const data=(await read(t=>t.getAll())).filter(r=>!r.deleted).map(({base,queued,...row})=>row);
      if(!data.length){toast('本机还没有饮食记录');return}
      download('饮食记录_'+now().date+'.json',JSON.stringify({format:'meals-v1',entries:data}),'application/json');
      toast('已导出本机 '+data.length+' 条饮食记录（含照片）');
    }catch{toast('备份失败，请检查可用存储空间')}
  }
  function validEntry(r){
    const hex=v=>typeof v==='string'&&/^[0-9a-f]{32}$/.test(v);
    return r&&hex(r.id)&&hex(r.version)&&typeof r.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date)&&
      r.date>='2000-01-01'&&r.date<='2099-12-31'&&plus(r.date,0)===r.date&&typeof r.time==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)&&
      group.includes(r.meal)&&typeof r.note==='string'&&r.note.length<=2000&&
      Array.isArray(r.pics)&&r.pics.length<=3&&r.pics.every(p=>typeof p==='string'&&p.length<=640000&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(p))&&
      fields.every((f,i)=>r[f]===null||Number.isFinite(r[f])&&r[f]>=0&&r[f]<=max(i))&&!empty(r);
  }
  async function restore(el){
    const file=el.files[0];el.value='';if(!file)return;
    let obj;
    try{
      obj=JSON.parse(await file.text());
      if(obj?.format!=='meals-v1'||!Array.isArray(obj.entries)||!obj.entries.every(validEntry))throw Error();
    }catch{toast('请选择有效的饮食 JSON 备份');return}
    if(!confirm('导入 '+obj.entries.length+' 条饮食记录？已有记录将跳过，接入云端后将自动同步。'))return;
    try{
      let added=0;
      for(const r of obj.entries){
        const clean=Object.fromEntries(['date','id','version','time','note','meal','pics',...fields].map(k=>[k,r[k]]));
        if(await change(r.id,old=>old?null:[{...clean,base:null,queued:1}]))added++;
      }
      toast('已新增 '+added+' 条，跳过 '+(obj.entries.length-added)+' 条');await paint();sync();
    }catch{failure()}
  }
  function click(event){
    const b=event.target.closest('[data-f]');if(!b)return;
    const {f,meal:kind,pos,ref,day}=b.dataset;
    const item=rows.find(r=>r.id===(ref||b.closest('[data-row]')?.dataset.row));
    if((saving||processing)&&!['close','zoom','meal'].includes(f))return;
    switch(f){
      case 'day':changeDate(day);break;
      case 'prev':changeDate(plus(date,-1));break;
      case 'next':changeDate(plus(date,1));break;
      case 'today':changeDate(now().date);break;
      case 'meal':selectMeal(kind);break;
      case 'take':idOf('camera').click();break;
      case 'choose':idOf('files').click();break;
      case 'remove':pics.splice(+pos,1);preview();break;
      case 'zoom':zoom((ref?item?.pics:pics)?.[pos]);break;
      case 'close':idOf('viewer').close();break;
      case 'submit':submit();break;
      case 'cancel':fill();break;
      case 'edit':
        if(!item||dirty()&&!confirm('放弃当前未保存的内容并编辑这餐？'))return;
        fill(item);idOf('composer').scrollIntoView({block:'start'});break;
      case 'delete':if(item)erase(item);break;
      case 'copy':copyDay();break;
      case 'backup':backup();break;
      case 'import':idOf('import').click();break;
      case 'sync':if(mode==='signin')showLoginModal();else if(mode==='cloud')sync();else exchange(true);break;
    }
  }
  function mount(){
    ids().innerHTML=`
    <div class="fi-head">
      <h1>每日摄入</h1>
      <div class="line fi-dates">
        ${action('prev',icon('left'),'square','aria-label="前一天"')}
        <input id="fi-date" type="date" min="2000-01-01" max="2099-12-31" aria-label="记录日期（上海）">
        ${action('next',icon('right'),'square','aria-label="后一天"')}
        ${action('today','今天','btn slim','id="fi-today"')}
      </div>
    </div>
    <div class="fi-grid">
      <div class="fi-side">
        <div class="card fi-calendar">
          <div id="fi-week" aria-label="选择本周日期"></div><div id="fi-pause"></div>
        </div>
        <div id="fi-summary" aria-live="polite"></div>
        <div class="fi-sync"><span id="fi-status" role="status"></span>${action('sync','刷新','bare','id="fi-sync"')}</div>
      </div>
      <div class="fi-main">
        <div class="card pad" id="fi-composer">
          <div class="line spread">
            <div class="line"><h2 id="fi-title">记一餐</h2>${action('cancel','取消','bare','id="fi-cancel" hidden')}</div>
            <input id="fi-time" type="time" required aria-label="用餐时间（上海）">
          </div>
          <div id="fi-meals">${group.map(v=>action('meal',v,'',`data-meal="${v}"`)).join('')}</div>
          <textarea id="fi-note" rows="3" maxlength="2000" aria-label="吃了什么" placeholder="吃了什么？可以写下食物和大致份量，也可以只拍照。"></textarea>
          <div class="fi-pics" id="fi-pics"></div>
          <div class="line fi-tools">
            ${action('take',icon('photo')+'拍照','btn slim','id="fi-take"')}
            ${action('choose',icon('gallery')+'相册','btn slim','id="fi-choose"')}
            <small id="fi-hint"></small>
            <select id="fi-preset" aria-label="常吃组合" hidden></select>
          </div>
          <input type="file" hidden id="fi-camera" accept="image/*" capture="environment">
          <input type="file" hidden id="fi-files" accept="image/*" multiple>
          <details id="fi-numbers">
            <summary>营养数值 <small>选填，可稍后补充</small></summary>
            <div>${numInputs()}</div>
            <small>常吃组合按参考份量预填估算值，可按包装修正。照片只用于记录。</small>
          </details>
          ${action('submit',icon('done')+'保存这一餐','btn solid','id="fi-submit"')}
        </div>
        <div class="card pad fi-history">
          <div class="line spread"><h2>当日记录<span id="fi-count"></span></h2>${action('copy',icon('copy')+'复制文字','bare','id="fi-copy"')}</div>
          <div id="fi-list"></div>
        </div>
        <div class="fi-foot">
          <div>按上海时间记录 · 本机备份包含已保存的照片</div>
          <div>${action('backup','导出饮食','bare')}${action('import','导入备份','bare')}</div>
          <input type="file" id="fi-import" hidden accept=".json,application/json">
        </div>
      </div>
    </div>
    <dialog id="fi-viewer" aria-label="查看餐食照片"><img alt="放大的餐食照片">${action('close',icon('x'),'square','aria-label="关闭照片"')}</dialog>`;
    ids().addEventListener('click',click);
    idOf('viewer').addEventListener('click',e=>{if(e.target===idOf('viewer'))idOf('viewer').close()});
    idOf('viewer').addEventListener('close',()=>idOf('viewer').querySelector('img').removeAttribute('src'));
    idOf('date').onchange=e=>changeDate(e.target.value);
    idOf('preset').onchange=e=>preset(e.target.value);
    idOf('camera').onchange=idOf('files').onchange=e=>addPhotos(e.target);
    idOf('import').onchange=e=>restore(e.target);
    initialized=true;showPresets();fill();
    document.addEventListener('visibilitychange',()=>{if(!document.hidden&&visible())open()});
    window.addEventListener('online',sync);
    window.addEventListener('focus',()=>{if(visible())paint()});
  }
  function open(){
    if(!initialized)mount();
    else if(!dirty()&&document.activeElement!==idOf('time'))fill();
    const today=now().date;
    if(!dirty()&&date===lastDate&&today!==lastDate){date=today;fill()}
    lastDate=today;
    showStatus();showDate();summary();entries();paint();
    if(!syncing)sync();
  }
  return {open,setMode,backup,refreshDate:showDate};
})();

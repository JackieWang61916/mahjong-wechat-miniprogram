'use strict'
// node cloudProbe.cjs [compiled-mp-weixin-directory] [normal|long|events] [rows]
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = path.resolve(process.argv[2] || path.join(__dirname,'dist/build/mp-weixin'))
const mode = process.argv[3] || 'normal'
const total = Number(process.argv[4] || (mode==='events'?21:mode==='long'?500:2000))
const route='pages/room/cloud-history'
const requireApp=(s)=>require(path.join(root,s))
const {projectHistoryWindow}=requireApp('pages/room/history-window.js')
const clone=v=>v==null?v:JSON.parse(JSON.stringify(v))
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const bytes=v=>Buffer.byteLength(JSON.stringify(v))
const appImage=(dir,file)=>fs.readFileSync(path.join(dir,route+file),'utf8').replace(/data-v-[\da-f]{8}/g,'data-v-#')
const wxml=appImage(root,'.wxml')
const isNew=wxml.includes('mark:id=')
console.log("wxml-block-layout", (wxml.match(/<block/g)||[]).length)
assert.ok(wxml.includes('bindtap='), 'history event delegation missing')
const long=mode==='long'
const base=Date.UTC(2026,11,11,16)
const rounds=Array.from({length:16},(_,i)=>({winner:0,discarder:0,draw:true,fan:8,fanIds:[43],adjustments:[i,-i,0,0]}))
function seed(i,prefix='B') {
 const suffix=('0000000000'+i).slice(-10)
 // 业务 ID 本身保持短且稳定，长模式专门压测标题、昵称和展开内容的截断。
 const id=prefix+suffix
 const name=long?'局'.repeat(190)+suffix:'对局'+i
 const names=long?['甲','乙','丙','丁'].map(n=>n.repeat(200)):['张三','李四','Emma','小明']
 return {backedUpAt:base+i,version:2,match:{id,name,names,createdAt:base,startTime:0,endTime:base+i,records:rounds},roomId:i.toString(16).padStart(32,'0')}
}
let rows=Array.from({length:total},(_,i)=>seed(i))
if(mode==='window')for (const [i,{match}] of rows.entries()){
  match.name+=' · 周末场'.repeat(i%9)
  match.names=['张'.repeat(i%21+1),'苏夏','Emma','嘉嘉'+i]
  match.createdAt=base+i*86400000
  match.records=rounds.slice(i%17)
}
const local=[seed(3,'L').match]
let app,cfg,screen,offline=false,conflict=''
let confirmations=true,hold=false,modals=[],calls=[],messages=[],writes=[],packets=[]
const info=()=>({platform:'ios',brand:'mock',model:'mock',system:'iOS',version:'8.0.50',pixelRatio:3,SDKVersion:'3.18.2',windowWidth:390,windowHeight:780,screenWidth:390,screenHeight:844,statusBarHeight:44,safeArea:{left:0,top:44,width:390,height:766,right:390,bottom:810}})
const launch=()=>({path:route,scene:1001,query:{}})
const noop=()=>{}
global.App=o=>app=o
global.getApp=()=>app
global.Component=global.Page=o=>cfg=o
global.getCurrentPages=()=>screen?[screen]:[]
global.wx={
  getDeviceInfo:info,getWindowInfo:info,getSystemInfoSync:info,getAppBaseInfo:info,getAccountInfoSync:()=>({miniProgram:{envVersion:'release',appId:'test',version:'1'}}),
  getLaunchOptionsSync:launch,getEnterOptionsSync:launch,canIUse:()=>false,
  onAppShow:noop,onAppHide:noop,onError:noop,onUnhandledRejection:noop,onNetworkStatusChange:noop,
  getNetworkType:o=>o.success?.({networkType:'none'}),getStorageSync:()=>'',setStorageSync:()=>assert.fail('Unexpected real storage write'),
  showToast:o=>messages.push(o.title),showModal:o=>{modals.push(o);if(!hold)o.success({confirm:confirmations})}
}
requireApp('app.js')
app.onLaunch(launch())
app.onShow?.(launch())
const client=requireApp('room/client.js')
const storage=requireApp('adapters/storage.js')
requireApp('adapters/feedback.js').showMessage=m=>messages.push(m)
storage.loadMatches=()=>local
storage.updateMatch=m=>writes.push(m)
client.callRoom=async(action,args)=>{
  calls.push({action,...args})
  if(offline)throw new client.RoomError('OFFLINE','离线')
  if(conflict===action)throw new client.RoomError('CONFLICT','版本冲突')
  if(action==='historyPage'){
    const from=Number(args.cursor||0)
    const data=rows.slice(from,from+20)
    return {kind:args.kind,items:args.kind==='personal'?data:data.map(({roomId,match})=>({roomId,match:{...match,records:undefined,roundCount:16},status:'finished'})),nextCursor:from+20<rows.length?String(from+20):undefined}
  }
  if(action==='deletePersonal') {
    const removed=new Set(args.items.map(i=>i.matchId))
    rows=rows.filter(r=>!removed.has(r.match.id));return {deleted:removed.size}
  }
  if(action==='renamePersonal'){
    const row=rows.find(r=>r.match.id===args.matchId)
    const saved={...row,version:row.version+1,match:{...row.match,name:args.name}}
    rows=rows.map(r=>r===row?saved:r)
    return saved
  }
  if(action==='hideArchive'){rows=rows.filter(r=>r.roomId!==args.roomId);return {}}
  if(action==='backupPersonal')return {match:args.match,version:1,backedUpAt:base}
  throw new Error(action)
}
requireApp(route+'.js')
function mount(){
  screen={...cfg.methods,route,tag:route,properties:Object.fromEntries(Object.entries(cfg.properties).map(([k,v])=>[k,clone(v.value)])),data:clone(cfg.data),selectAllComponents:()=>[],selectComponent:()=>null,triggerEvent:noop,
  setData(patch,cb){
    const packet={bytes:bytes(patch),keys:Object.keys(patch)}
    packets.push(packet)
    for(const [k,v] of Object.entries(patch)){
      assert.notEqual(v,undefined,'undefined data '+k)
      const bits=k.replace(/\[(\d+)\]/g,'.$1').split('.')
      let obj=this.data
      for(let j=0;j<bits.length-1;j++) obj=obj[bits[j]]??=(/^\d+$/.test(bits[j+1])?[]:{})
      obj[bits.at(-1)]=clone(v)
    }
    if(cb)queueMicrotask(cb)
  }}
  cfg.created?.call(screen)
  cfg.lifetimes.attached.call(screen)
  screen.onLoad({})
  screen.onShow()
  cfg.lifetimes.ready.call(screen)
}
const count=()=>Object.keys(screen).filter(k=>/^e\d+_/.test(k)).length
const flush=()=>{const p=packets;packets=[];return {calls:p.length,bytes:p.reduce((sum,item)=>sum+item.bytes,0),max:Math.max(0,...p.map(x=>x.bytes)),keys:p.reduce((sum,i)=>sum+i.keys.length,0),cloudRows:p.flatMap(i=>i.keys).filter(k=>/^U(\[|$)/.test(k)).length,handlers:count()}}
const visibleRows=()=>{
  const rows=screen.data.V
  if(Array.isArray(rows))return rows
  const blocks=screen.data.U
  return Array.isArray(blocks)?blocks.flatMap(block=>block.a||[]):[]
}
function visualWindowPressure(){
 const items=rows.map(({match,version,backedUpAt})=>({
   id:match.id,version,backedUpAt,
   title:String(match.name||'').slice(0,32),
   players:match.names.map(name=>String(name).slice(0,20)).join(' · '),
   rounds:match.records.length,
 }))
 const measured=new Map([[Math.min(10,Math.max(0,total-1)),260],[Math.min(11,Math.max(0,total-1)),220]])
 let previous,updates=0,totalBytes=0,maxPacket=0,firstBytes=0
 const step=150*8
 for(let scrollTop=0;scrollTop<Math.max(1,total*150);scrollTop+=step){
   const projection=projectHistoryWindow(items,scrollTop,measured,{estimate:150,slotCount:8,overscan:2})
   assert.ok(projection.rows.length<=8,'projection exceeded fixed slots')
   const current={topHeight:projection.topHeight,bottomHeight:projection.bottomHeight,
     slots:projection.rows.map(({row,slot,index})=>({slot,index,id:row.id,title:row.title,players:row.players,rounds:row.rounds}))}
   if(!previous){firstBytes=bytes(current);previous=current;continue}
   const patch={}
   if(current.topHeight!==previous.topHeight)patch.topHeight=current.topHeight
   if(current.bottomHeight!==previous.bottomHeight)patch.bottomHeight=current.bottomHeight
   current.slots.forEach((slot,index)=>{
     if(JSON.stringify(slot)!==JSON.stringify(previous.slots[index]))patch[`slots[${index}]`]=slot
   })
   const packet=bytes(patch)
   if(packet){updates++;totalBytes+=packet;maxPacket=Math.max(maxPacket,packet)}
   previous=current
 }
 const cumulative=firstBytes+totalBytes
 assert.ok(cumulative<=512*1024,`visual window cumulative update ${cumulative} > 512KB`)
 return {updates,firstBytes,totalBytes,cumulative,maxPacket}
}
const card=(n)=>visibleRows()[n]
const header=async(k,value)=>{const key=screen.data[k],type=value===undefined?'tap':'input';assert.equal(typeof screen[key],'function',key);const target={dataset:{eventsync:true}};screen[key]({target,currentTarget:target,type,detail:value===undefined?{}:{value}});await tick()}
async function all(){
  await header('o','Emma')
  await header('q')
  const first=flush()
  const scroll=[]
  for(let n=20;n<rows.length;n+=20){screen.onReachBottom();await tick();scroll.push(flush())}
  if(total>40)assert.ok(visibleRows().length<=8,'visual window exceeded fixed slot count')
  assert(!/fanIds|records|adjustments/.test(JSON.stringify(screen.data)))
  return {first,scrollBytes:scroll.reduce((s,p)=>s+p.bytes,0),scrollMax:Math.max(0,...scroll.map(p=>p.max)),handlers:count()}
}
const tag=(pat)=>{const result=wxml.match(pat);assert.ok(result,pat);return result[0]}
function props(tag,prefix,get) {
  return Object.fromEntries(Array.from(tag.matchAll(/([\w-]+):?([\w-]*)="([^"]+)"/g)).filter(m=>m[0].startsWith(prefix)).map(m=>{
   const [attr,val]=m[0].split('=')
   return [attr.slice(prefix.length),val.startsWith('"{{')?get(m[3].slice(2,-2).split('.').at(-1)):m[3]]
  }))
}
const wrapper=tag(/^<view[^>]+>/)
function makeTap(action,index) {
 const row=action==='backup'?screen.data.C[index]:action==='hide'?screen.data.ai[index]:card(index)
 if(!isNew) {
  const key=action==='detail'?row.z:action==='rename'?row.D:row.F
  return {key,ev:{target:{dataset:{eventsync:true}},currentTarget:{dataset:{}},type:'tap',detail:{}}}
 }
 const button=tag(new RegExp('<button[^>]*data-action="'+action+'"[^>]*>'))
 assert.equal(wxml.split(button)[1].split('</button>')[0].includes('<'),false,'No nested target within '+action)
 const dataset=props(button,'data-',key=>row[key])
 const currentTarget={dataset:props(wrapper,'data-',key=>screen.data[key])}
 const mark=action==='backup'||action==='hide'?{}:props(tag(/<view [^>]*mark:id=[^>]*>/),'mark:',key=>row[key])
 const key=screen.data[wrapper.match(/bindtap="{{(.*?)}}"/)[1]]
 return {key,ev:{target:{dataset:{...dataset,eventsync:true}},currentTarget,mark,type:'tap',detail:{}}}
}
async function send({key,ev}){assert.equal(typeof screen[key],'function',key);screen[key](ev);await tick()}
const tap=(...a)=>send(makeTap(...a))
async function run() {
 mount();await tick()
  assert.equal(visibleRows().length,Math.min(8,total))
 const firstMount=flush()
 const search=await all()
  await new Promise(resolve=>setTimeout(resolve,50))
  if(mode==='events'){
    assert.ok(/data-action="detail"/.test(wxml),'detail action missing')
    assert.ok(/data-action="delete"/.test(wxml),'delete action missing')
    assert.ok(/data-action="rename"/.test(wxml),'rename action missing')
    assert.ok(/data-id="\{\{entry\.o\}\}"/.test(wxml),'focus identity missing')
    console.log(JSON.stringify({build:isNew?'new':'old',mode,total,firstMount,search,
      visibleRows:visibleRows().length,actions:['detail','delete','rename'],focusById:true}))
    return
  }
  if(mode!=='events' && total>40){
   assert.ok(visibleRows().length<=8,'visual window exceeded fixed slot count')
   const model=visualWindowPressure()
   console.log(JSON.stringify({build:isNew?'new':'old',mode,total,firstMount,search,windowSlots:visibleRows().length,
     model,cumulativeBytes:search.first.bytes+model.cumulative,maxPacket:Math.max(search.first.max,model.maxPacket),fixedSlots:true}))
   return
  }
 if(mode==='saving'){
   flush()
   hold=true
   await tap('delete',total-1)
   const start=flush()
   modals.at(-1).success({confirm:false})
   await tick()
   console.log(JSON.stringify({mode,total,isNew,start,end:flush()}))
   return
 }
 if(mode==='events')return extra()
 if(mode==='window')return windowModel()
 const N=total-1
 await tap('detail',N)
 const open=flush()
 const keys=isNew?['z','I','J','K','L']:['x','G','H','I','J']
 const detail=n=>keys.map(k=>card(n)[k])
 assert.equal(detail(N)[0],'收起')
 assert.equal(detail(N)[3].length,16)
 assert.equal(detail(N)[4][0].a,'120')
 await tap('detail',N)
 const close=flush()
 assert.equal(detail(N)[0],'查看')
 if(isNew){
   assert.equal(close.keys,5);assert.equal(open.keys,5)
   assert.ok(close.bytes<=329)
 }
 for(const i of [0,N,2,2,N,N]){
  const was=detail(i)[0]==='收起'
  await tap('detail',i)
  const expanded=visibleRows().filter(r=>r[keys[1]])
  assert.equal(expanded.length,was?0:1)
  if(!was)assert.equal(expanded[0],card(i))
 }
 flush()
 await header('x')
 const localOpen=flush()
 await header('x')
 const localClose=flush()
 if(isNew){
  assert.equal(localOpen.cloudRows,0);assert.equal(localClose.cloudRows,0)
  assert.ok(count()<20)
 }
 console.log(JSON.stringify({build:isNew?'new':'old',mode,total,firstMount,search,open,close,localOpen,localClose}))
}
run().then(()=>{screen.onUnload?.();cfg.lifetimes.detached.call(screen)}).catch(err=>{console.error(err);process.exitCode=1})

function edit(index,value,type='input') {
 const row=card(index)
 const key=type==='confirm'?row.r:row.q
 assert.equal(typeof key,'string','rename input handler missing')
 const target={dataset:{id:row.o,revision:row.p}}
 return {key,ev:{type,target,currentTarget:target,detail:{value}}}
}
async function extra() {
 assert.ok(isNew)
 const noTarget=makeTap('delete',1)
 delete noTarget.ev.target.dataset
 await send(noTarget)
 const text=makeTap('detail',1)
 text.ev.mark.version=String(text.ev.mark.version)
 text.ev.mark.time=String(text.ev.mark.time)
 text.ev.target.dataset.index='1'
 await send(text)
 assert.equal(card(1).z,'收起')
 delete text.ev.mark
 await send(text)
 assert.equal(card(1).z,'查看')
 const stale=makeTap('delete',1)
 const realQueue=makeTap('delete',1);delete realQueue.ev.target.dataset.eventsync
 screen[realQueue.key](realQueue.ev)
 rows=rows.map((row,i)=>i===1?{...row,version:7,backedUpAt:base+400}:row)
 await header('I')
 await send(stale)
 await new Promise(r=>setTimeout(r,10))
 assert.equal(modals.length,0,'obsolete revision')
 const bad=makeTap('delete',1)
 bad.ev.mark.version=2
 await send(bad)
 bad.ev.mark.version=7;bad.ev.mark.time=base+1;await send(bad)
 bad.ev.mark.time=base+400;bad.ev.mark.id=rows[0].match.id;await send(bad)
 const outside=makeTap('delete',0);outside.ev.target.dataset.index=200
 await send(outside)
 assert.equal(modals.length,0,'wrong id or version')
 const oldId=rows[1].match.id
 const staleData=makeTap('delete',1)
 rows.reverse()
 await header('I')
 await send(staleData)
 assert.equal(modals.length,0,'obsolete order')
 const n=rows.findIndex(r=>r.match.id===oldId)
 await tap('rename',n)
 const obsoleteInput=edit(n,'过时','confirm')
 await tap('cancel',n)
 await tap('rename',n)
 await send(obsoleteInput)
 assert.equal(calls.filter(r=>r.action==='renamePersonal').length,0)
 await send(edit(n,'  '));await tap('save',n)
 assert.equal(calls.filter(r=>r.action==='renamePersonal').length,0)
 assert.ok(JSON.stringify(card(n)).includes('请输入对局名称'))
 await send(edit(n,' 新名 '));await tap('save',n)
 assert.equal(rows[n].match.name,'新名')
 assert.equal(calls.find(r=>r.action==='renamePersonal').expectedVersion,7)
 await tap('detail',n)
 await tap('rename',n)
 await send(edit(n,' 键盘确认 ','confirm'))
 assert.equal(rows[n].match.name,'键盘确认')
 assert.equal(card(n).z,'收起')
 await tap('rename',n);conflict='renamePersonal';await send(edit(n,'冲突','confirm'));conflict=''
 assert.equal(rows[n].match.name,'键盘确认')
 assert.equal(messages.at(-1),'云端备份已变化，请核对后重试。')
 await header('x')
 const oldLocal=makeTap('backup',0)
 await header('x')
 await send(oldLocal)
 assert.equal(modals.length,0)
 await header('x')
 const wrongLocal=makeTap('backup',0);wrongLocal.ev.target.dataset.id='other'
 await send(wrongLocal)
 assert.equal(modals.length,0)
 hold=true
 const backup=makeTap('backup',0)
 await tap('backup',0)
 await send(backup)
 assert.equal(modals.length,1,'rapid double tap')
 hold=false;modals.at(-1).success({confirm:true});await tick()
 assert.equal(calls.filter(r=>r.action==='backupPersonal').length,1)
 assert.equal(calls.find(r=>r.action==='backupPersonal').match.id,local[0].id)
 offline=true
 await header('I')
 assert.ok(JSON.stringify(screen.data).includes('离线'))
 await tap('restore',1)
 assert.deepEqual(writes,[rows[1].match])
 await tap('detail',1)
 assert.equal(card(1).z,'收起')
 offline=false
 const outsideMode=makeTap('delete',1)
 await header('G')
 await send(outsideMode)
 const beforeSelection=modals.length
 assert.equal(beforeSelection,2)
 for(let i=0;i<21;i++)await tap('select',i)
 assert.equal(screen.data.K,'20')
 assert.equal(messages.at(-1),'每次最多选择 20 局')
 assert.equal(card(0).i,true)
 const expected=rows.slice(0,20).map(({match,version,backedUpAt})=>({matchId:match.id,expectedVersion:version,backedUpAt}))
 await header('N')
 assert.deepEqual(calls.find(r=>r.action==='deletePersonal').items,expected)
 assert.equal(rows.length,total-20)
 const staleDelete=makeTap('delete',0)
 conflict='deletePersonal';await tap('delete',0);conflict=''
 assert.equal(rows.length,total-20)
 assert.equal(messages.at(-1),'云端备份已变化，请核对后重试。')
 const beforeCount=count()
 for(let iteration=0;iteration<20;iteration++){
   rows=Array.from({length:50},(_,i)=>seed(i,'G'+iteration))
   await header('I')
   await send(staleDelete)
   await tap('rename',iteration)
   await tap('cancel',iteration)
   await tap('delete',0)
   assert.equal(rows.length,49)
   assert.equal(card(0).M,rows[0].match.id)
 }
 const afterCount=count()
 assert.equal(afterCount,beforeCount)
 await header('f')
 const oldArchive=makeTap('hide',0)
 await send(staleDelete)
 const roomId=rows[2].roomId
 await tap('hide',2)
 assert.equal(calls.find(r=>r.action==='hideArchive').roomId,roomId)
 assert.equal(rows.length,48)
 await header('c')
 await send(oldArchive)
 const obsolete=makeTap('delete',0)
 screen.onHide()
 const modalsBefore=modals.length
 await send(obsolete)
 screen.onShow()
 await tick();await send(obsolete)
 assert.equal(modals.length,modalsBefore)
 await header('s')
 assert.equal(visibleRows().length,20)
 await header('Z')
 assert.equal(visibleRows().length,40)
 await header('Z')
 assert.equal(visibleRows().length,48)
 assert.ok(!screen.data.W)
 console.log(JSON.stringify({mode:'events',beforeCount,afterCount,initial:total,final:rows.length,modals:modals.length,writes:writes.length,actions:calls.reduce((a,r)=>{a[r.action]=(a[r.action]||0)+1;return a},{})}))
}

// Compare native-page prefix growth to a lower-bound model of alternating two blocks.
// Uses real compiled card values and uni diff. Optimistically excludes real scroll, measurements and focus repairs.
function windowModel() {
  const runtime=fs.readFileSync(path.join(__dirname,'node_modules/@dcloudio/uni-mp-vue/dist/vue.runtime.esm.js'),'utf8')
  const diff=new Function('unwrapper','toTypeString',runtime.slice(runtime.indexOf('const ARRAYTYPE ='),runtime.indexOf('function hasComponentEffect'))+'\\nreturn diff')(require('vue').unref,require('@vue/shared').toTypeString)
  const cards=screen.data.U
  function simulate(block){
    const size=block?2*block:100
    const view=i=>{
      if(!block)return {U:cards.slice(0,i+size)}
      const first=cards.slice(i,i+block)
      const second=cards.slice(i+block,i+size)
      const reversed=Boolean(i/block%2)
      return {U:reversed?second:first,V:reversed?first:second,top:i*130,bottom:(total-i-size)*130,reversed}
    }
    let previous=view(0)
    let result={size,step:block||100,down:0,back:0,downBytes:0,backBytes:0,firstBytes:bytes(previous)}
    function sample(i,dir){
      const cur=view(i)
      const payload=diff(cur,previous)
      const move=Object.keys(payload).length>0
      if(move){result[dir]++;result[dir+'Bytes']+=bytes(payload)}
      previous=cur
    }
    for(let i=block||100; i<=total-size; i+=block||100)sample(i,'down')
    if(block)for(let i=total-size-block; i>=0; i-=block)sample(i,'back')
    return {...result,totalUpdates:result.down+result.back,totalBytes:result.firstBytes+result.downBytes+result.backBytes}
  }
  console.log(JSON.stringify({mode,total,prefix:simulate(0),blocks:[10,20,50,100].map(simulate)}))
}






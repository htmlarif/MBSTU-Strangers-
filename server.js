'use strict';
const http = require('node:http');
const {randomBytes,randomUUID,timingSafeEqual,createHash} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname,'public');
const REPORT_FILE = process.env.REPORT_FILE || path.join(__dirname,'data','reports.jsonl');
const sessions = new Map(), rooms = new Map(), queue = [], ipLimits = new Map(), bans = new Map();
const MAX_SESSIONS = 2000, TTL = 30*60*1000, BAN_TIME = 24*60*60*1000;
const topics = new Set(['any','campus','study','casual','tech','music']);
const reasons = new Set(['harassment','sexual','spam','threat','other']);
const reportLimit = 10000;
const token = () => randomBytes(32).toString('hex');
const fingerprint = id => createHash('sha256').update(id).digest('hex');
const safeEqual = (a,b) => typeof a==='string' && typeof b==='string' && Buffer.byteLength(a)===Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
function ipOf(req) { return process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').at(-1).trim() : req.socket.remoteAddress; }
function json(res,status,data) { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}); res.end(JSON.stringify(data)); }
function emit(s,event,data={}) { if(s?.stream && !s.stream.destroyed) { if(s.stream.writableLength > 65536) { s.stream.destroy(); return; } s.stream.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } }
function broadcastCount() { const online=[...sessions.values()].filter(s=>s.stream).length; for(const s of sessions.values()) emit(s,'count',{online}); }
function removeQueue(s) { const i=queue.indexOf(s.id); if(i>=0)queue.splice(i,1); }
function leave(s,notify=true) { removeQueue(s); const room=rooms.get(s.room); s.room=null; s.status='idle'; if(room){ rooms.delete(room.id); for(const id of room.members){ if(id===s.id)continue; const p=sessions.get(id); if(p){ p.room=null;p.status='idle';p.lastPeer=s.id;p.lastRoom={id:room.id,peer:s.id,messages:room.messages.slice(),at:Date.now()};if(notify)emit(p,'ended',{message:'Your stranger left the chat.'}); } } s.lastRoom={id:room.id,peer:room.members.find(id=>id!==s.id),messages:room.messages.slice(),at:Date.now()}; } }
function match(s,topic) { if(s.room || s.status==='waiting') leave(s); s.topic=topic; const idx=queue.findIndex(id=>{const p=sessions.get(id);return p && p.stream && p.id!==s.id && !s.blocked.has(p.id) && !p.blocked.has(s.id) && (p.topic===topic || p.topic==='any'||topic==='any') && p.status==='waiting';}); if(idx<0){s.status='waiting';queue.push(s.id);emit(s,'waiting');return;} const p=sessions.get(queue.splice(idx,1)[0]); const room={id:randomUUID(),members:[p.id,s.id],messages:[],seq:0}; rooms.set(room.id,room); for(const x of [p,s]){x.room=room.id;x.status='chat';x.lastPeer=x===p?s.id:p.id;emit(x,'matched',{room:room.id,topic:p.topic==='any'?topic:p.topic});} }
function rate(s,key,max,ms) { const now=Date.now(); let r=s.rates[key];if(!r || now-r.start>=ms)r=s.rates[key]={start:now,n:0};return ++r.n<=max; }
function ipRate(ip) { const now=Date.now();let r=ipLimits.get(ip);if(!r||now-r.start>60000)ipLimits.set(ip,r={start:now,n:0});return ++r.n<=20; }
async function body(req) { if(!String(req.headers['content-type']||'').startsWith('application/json'))throw Error('Expected JSON'); let chunks=[],size=0;for await(const c of req){size+=c.length;if(size>8192)throw Error('Body too large');chunks.push(c);}const b=JSON.parse(Buffer.concat(chunks).toString()||'{}');if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Invalid body');return b; }
function getSession(req) { const t=String(req.headers.cookie||'').split(';').map(v=>v.trim()).find(v=>v.startsWith('mbstu_session='))?.slice(14);return sessions.get(t); }
function saveReport(record) { fs.mkdirSync(path.dirname(REPORT_FILE),{recursive:true}); if(fs.existsSync(REPORT_FILE)&&fs.statSync(REPORT_FILE).size>20*1024*1024)throw Error('Report storage full');fs.appendFileSync(REPORT_FILE,JSON.stringify(record)+'\n',{mode:0o600}); }
function reports() { if(!fs.existsSync(REPORT_FILE))return [];return fs.readFileSync(REPORT_FILE,'utf8').split('\n').filter(Boolean).slice(-reportLimit).map(x=>JSON.parse(x)); }
function admin(req) { const key=process.env.ADMIN_TOKEN;return !!key&&key.length>=24&&safeEqual(req.headers.authorization,`Bearer ${key}`); }
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 const u=new URL(req.url,'http://localhost'); const route=u.pathname, method=req.method, ip=ipOf(req);
 try{
 if(method==='POST' && req.headers.origin){const expected=process.env.PUBLIC_ORIGIN || `${process.env.NODE_ENV==='production'?'https':'http'}://${req.headers.host}`;if(req.headers.origin!==expected)return json(res,403,{error:'Origin not allowed.'});}
 if(route==='/health'&&method==='GET')return json(res,200,{ok:true});
 if(route==='/api/count'&&method==='GET')return json(res,200,{online:[...sessions.values()].filter(s=>s.stream).length});
 if(route==='/api/session'&&method==='POST'){
  if(!ipRate(ip))return json(res,429,{error:'Too many attempts. Try again later.'});
  const b=await body(req);if(b.adult!==true||b.rules!==true)return json(res,400,{error:'Confirm age and community rules.'});
  let s=getSession(req);if(s && (bans.get(fingerprint(s.id))||0)>Date.now())return json(res,403,{error:'This session is suspended.'});
  if(!s){if(sessions.size>=MAX_SESSIONS)return json(res,503,{error:'Server is busy.'}); const id=token();s={id,status:'idle',room:null,blocked:new Set(),rates:{},last:Date.now(),stream:null};sessions.set(id,s);}
  s.last=Date.now();res.setHeader('Set-Cookie',`mbstu_session=${s.id}; HttpOnly; SameSite=Strict; Path=/${process.env.NODE_ENV==='production'?'; Secure':''}`);return json(res,200,{ok:true});
 }
 if(route.startsWith('/api/admin/')){
  if(!admin(req))return json(res,403,{error:'Admin authorization required.'});
  if(route==='/api/admin/reports'&&method==='GET')return json(res,200,{reports:reports().reverse().slice(0,500)});
  if(route==='/api/admin/ban'&&method==='POST'){const b=await body(req); const record=reports().find(r=>r.id===b.reportId);if(!record)return json(res,404,{error:'Report not found.'});bans.set(record.peer,BAN_TIME+Date.now());const p=[...sessions.values()].find(x=>fingerprint(x.id)===record.peer);if(p){leave(p);emit(p,'banned');}return json(res,200,{ok:true});}
  return json(res,404,{error:'Unknown endpoint.'});
 }
 if(route.startsWith('/api/')){
  const s=getSession(req);if(!s)return json(res,401,{error:'Start a session first.'});if((bans.get(fingerprint(s.id))||0)>Date.now())return json(res,403,{error:'This session is suspended.'});s.last=Date.now();
  if(route==='/api/events'&&method==='GET'){
   if(s.stream)s.stream.end();res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders();s.stream=res;const room=rooms.get(s.room);emit(s,'state',{status:s.status,room:s.room,topic:s.topic,messages:room?.messages.map(m=>({text:m.text,seq:m.seq,self:m.sender===s.id}))||[]});broadcastCount();
   res.on('close',()=>{if(s.stream!==res)return;s.stream=null;s.last=Date.now();setTimeout(()=>{if(!s.stream && Date.now()-s.last>=4900){leave(s);broadcastCount();}},5000).unref();broadcastCount();});return;
  }
  if(method!=='POST')return json(res,404,{error:'Unknown endpoint.'});
  if(!rate(s,'actions',150,60000))return json(res,429,{error:'Slow down.'});const b=await body(req);
  if(route==='/api/match') {if(!s.stream)return json(res,409,{error:'Reconnect first.'});if(!rate(s,'match',12,60000))return json(res,429,{error:'Too many skips. Wait a minute.'});match(s,topics.has(b.topic)?b.topic:'any');return json(res,200,{ok:true});}
  if(route==='/api/leave'){leave(s);emit(s,'idle');return json(res,200,{ok:true});}
  if(route==='/api/message'){
   if(!rate(s,'messages',25,10000))return json(res,429,{error:'You are sending messages too quickly.'}); const room=rooms.get(s.room);if(!room||b.room!==room.id)return json(res,409,{error:'Chat has ended.'});const text=typeof b.text==='string'?b.text.trim():'';if(!text||text.length>1000)return json(res,400,{error:'Message must be 1–1000 characters.'});
   const m={sender:s.id,text,seq:++room.seq};room.messages.push(m);if(room.messages.length>30)room.messages.shift();for(const id of room.members)emit(sessions.get(id),'message',{room:room.id,seq:m.seq,text,self:id===s.id});return json(res,200,{ok:true});
  }
  if(route==='/api/typing'){const room=rooms.get(s.room);if(room && b.room===room.id && rate(s,'typing',10,10000))emit(sessions.get(room.members.find(id=>id!==s.id)),'typing',{room:room.id,active:b.active===true});return json(res,200,{ok:true});}
  if(route==='/api/report'||route==='/api/block'){
   const room=rooms.get(s.room);const recent=room?{id:room.id,peer:room.members.find(id=>id!==s.id),messages:room.messages}:s.lastRoom;if(!recent||b.room!==recent.id||(!room&&Date.now()-recent.at>10*60*1000))return json(res,409,{error:'No recent stranger to report or block.'});
   if(route==='/api/report'){if(!reasons.has(b.reason))return json(res,400,{error:'Select a reason.'});if(!rate(s,'report',5,3600000))return json(res,429,{error:'Report limit reached.'});saveReport({id:randomUUID(),at:new Date().toISOString(),room:recent.id,peer:fingerprint(recent.peer),reason:b.reason,messages:recent.messages.slice(-20).map(m=>({from:m.sender===s.id?'reporter':'stranger',text:m.text}))});}
   s.blocked.add(recent.peer);if(room)leave(s);emit(s,'idle');return json(res,200,{ok:true});
  }
  return json(res,404,{error:'Unknown endpoint.'});
 }
 if(method!=='GET'&&method!=='HEAD')return json(res,405,{error:'Method not allowed.'});const files={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/app.js':'app.js','/admin':'admin.html','/admin.js':'admin.js','/icon.svg':'icon.svg'};const file=files[route];if(!file)return json(res,404,{error:'Not found.'});res.writeHead(200,{'Content-Type':mime[path.extname(file)],'Cache-Control':'no-cache'});if(method==='HEAD')return res.end();fs.createReadStream(path.join(PUBLIC,file)).pipe(res);
 }catch(e){if(!res.headersSent)json(res, e instanceof SyntaxError||['Expected JSON','Invalid body','Body too large'].includes(e.message)?400:500,{error:e instanceof SyntaxError?'Invalid JSON':(['Expected JSON','Invalid body','Body too large'].includes(e.message)?e.message:'Server error. Please try again.')});else res.end();if(!(e instanceof SyntaxError))console.error(e.message);}
});
const cleanup=setInterval(()=>{const now=Date.now();for(const s of sessions.values()){if(s.lastRoom && now-s.lastRoom.at>10*60*1000)delete s.lastRoom;if(s.stream){if(!s.stream.destroyed)s.stream.write(': heartbeat\n\n');}else if(now-s.last>TTL){leave(s);sessions.delete(s.id);}}for(const [k,r] of ipLimits)if(now-r.start>60000)ipLimits.delete(k);for(const [k,t]of bans)if(t<now)bans.delete(k);},15000);cleanup.unref();server.on('close',()=>clearInterval(cleanup));server.listen(PORT,()=>console.log(`MBSTU Strangers listening on ${server.address().port}`));

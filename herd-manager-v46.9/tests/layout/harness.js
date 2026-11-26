const http=require('http'),fs=require('fs'),path=require('path'); const {launch}=require('./launch');
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/json','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
exports.serve=(root)=>new Promise(res=>{const s=http.createServer((q,r)=>{let u=decodeURIComponent(q.url.split('?')[0]); if(u==='/')u='/index.html'; const f=path.join(root,u); fs.readFile(f,(e,d)=>{ if(e){r.writeHead(404);r.end();return;} r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); r.end(d);});}); s.listen(0,()=>res({s,port:s.address().port}));});
const PX='data:image/gif;base64,R0lGODlhAQABAIAAAMmyqAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
exports.makeHerd=(n=50)=>{const names=["Elena's baby girl 3","Elena's baby girl 2","Otto","Arnie","Hamish","Louie","Biscuit & Gravy the Second","Wolfgang Amadeus"];const out=[];for(let i=0;i<n;i++){out.push({id:'p'+i,n:names[i%names.length]+(i>=names.length?' '+i:''),s:i%4===3?'male':'female',species:'guinea-pig',st:'stock',br:'Cali',d:'2026-11-12',de:i%2?'Lemon augoti':'Buff Self',r:'no',dead:false,rehomed:false,litters:[],family:[],weights:[],...(i%2?{photo:PX,photoThumb:PX}:{})});}return out;};
exports.open=async({root,width=390,height=844,pigs,mobile=true,scale=2,extra=null,locations=[],onRequest=null})=>{
  const {s,port}=await exports.serve(root); const b=await launch(); const pg=await b.newPage();
  await pg.setViewport({width,height,deviceScaleFactor:scale,isMobile:mobile,hasTouch:mobile});
  await pg.setRequestInterception(true);
  pg.on('request',rq=>{const u=rq.url(); if(onRequest&&onRequest(rq)) return; if(u.startsWith('http://localhost:'+port)) return rq.continue();
    if(u.startsWith('data:')) return rq.continue();
    if(u.includes('/rest/v1/herd')){ if(rq.method()==='GET') return rq.respond({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:'[]'}); return rq.respond({status:201,headers:{'access-control-allow-origin':'*'},body:''}); }
    if(rq.method()==='OPTIONS') return rq.respond({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'}});
    return rq.abort();});
  const now=Math.floor(Date.now()/1000);
  await pg.evaluateOnNewDocument((herd,sess,locs)=>{try{localStorage.setItem('gp_local_v13',JSON.stringify({pigs:herd,pairings:[],activity:[],snapshots:[],locations:locs}));localStorage.setItem('gp_auth_session_v1',JSON.stringify(sess));}catch(e){}},pigs,{access_token:'a',refresh_token:'r',expires_at:now+3000},locations);
  if(extra) await extra(pg);
  await pg.goto('http://localhost:'+port+'/index.html',{waitUntil:'load'}); await new Promise(r=>setTimeout(r,2600));
  return {pg,b,s,close:async()=>{await b.close();s.close();}};
};

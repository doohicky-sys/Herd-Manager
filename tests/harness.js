const {JSDOM}=require('jsdom'); const fs=require('fs'); const path=require('path');
const ROOT=path.resolve(__dirname,'..');
const ORDER=['00-auth','01-core','02-photos','03-storage','04-family','05-bulk','06-features','12-pairings','13-health','14-locations','15-nails','16-safety','07-dashboard','08-tools','09-render','10-profile','11-app'];
exports.boot=async function({local={}, cloud=null, online=true, session='valid'}={}){
  let html=fs.readFileSync(ROOT+'/index.html','utf8').replace(/<script[\s\S]*?<\/script>/g,'');
  const dom=new JSDOM(html,{url:'http://localhost/',runScripts:'dangerously',pretendToBeVisual:true});
  const w=dom.window;
  w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  w.HTMLCanvasElement.prototype.getContext=()=>null;
  w.scrollTo=()=>{};
  { const fdb=require('fake-indexeddb'); w.indexedDB=new fdb.IDBFactory(); w.IDBKeyRange=fdb.IDBKeyRange; }   // jsdom has no IndexedDB; a fresh one per boot
  const server={row: cloud?{id:1,data:cloud.data,updated_at:cloud.updated_at||'2026-01-01T00:00:00Z',rev:cloud.rev??1}:null, writes:[], refreshes:0, authFail:null};
  for (const [k,v] of Object.entries(local)) w.localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v));
  const now=Math.floor(Date.now()/1000);
  if(session==='valid') w.localStorage.setItem('gp_auth_session_v1',JSON.stringify({access_token:'a',refresh_token:'r',expires_at:now+3000}));
  if(session==='expired') w.localStorage.setItem('gp_auth_session_v1',JSON.stringify({access_token:'a',refresh_token:'r',expires_at:now-10}));
  const resp=(status,obj)=>({ok:status>=200&&status<300,status,text:async()=>obj===null?'':JSON.stringify(obj),json:async()=>obj});
  w.fetch=async(url,opts={})=>{
    if(!online||server.down) throw new TypeError('Failed to fetch');
    if(url.includes('/auth/v1/token')){server.refreshes++; if(server.authFail) return resp(server.authFail,{error:'invalid_grant'}); return resp(200,{access_token:'a2',refresh_token:'r2',expires_in:3600});}
    if(url.includes('/rest/v1/herd')){
      const method=(opts.method||'GET').toUpperCase();
      if(method==='GET') return resp(200, server.row?[ {...server.row} ]:[]);
      const prefer=(opts.headers&&opts.headers.Prefer)||''; const body=JSON.parse(opts.body);
      if(server.beforeWrite){ const hook=server.beforeWrite; server.beforeWrite=null; hook(server); }   // lets a test simulate a partner saving "in between"
      server.writes.push({method,url,prefer,body:JSON.parse(JSON.stringify(body))});
      if(method==='POST'){ const b=Array.isArray(body)?body[0]:body; if(server.row && !/merge-duplicates/.test(prefer)) return resp(409,{message:'duplicate key value violates unique constraint'}); server.row={...(server.row||{}),...b}; return resp(201,null); }
      if(method==='PATCH'){ const m=/rev=eq\.(\d+)/.exec(url); if(!server.row||(m&&server.row.rev!==+m[1])) return resp(200,[]); server.row={...server.row,...body}; return resp(200,[{...server.row}]); }
      return resp(405,{});
    }
    return resp(404,{});
  };
  const add=(code)=>{const sc=w.document.createElement('script'); sc.textContent=code; w.document.body.appendChild(sc);};
  w.addEventListener('error',e=>console.log('PAGE ERROR:',e.message));
  for(const f of ORDER){ add(fs.readFileSync(`${ROOT}/js/${f}.js`,'utf8')); }
  add('window.__s={get pigs(){return pigs},get locations(){return locations},get pairings(){return pairings},set pigs(v){pigs=v},get pending(){return pendingSave}}');
  await new Promise(r=>setTimeout(r,400));
  return {w,server,dom};
};

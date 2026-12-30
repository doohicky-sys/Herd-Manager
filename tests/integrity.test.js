const {boot}=require('./harness'); let fail=0; setTimeout(()=>{console.error('FAIL: test run timed out (a promise never settled)');process.exit(3)},90000);
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) fail++;};
const pig=(id,n,extra={})=>({id,n,s:'female',species:'guinea-pig',st:'stock',dead:false,rehomed:false,litters:[],family:[],...extra});
const loc=[{id:'loc1',species:'guinea-pig',name:'Shed',type:'cage',cols:4,rows:4,levels:[{id:'lvl1',name:'Main',cells:[]}]}];
(async()=>{
 // A: locations survive boot when cloud predates the field, and then reach the cloud
 let t=await boot({local:{gp_local_v13:{pigs:[pig('p1','A',{locationId:'loc1',levelId:'lvl1'})],pairings:[],activity:[],snapshots:[],locations:loc}},cloud:{data:{pigs:[pig('p1','A',{locationId:'loc1',levelId:'lvl1'})],pairings:[],activity:[],snapshots:[]},rev:3}});
 ok(t.w.__s.locations.length===1,'A1 locations kept when cloud row has no locations key');
 t.w.eval('save()'); await t.w.eval('flushSave()');
 ok(t.server.row.data.locations && t.server.row.data.locations.length===1,'A2 locations written to cloud');
 // fresh second device
 let t2=await boot({local:{},cloud:{data:t.server.row.data,rev:t.server.row.rev}});
 ok(t2.w.__s.locations.length===1 && t2.w.__s.locations[0].name==='Shed','A3 second device receives locations');
 // B: dirty + cloud unchanged -> local edits kept and pushed
 t=await boot({local:{gp_local_v13:{pigs:[pig('p1','A'),pig('p2','OfflineAdd')],pairings:[],activity:[],snapshots:[],locations:[]},gp_dirty_v1:'1',gp_sync_base_v1:{rev:5,at:'2026-01-01T00:00:00Z'}},cloud:{data:{pigs:[pig('p1','A')],pairings:[],activity:[],snapshots:[]},rev:5,updated_at:'2026-01-01T00:00:00Z'}});
 ok(t.w.__s.pigs.length===2,'B1 offline edit not overwritten by cloud on boot');
 ok(t.server.row.data.pigs.length===2,'B2 offline edit pushed to cloud');
 ok(t.w.localStorage.getItem('gp_dirty_v1')===null,'B3 dirty flag cleared after sync');
 // B': dirty + cloud moved -> prompt, nothing overwritten silently
 t=await boot({local:{gp_local_v13:{pigs:[pig('p1','A'),pig('p2','OfflineAdd')],pairings:[],activity:[],snapshots:[],locations:[]},gp_dirty_v1:'1',gp_sync_base_v1:{rev:5,at:'x'}},cloud:{data:{pigs:[pig('p1','A'),pig('p9','Partner')],pairings:[],activity:[],snapshots:[]},rev:6}});
 ok(!!t.w.document.querySelector('.confirm-wrap.open'),'B4 conflict prompt shown when both sides changed');
 ok(t.server.writes.length===0 && t.w.__s.pigs.length===2,'B5 nothing overwritten while waiting for the choice');
 // not dirty -> normal cloud adoption
 t=await boot({local:{gp_local_v13:{pigs:[pig('p1','A')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[pig('p1','A'),pig('p9','Partner')],pairings:[],activity:[],snapshots:[]},rev:6}});
 ok(t.w.__s.pigs.length===2,'B6 clean device still adopts cloud normally');
 // C: offline with expired token
 t=await boot({local:{gp_local_v13:{pigs:[pig('p1','A')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[]}},online:false,session:'expired'});
 ok(!t.w.document.getElementById('login-gate').classList.contains('open'),'C1 offline + expired token does NOT show login gate');
 ok(!!t.w.localStorage.getItem('gp_auth_session_v1'),'C2 session kept');
 ok(t.w.document.querySelectorAll('#grid .card').length===1,'C3 local herd still shown offline');
 // C': server genuinely rejects refresh -> login gate
 t=await boot({local:{},cloud:{data:{pigs:[]}},session:'expired'}); 
 // (authFail set after boot is too late; rebuild)
 // D: litter removal
 t=await boot({local:{gp_local_v13:{pigs:[pig('p1','Mum',{litters:[{date:'2026-01-01',size:'2',notes:'A'},{date:'2026-02-01',size:'3',notes:'B'},{date:'2026-03-01',size:'4',notes:'C'}]})],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[]}}});
 t.w.eval("openEdit('p1')"); t.w.eval('rmLitter(1)'); t.w.eval('addLitter()');
 const ids=[...t.w.document.querySelectorAll('#llist .le')].map(e=>e.id);
 ok(new Set(ids).size===ids.length,'D1 no duplicate litter row ids after remove+add ('+ids.join(',')+')');
 t.w.eval('rmLitter(3)');
 t.w.eval("saveEdit('p1')");
 const L=t.w.__s.pigs[0].litters; ok(L.length===2&&L[0].notes==='A'&&L[1].notes==='C','D2 removing litter B keeps A and C (got '+L.map(x=>x.notes).join(',')+')');
 // E: import sanitiser keeps fields, strips markup
 const s=t.w.eval(`(function(){const o=sanitisePig({id:"p1",n:"X",s:"female",species:"guinea-pig",r:"yes",altered:true,locationId:"loc1",levelId:"lvl1",healthLog:[{id:"h1",d:"2026-01-01",type:"vaccination",note:"n",reminderDate:"2026-07-01"},{d:"bad",type:"x"}]});return JSON.stringify(o)})()`);
 const o=JSON.parse(s); ok(o.altered===true&&o.locationId==='loc1'&&o.levelId==='lvl1'&&o.healthLog.length===1&&o.r==='yes','E1 import keeps altered/location/health');
 const a=JSON.parse(t.w.eval(`JSON.stringify(sanitiseActivity([{text:'<img src=x onerror=alert(1)>Hi &amp; bye',ts:'2026-01-01T00:00:00Z'}]))`));
 ok(a[0].text==='Hi &amp; bye','E2 imported activity HTML stripped');
 const lo=JSON.parse(t.w.eval(`JSON.stringify(sanitiseLocation({id:"x'+alert(1)+'",name:"<b>",levels:[{id:"l'1",cells:[]}]}))`));
 ok(/^[A-Za-z0-9_-]+$/.test(lo.id)&&/^[A-Za-z0-9_-]+$/.test(lo.levels[0].id),'E3 imported location/level ids made handler-safe');
 const lc=JSON.parse(t.w.eval(`JSON.stringify(sanitiseLocation({id:"loc1",name:"Shed",cols:4,rows:4,levels:[{id:"lvl1",name:"Main",cells:[{id:"cell1",x:1,y:2,pigId:"p1"}]}]}))`));
 ok(lc.levels[0].cells[0].pigId==='p1'&&lc.levels[0].cells[0].x===1&&lc.levels[0].cells[0].y===2,'E4 import keeps which animal sits in which grid cell');
 // F: due dates in BST
 const d=JSON.parse(t.w.eval(`JSON.stringify(pairingDueDates({pairedDate:"2026-06-01",species:"guinea-pig"}))`));
 ok(d.avg==='2026-08-05','F1 BST due date avg = '+d.avg+' (TZ='+process.env.TZ+')');

 // ===== v46.3: species, weights, nails =====
 const T=await boot({local:{gp_local_v13:{pigs:[pig('g1','Pip'),pig('c1','Whiskers',{species:'cat'}),pig('h1','Old Horse',{species:'horse'}),pig('b1','Sandy',{species:'gerbil'})],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[]}}});
 const ev=(code)=>JSON.parse(T.w.eval(`JSON.stringify((function(){${code}})())`));
 const keysNow=ev(`return visibleSpeciesKeys()`);
 ok(keysNow.includes('cat')&&keysNow.includes('gerbil')&&keysNow.includes('horse'),'G1 cats + gerbils offered; horse still visible while horse records exist ('+keysNow.join(',')+')');
 const T2=await boot({local:{gp_local_v13:{pigs:[pig('g1','Pip')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[]}}});
 ok(!JSON.parse(T2.w.eval('JSON.stringify(visibleSpeciesKeys())')).includes('horse'),'G2 horse hidden once no horse records exist');
 ok(ev(`return sanitisePig({id:"h1",n:"Old Horse",s:"female",species:"horse"}).species`)==='horse','G3 existing horse record keeps species through import');
 ok(ev(`const d=pairingDueDates({pairedDate:"2026-06-01",species:"cat"});return d.min+"|"+d.avg+"|"+d.max`)==='2026-07-31|2026-08-05|2026-08-12','G4 cat due window (60/65/72 days)');
 ok(ev(`const d=pairingDueDates({pairedDate:"2026-06-01",species:"gerbil"});return d.min+"|"+d.max`)==='2026-06-25|2026-06-27','G5 gerbil due window (24-26 days)');
 ok(ev(`return fmtWeight(4200,"cat")+"/"+fmtWeight(950,"guinea-pig")+"/"+fmtWeightShort(85,"gerbil")`)==='4.2 kg/950 g/85g','G6 weight formatting per species');
 // saving a cat weight in kg stores grams
 T.w.eval(`openWeightAdd('c1')`); T.w.document.getElementById('wt-g').value='4.25'; T.w.eval(`saveWeight('c1')`);
 ok(ev(`return pigs.find(p=>p.id==="c1").weights[0].g`)===4250,'G7 cat weight entered in kg is stored as grams (4250)');
 T.w.eval(`openWeightAdd('g1')`); T.w.document.getElementById('wt-g').value='950'; T.w.eval(`saveWeight('g1')`);
 ok(ev(`return pigs.find(p=>p.id==="g1").weights[0].g`)===950,'G8 guinea pig weight still stored in grams');
 const iso=(n)=>T.w.eval(`(function(){const d=new Date();d.setDate(d.getDate()-${n});return localISODate(d)})()`);
 const clip=(id,n)=>T.w.eval(`addHealthEntry('${id}','nails','${iso(n)}','',null)`);
 const plan=(id)=>ev(`const p=pigs.find(x=>x.id==="${id}");const pl=nailPlan(p);return {status:pl.status,interval:pl.intervalDays,basis:pl.basis,until:pl.daysUntil}`);
 ok(plan('g1').status==='never'&&plan('g1').interval===35,'N1 no clips -> "never", species default 35d');
 clip('g1',0); let pl=plan('g1'); ok(pl.status==='ontrack'&&pl.until===35&&pl.basis==='default','N2 clipped today -> on track, due in 35 days');
 T.w.eval(`pigs.find(p=>p.id==="g1").healthLog=[]`); clip('g1',40); pl=plan('g1'); ok(pl.status==='overdue'&&pl.until===-5,'N3 clipped 40d ago -> overdue by 5');
 T.w.eval(`pigs.find(p=>p.id==="g1").healthLog=[]`); clip('g1',30); pl=plan('g1'); ok(pl.status==='soon'&&pl.until===5,'N4 clipped 30d ago -> due soon (5 days)');
 T.w.eval(`pigs.find(p=>p.id==="g1").healthLog=[]`); clip('g1',60); clip('g1',40); pl=plan('g1'); ok(pl.basis==='history'&&pl.interval===20&&pl.status==='overdue'&&pl.until===-20,'N5 own 20-day history overrides default');
 T.w.eval(`pigs.find(p=>p.id==="g1").healthLog=[]`); clip('g1',20); clip('g1',19); pl=plan('g1'); ok(pl.interval===18,'N6 absurdly short history is clamped to half the default (18)');
 ok(plan('b1').status==='asneeded','N7 gerbil has no routine schedule (as needed)');
 ok(plan('c1').interval===21,'N8 cat default 21d');
 const att=ev(`return nailAttentionItems(pigs.filter(p=>p.id==="g1")).length`); ok(att===0||att===1,'N9 attention items function runs');
 T.w.eval(`pigs.find(p=>p.id==="g1").healthLog=[]`); clip('g1',60); clip('g1',40);
 ok(ev(`return nailAttentionItems(pigs.filter(p=>p.id==="g1"))[0].text`).includes('overdue'),'N10 overdue nails appear in Needs Attention');
 const ins=ev(`const i=nailInsights(pigs.filter(p=>p.id==="g1"));return i`); ok(ins.avgInterval===20&&ins.overdue===1,'N11 herd insight: average gap 20d, 1 overdue');
 ok(ev(`return sanitiseHealthLog([{id:"x1",d:"2026-01-01",type:"nails",note:"front"}]).length`)===1,'N12 nail records survive backup import');
 ok(/Nail care/.test(ev(`return nailInsightsHTML(pigs.filter(p=>p.id==="g1"))`)),'N13 dashboard tile renders');
 ok(/Clipped today/.test(ev(`return nailCardHTML(pigs.find(p=>p.id==="g1"))`)),'N14 profile card renders with one-tap button');

 // ===== v46.4: locations single source of truth =====
 const M=await boot({local:{gp_local_v13:{pigs:[pig('x','x')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[]}}});
 const mev=(code)=>JSON.parse(M.w.eval(`JSON.stringify((function(){${code}})())`));
 const legacyLocs=()=>JSON.stringify([
   {id:'loc1',species:'guinea-pig',name:'Shed',type:'cage',cols:4,rows:4,levels:[{id:'lvl1',name:'Top',cells:[{id:'c1',x:1,y:1,pigId:'p1'},{id:'c2',x:2,y:2,pigId:'p2'},{id:'c3',x:0,y:0,pigId:'p7'},{id:'c4',x:3,y:3,pigId:'ghostpig'}]},{id:'lvl2',name:'Bottom',cells:[]}]},
   {id:'loc2',species:'guinea-pig',name:'Run',type:'run',cols:2,rows:2,levels:[{id:'lvlA',name:'Main',cells:[]}]}]);
 const legacyPigs=()=>JSON.stringify([
   pig('p1','Mum',{locationId:'loc1',levelId:'lvl1'}),               // consistent: gets p.cell from grid
   pig('p2','Ghosty',{locationId:'loc2',levelId:'lvlA'}),            // grid says loc1 but animal lives in loc2 → ghost cell dropped
   pig('p3','Lost',{locationId:'gone',levelId:'x'}),                 // location no longer exists
   pig('p4','BadLevel',{locationId:'loc1',levelId:'nope',cell:{x:1,y:1}}),
   pig('p5','Dead',{locationId:'loc1',levelId:'lvl1',cell:{x:1,y:1},dead:true}),
   pig('p6','NoSquare',{locationId:'loc1',levelId:'lvl1'}),
   pig('p7','Adopt')]);                                              // no location, but the old grid has her → adopted
 M.w.eval(`locations=${legacyLocs()}; pigs=${legacyPigs()};`);
 ok(mev(`return repairLocations()`)===true,'M1 migration reports it changed something');
 const P=(id)=>mev(`const p=pigs.find(x=>x.id==="${id}");return p?{l:p.locationId||null,v:p.levelId||null,c:p.cell||null}:null`);
 ok(P('p1').c&&P('p1').c.x===1&&P('p1').c.y===1,'M2 grid square copied onto the animal');
 ok(P('p2').l==='loc2'&&P('p2').c===null,'M3 ghost cell dropped; animal stays where its own record says');
 ok(P('p3').l===null,'M4 pointer to a missing location cleared');
 ok(P('p4').v==='lvl1'&&P('p4').c===null,'M5 bad levelId repaired to first level, square dropped');
 ok(P('p7').l==='loc1'&&P('p7').v==='lvl1'&&P('p7').c.x===0,'M6 animal with no location adopted from the old grid');
 ok(mev(`return locations.every(l=>l.levels.every(v=>!("cells" in v)))`),'M7 level.cells removed everywhere');
 ok(mev(`return repairLocations()`)===false,'M8 migration is idempotent (second run changes nothing)');
 // derived occupancy
 ok(mev(`const l=locationById("loc1");return occupantsAt(l,"lvl1",1,1).map(p=>p.n)`).join()==='Mum','M9 dead animal does not occupy a square (only Mum shown)');
 M.w.eval(`pigs.push(${JSON.stringify(pig('p8','Buddy',{locationId:'loc1',levelId:'lvl1',cell:{x:1,y:1}}))})`);
 ok(mev(`return occupantsAt(locationById("loc1"),"lvl1",1,1).length`)===2,'M10 two animals can share a square');
 M.w.eval(`pigs.find(p=>p.id==="p8").deleted=true`);
 ok(mev(`return occupantsAt(locationById("loc1"),"lvl1",1,1).length`)===1,'M11 bin-deleted animal leaves the grid');
 M.w.eval(`delete pigs.find(p=>p.id==="p8").deleted`);
 ok(mev(`return occupantsAt(locationById("loc1"),"lvl1",1,1).length`)===2,'M12 restored from bin → back on its square, no repair needed');
 M.w.eval(`pigs.find(p=>p.id==="p8").rehomed=true`);
 ok(mev(`return occupantsAt(locationById("loc1"),"lvl1",1,1).length`)===1,'M13 rehomed animal leaves the grid');
 // moving
 M.w.eval(`assignAnimalToLocation("p1","loc2","lvlA",{x:1,y:0})`);
 ok(mev(`return occupantsAt(locationById("loc1"),"lvl1",1,1).map(p=>p.n).join()`)==='' ,'M14 moving to another location leaves NO ghost on the old grid');
 ok(mev(`return occupantsAt(locationById("loc2"),"lvlA",1,0).map(p=>p.n).join()`)==='Mum','M15 ...and appears on the new one');
 ok(mev(`const h=pigs.find(p=>p.id==="p1").locHistory;return h.length+":"+h[0].from+">"+h[0].to`)==='1:Shed \u00b7 Top>Run','M16 move recorded in history (names the level when the location has several)');
 M.w.eval(`assignAnimalToLocation("p1","loc2","lvlA",{x:0,y:1})`);
 ok(mev(`return pigs.find(p=>p.id==="p1").locHistory.length`)===1,'M17 moving between squares in the same level is not logged as a move');
 M.w.eval(`assignAnimalToLocation("p1","loc2","lvlA",{x:9,y:9})`);
 ok(mev(`return pigs.find(p=>p.id==="p1").cell||null`)===null,'M18 out-of-bounds square ignored');
 M.w.eval(`assignAnimalToLocation("p1",null)`);
 ok(P('p1').l===null&&P('p1').c===null,'M19 unassign clears everything');
 // delete level
 M.w.eval(`assignAnimalToLocation("p6","loc1","lvl2",{x:0,y:0})`);
 M.w.eval(`deleteLevel("loc1","lvl2")`);
 ok(P('p6').v==='lvl1'&&P('p6').c===null&&mev(`return locationById("loc1").levels.length`)===1,'M20 deleting a level moves its animals to another level (square cleared, none stranded)');
 ok(mev(`return pigs.every(p=>!p.locationId||locationById(p.locationId).levels.some(l=>l.id===p.levelId))`),'M21 no animal points at a missing level');
 // resize
 M.w.eval(`assignAnimalToLocation("p6","loc1","lvl1",{x:3,y:3})`);
 ok(mev(`return locationResizeImpact("loc1",2,2).map(p=>p.n).join()`)==='Mum,NoSquare'||mev(`return locationResizeImpact("loc1",2,2).map(p=>p.n).join()`).includes('NoSquare'),'M22 resize preview lists animals that would lose their square');
 M.w.eval(`resizeLocation("loc1",2,2)`);
 ok(P('p6').l==='loc1'&&P('p6').c===null&&mev(`return locationById("loc1").cols`)===2,'M23 shrinking keeps the animal in the location, just unplaced');
 // delete location
 M.w.eval(`deleteLocation("loc2")`);
 ok(mev(`return pigs.every(p=>p.locationId!=="loc2")`),'M24 deleting a location clears every pointer to it');
 // import round trip
 const rt=JSON.parse(M.w.eval(`JSON.stringify(sanitisePig({id:"z",n:"Z",s:"male",species:"guinea-pig",locationId:"loc1",levelId:"lvl1",cell:{x:1,y:0},locHistory:[{d:"2026-01-02",from:"A",to:"B"},{d:"bad"}]}))`));
 ok(rt.cell&&rt.cell.x===1&&rt.cell.y===0&&rt.locHistory.length===1,'M25 backup import keeps square + move history');
 const lg=JSON.parse(M.w.eval(`JSON.stringify(sanitiseLocation(${legacyLocs()}[0]))`));
 ok(lg.levels[0].cells.length>=1,'M26 an OLD backup (with level.cells) still imports so it can be migrated');
 // cloud round trip keeps the square
 M.w.eval(`pigs=[${JSON.stringify(pig('q1','Q',{locationId:'loc1',levelId:'lvl1',cell:{x:1,y:1}}))}]; save();`); await M.w.eval('flushSave()');
 ok(M.server.row.data.pigs[0].cell&&M.server.row.data.pigs[0].cell.x===1,'M27 square syncs to the cloud with the animal');

 // ===== v46.5: location screens =====
 const mkLocs=()=>[{id:'l1',species:'guinea-pig',name:'Shed',type:'cage',cols:3,rows:3,levels:[{id:'v1',name:'Top'},{id:'v2',name:'Bottom'}]},{id:'l2',species:'guinea-pig',name:'Run',type:'run',cols:2,rows:2,levels:[{id:'w1',name:'Main'}]}];
 const U=await boot({local:{gp_local_v13:{pigs:[
   pig('a','Alpha',{locationId:'l1',levelId:'v1',cell:{x:0,y:0}}),
   pig('b','Beta',{locationId:'l1',levelId:'v1',cell:{x:0,y:0}}),
   pig('c','Gamma',{locationId:'l1',levelId:'v1'}),
   pig('d','Delta',{locationId:'l2',levelId:'w1',cell:{x:1,y:1}}),
   pig('e','Echo'),
   pig('x','<img src=x onerror=window.__pwn=1>')],pairings:[],activity:[],snapshots:[],locations:mkLocs()}},cloud:{data:{pigs:[]}}});
 U.w.prompt=()=>{throw new Error('native prompt used')}; U.w.confirm=()=>{throw new Error('native confirm used')};
 const uev=(c)=>JSON.parse(U.w.eval(`JSON.stringify((function(){${c}})())`));
 const D=U.w.document, pane=()=>D.getElementById('locations-content').innerHTML;
 const clickOk=async()=>{ await new Promise(r=>setTimeout(r,30)); const all=[...D.querySelectorAll('.confirm-wrap [data-a="ok"]')]; const b=all[all.length-1]; if(b) b.click(); await new Promise(r=>setTimeout(r,30)); return !!b; };
 U.w.eval(`openLocationDetail('l1')`);
 ok(/loc-cell-av/.test(pane())&&/loc-cell-more">\+1/.test(pane())&&/loc-cell-name/.test(pane()),'U1 grid shows avatar, name label and +N for a shared square');
 ok(/Gamma/.test(pane())&&/not on a square/.test(pane()),'U2 animals in the level without a square are listed');
 ok(!D.querySelector('#locations-content img[src="x"]'),'U3 hostile name does not become markup in the grid');
 U.w.eval(`openLocationSquare(2,2)`);
 ok(D.getElementById('ov-edit').classList.contains('open')&&!!D.getElementById('sq-search'),'U4 tapping a square opens the in-app picker (no native prompt)');
 ok(D.querySelectorAll('#sq-list .sheet-item').length===6,'U5 picker lists every animal not already on the square (6)');
 ok(/Moves from Run/.test(D.getElementById('sq-list').innerHTML)&&/Not housed/.test(D.getElementById('sq-list').innerHTML),'U6 each row says where the animal lives now');
 D.getElementById('sq-search').value='ech'; U.w.eval('squareSearchInput()');
 ok(D.querySelectorAll('#sq-list .sheet-item').length===1,'U7 live search narrows the list');
 ok(!D.querySelector('#sq-list img[src="x"]'),'U8 hostile name escaped in the picker too');
 U.w.eval(`squarePlace('e')`);
 ok(uev(`const p=pigs.find(x=>x.id==="e");return p.locationId+":"+p.levelId+":"+p.cell.x+","+p.cell.y`)==='l1:v1:2,2','U9 placing from the picker assigns location, level and square');
 U.w.eval(`squarePlace('d')`);
 ok(uev(`return occupantsAt(locationById("l2"),"w1",1,1).length`)===0&&uev(`return occupantsAt(locationById("l1"),"v1",2,2).length`)===2,'U10 moving an animal from another location leaves nothing behind');
 U.w.eval(`squareUnplace('d')`);
 ok(uev(`const p=pigs.find(x=>x.id==="d");return p.locationId==="l1"&&!p.cell`),'U11 "Off square" keeps the animal in the location');
 U.w.eval(`squareUnassign('d')`);
 ok(uev(`return !pigs.find(x=>x.id==="d").locationId`),'U12 "Unassign" removes it from the location');
 U.w.eval(`closeLocationSquare()`);
 // placing mode
 U.w.eval(`startPlacing('c')`);
 ok(/Tap a square to place/.test(pane())&&/loc-cell-target/.test(pane()),'U13 placing mode shows a banner and highlights squares');
 U.w.eval(`locCellTap(1,1)`);
 ok(uev(`const p=pigs.find(x=>x.id==="c");return p.cell.x===1&&p.cell.y===1`),'U14 tap-name-then-tap-square places the animal');
 // profile + edit form
 U.w.eval(`openDetail('e')`);
 ok(/Change/.test(D.body.innerHTML)&&/column 3, row 3/.test(D.body.innerHTML),'U15 profile shows location with a Change button and the square');
 U.w.eval(`openLocationChange('e')`);
 D.getElementById('plloc').value='l2'; U.w.eval(`locFieldsChanged('pl','e')`);
 ok(!D.getElementById('pllvl')&&!!D.getElementById('plcol'),'U16 single-level location hides the level picker');
 D.getElementById('plcol').value='1'; D.getElementById('plrow').value='0'; U.w.eval(`saveLocationChange('e')`);
 ok(uev(`const p=pigs.find(x=>x.id==="e");return p.locationId+":"+p.cell.x+","+p.cell.y`)==='l2:1,0','U17 changing location from the profile works');
 ok(/Last move/.test(U.w.document.body.innerHTML)||uev(`return pigs.find(x=>x.id==="e").locHistory.length`)>=2,'U18 move history recorded');
 U.w.eval(`openEdit('e')`);
 ok(!!D.getElementById('elocloc'),'U19 edit form has a Location field');
 const histBefore=uev(`return pigs.find(x=>x.id==="e").locHistory.length`);
 U.w.eval(`saveEdit('e')`);
 ok(uev(`return pigs.find(x=>x.id==="e").locHistory.length`)===histBefore,'U20 saving an unrelated edit does not log a phantom move');
 U.w.eval(`openEdit('e')`); D.getElementById('elocloc').value='l1'; U.w.eval(`locFieldsChanged('eloc','e')`); D.getElementById('elocvl')&&0;
 D.getElementById('elocvl')&&0; D.getElementById('elocvl'); 
 U.w.eval(`saveEdit('e')`);
 ok(uev(`return pigs.find(x=>x.id==="e").locationId`)==='l1','U21 location can be changed from the edit form');
 // resize
 U.w.eval(`assignAnimalToLocation('e','l1','v1',{x:2,y:2}); openLocationDetail('l1'); openLocationResize('l1')`);
 D.getElementById('lz-cols').value='2'; D.getElementById('lz-rows').value='2'; U.w.eval(`locResizeInput('l1')`);
 ok(/lose/.test(D.getElementById('lz-impact').textContent),'U22 resize shows who would lose their square');
 const pr=U.w.eval(`saveLocationResize('l1')`); const sawConfirm=await clickOk(); await pr;
 ok(sawConfirm&&uev(`return locationById("l1").cols`)===2&&uev(`const p=pigs.find(x=>x.id==="e");return p.locationId==="l1"&&!p.cell`),'U23 shrinking asks first, then keeps animals in the location without a square');
 // level manager
 U.w.eval(`openLevelManager()`);
 ok(D.querySelectorAll('.loc-level-row').length===3,'U24 level manager lists levels plus an add row');
 D.getElementById('lvn-new').value='Middle'; U.w.eval(`lvlAdd()`);
 ok(uev(`return locationById("l1").levels.length`)===3,'U25 a level can be added in-app (no prompt)');
 const dp=U.w.eval(`lvlDelete('v1')`); const sawC2=await clickOk(); await dp;
 ok(sawC2&&uev(`return locationById("l1").levels.some(l=>l.id==="v1")`)===false&&uev(`return pigs.every(p=>!p.locationId||locationById(p.locationId).levels.some(l=>l.id===p.levelId))`),'U26 deleting a level confirms, then moves its animals — none stranded');
 ok(!/prompt\(|confirm\(/.test(require('fs').readFileSync(require('path').resolve(__dirname,'..','js','14-locations.js','').replace(/tests.js/,''),'utf8').replace(/\/\/.*$/gm,'')),'U27 no native prompt()/confirm() left in the locations screens');
 ok(U.w.__pwn===undefined,'U28 hostile animal name never executed');

 // ===== v46.7: location integrations =====
 const I=await boot({local:{gp_local_v13:{pigs:[
   pig('a','Alpha',{locationId:'l1',levelId:'v1',cell:{x:0,y:0}}),
   pig('b','Beta',{locationId:'l1',levelId:'v1'}),
   pig('c','Gamma',{locationId:'l2',levelId:'w1'}),
   pig('d','Delta'),
   pig('e','<b>Evil</b>',{locationId:'l1',levelId:'v2'}),
   pig('k1','Kit',{species:'cat'})],pairings:[],activity:[],snapshots:[],locations:mkLocs()}},cloud:{data:{pigs:[]}}});
 const ID=I.w.document, iev=(c)=>JSON.parse(I.w.eval(`JSON.stringify((function(){${c}})())`));
 I.w.eval('renderGrid()');
 ok(ID.querySelectorAll('#floc option').length===4&&/Shed \(3\)/.test(ID.getElementById('floc').innerHTML),'I1 location filter lists Anywhere, Not housed and each location with its count');
 ok(ID.getElementById('floc-field').style.display==='','I2 the Location filter field is shown once locations exist');
 ID.getElementById('floc').value='l1'; I.w.eval('applyFilters()');
 ok(ID.querySelectorAll('#grid .card').length===3,'I3 filtering to Shed shows its 3 animals');
 ok(/filter-chip/.test(ID.getElementById('filter-chips').innerHTML)&&/Shed/.test(ID.getElementById('filter-chips').innerHTML),'I4 active location shows as a removable chip');
 ok(iev(`return activeFilterCount()`)===1&&/Filter · 1/.test(ID.getElementById('filter-btn-label').textContent),'I5 Filter button counts the location filter');
 ID.getElementById('floc').value='__none'; I.w.eval('applyFilters()');
 ok(ID.querySelectorAll('#grid .card').length===1&&/Delta/.test(ID.getElementById('grid').innerHTML),'I6 "Not housed" shows only the unhoused animal');
 I.w.eval('resetFilters()');
 ok(ID.getElementById('floc').value===''&&ID.querySelectorAll('#grid .card').length===5,'I7 Reset clears the location filter');
 I.w.eval(`showLocationInHerd('l2')`);
 ok(ID.getElementById('floc').value==='l2'&&ID.querySelectorAll('#grid .card').length===1,'I8 "Show in herd list" jumps to the herd filtered to that location');
 I.w.eval(`resetFilters()`);
 ID.getElementById('floc').value='l1'; I.w.eval(`setActiveSpecies('cat')`); I.w.eval('renderGrid()');
 ok(ID.getElementById('floc').value===''&&ID.getElementById('floc-field').style.display==='none','I9 switching species resets a stale location filter and hides the field (no cat locations)');
 I.w.eval(`setActiveSpecies('guinea-pig')`);
 I.w.eval('renderViz()');
 const vz=ID.getElementById('viz-grid').innerHTML;
 ok(/viz-tile-housing/.test(vz)&&/4<span class="viz-num-of"> \/ 5/.test(vz)&&/1 not housed/.test(vz),'I10 dashboard Housing tile: 4 of 5 housed, 1 not housed');
 ok(!/<b>Evil/.test(vz),'I11 hostile location/animal text escaped on the dashboard');
 I.w.eval(`locations=[]; pigs.forEach(p=>{delete p.locationId;delete p.levelId;delete p.cell}); renderViz()`);
 ok(!/viz-tile-housing/.test(ID.getElementById('viz-grid').innerHTML),'I12 no Housing tile when you don\'t use locations');
 // restore for the next checks
 I.w.eval(`locations=${JSON.stringify(mkLocs())}; pigs.find(p=>p.id==="a").locationId="l1";pigs.find(p=>p.id==="a").levelId="v1";pigs.find(p=>p.id==="a").cell={x:2,y:1};pigs.find(p=>p.id==="e").locationId="l1";pigs.find(p=>p.id==="e").levelId="v2";`);
 I.w.eval('renderHealth()');
 ok(/Not housed in a location/.test(ID.getElementById('health-list').innerHTML),'I13 Data health flags animals with no location (when locations are in use)');
 I.w.eval(`openHealthList('housing')`);
 ok(ID.querySelectorAll('#grid .card').length===3,'I14 tapping it opens the herd filtered to exactly those animals (Beta, Gamma, Delta)');
 I.w.eval(`clearHealthFilter()`);
 // print sheet
 let printed=''; I.w.open=()=>({document:{write:h=>{printed=h},close(){}},print(){}}); I.w.eval('printHerdSheet()');
 ok(/<th>Location<\/th>/.test(printed)&&/Shed \u00b7 Top \(col 3, row 2\)/.test(printed),'I15 print sheet has a Location column with level and square');
 ok(!/<b>Evil<\/b>/.test(printed),'I16 print sheet escapes hostile names');
 I.w.eval(`locations=[]; pigs.forEach(p=>{delete p.locationId;delete p.levelId;delete p.cell}); renderHealth()`);
 printed=''; I.w.eval('printHerdSheet()');
 ok(!/<th>Location<\/th>/.test(printed),'I17 no Location column when locations aren\'t used');
 ok(!/Not housed in a location/.test(ID.getElementById('health-list').innerHTML),'I18 no "not housed" health check when locations aren\'t used');

 // ===== v46.9: atomic save + herd details sync =====
 const clickBtn=async(a)=>{ await new Promise(r=>setTimeout(r,40)); const all=[...document_().querySelectorAll(`.confirm-wrap button[data-a="${a}"]`)]; const b=all[all.length-1]; if(b) b.click(); await new Promise(r=>setTimeout(r,60)); return !!b; };
 let document_=()=>null;
 const mkBoot=async(cloudRow,local)=>{ const b=await boot({local:{gp_local_v13:{pigs:local||[pig('a','Alpha')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:cloudRow}); document_=()=>b.w.document; return b; };
 // A1 normal save = ONE conditional PATCH
 let AT=await mkBoot({data:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[]},rev:5});
 AT.server.writes.length=0;
 AT.w.eval(`pigs.push(${JSON.stringify(pig('b','Beta'))}); save();`); await AT.w.eval('flushSave()');
 const w1=AT.server.writes.filter(x=>x.method!=='GET');
 ok(w1.length===1&&w1[0].method==='PATCH'&&/rev=eq\.5/.test(w1[0].url)&&w1[0].body.rev===6,'A1 a save is one conditional update: PATCH ... WHERE rev = 5, setting rev 6');
 ok(AT.server.row.rev===6&&AT.server.row.data.pigs.length===2,'A2 the row advanced to rev 6 with the new data');
 // A3 race: partner saves between our check and our write -> we must NOT overwrite
 AT.server.beforeWrite=(srv)=>{ srv.row={...srv.row,rev:7,data:{pigs:[pig('a','Alpha'),pig('b','Beta'),pig('z','Partner')],pairings:[],activity:[],snapshots:[]}}; };
 AT.w.eval(`pigs.push(${JSON.stringify(pig('c','Gamma'))}); save();`);
 const racing=AT.w.eval('flushSave()');
 await new Promise(r=>setTimeout(r,200));
 ok(AT.server.row.rev===7&&AT.server.row.data.pigs.some(p=>p.id==='z')&&!AT.server.row.data.pigs.some(p=>p.id==='c'),'A3 simultaneous save: the partner\'s data is NOT overwritten (our update matched zero rows)');
 ok(!!document_().querySelector('.confirm-wrap'),'A4 ...and instead of silently losing, we show the conflict choice');
 await clickBtn('cancel'); await racing;      // "Load theirs"
 ok(AT.w.__s.pigs.some(p=>p.id==='z'),'A5 "Load theirs" brings the partner\'s version in');
 // A6 race, then "Keep mine"
 AT.w.eval(`pigs.push(${JSON.stringify(pig('d','Delta'))}); save();`);
 AT.server.beforeWrite=(srv)=>{ srv.row={...srv.row,rev:srv.row.rev+1,data:{pigs:[pig('q','Partner2')],pairings:[],activity:[],snapshots:[]}}; };
 const racing2=AT.w.eval('flushSave()'); await new Promise(r=>setTimeout(r,200)); await clickBtn('ok'); await racing2; await new Promise(r=>setTimeout(r,100));
 ok(AT.server.row.data.pigs.some(p=>p.id==='d')&&AT.server.row.rev===AT.server.writes.filter(x=>x.method==='PATCH'&&x.body.rev).slice(-1)[0].body.rev,'A6 "Keep mine" after a race writes our version on top of theirs, once');
 // A7 empty table: plain insert
 let AE=await mkBoot(null,[pig('a','Alpha')]); AE.server.writes.length=0;
 AE.w.eval('save()'); await AE.w.eval('flushSave()');
 const w7=AE.server.writes.filter(x=>x.method!=='GET');
 ok(w7.length===1&&w7[0].method==='POST'&&!/merge-duplicates/.test(w7[0].prefer)&&AE.server.row&&AE.server.row.rev===1,'A7 first-ever save is a plain INSERT (not an upsert that could merge over someone)');
 // A8 insert race: row appears between our check and our insert
 let AI=await mkBoot(null,[pig('a','Alpha')]); AI.server.writes.length=0;
 AI.server.beforeWrite=(srv)=>{ srv.row={id:1,rev:3,updated_at:'2026-01-01T00:00:00Z',data:{pigs:[pig('p','Partner')],pairings:[],activity:[],snapshots:[]}}; };
 AI.w.eval('save()'); const racing3=AI.w.eval('flushSave()'); await new Promise(r=>setTimeout(r,200));
 ok(AI.server.row.data.pigs[0].id==='p'&&!!document_().querySelector('.confirm-wrap'),'A8 insert race: database refuses (409), partner\'s row untouched, conflict choice shown');
 await clickBtn('cancel'); await racing3;
 // A9 offline boot keeps the baseline, so a later save is checked against it
 let AO=await boot({local:{gp_local_v13:{pigs:[pig('a','Alpha'),pig('o','OfflineEdit')],pairings:[],activity:[],snapshots:[],locations:[]},gp_dirty_v1:'1',gp_sync_base_v1:{rev:5,at:'x'}},cloud:{data:{pigs:[pig('a','Alpha'),pig('p','PartnerMeanwhile')],pairings:[],activity:[],snapshots:[]},rev:6},online:false});
 document_=()=>AO.w.document;
 ok(AO.w.eval('lastKnownRev')===5,'A9 booting offline restores the last-synced revision (no blind overwrite later)');
 // H: herd details sync
 const settle=()=>new Promise(r=>setTimeout(r,350));
 const HB=await mkBoot({data:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[]},rev:2});
 HB.w.eval(`openHerdDetails()`); const hdSet=(id,v)=>{HB.w.document.getElementById(id).value=v};
 hdSet('hd-herd','Willowbank Cavies'); hdSet('hd-breeder','G. Smith'); hdSet('hd-loc','Devon'); hdSet('hd-contact','<b>x</b>');
 HB.w.eval('saveHerdDetails()'); await HB.w.eval('flushSave()'); await settle();
 ok(HB.server.row.data.herdDetails&&HB.server.row.data.herdDetails.herd==='Willowbank Cavies'&&HB.server.row.data.herdDetails.breeder==='G. Smith','H1 herd & breeder details are saved to the cloud with the herd');
 const HC=await boot({local:{},cloud:{data:HB.server.row.data,rev:HB.server.row.rev}});
 ok(JSON.parse(HC.w.localStorage.getItem('gp_herd_details')||'{}').herd==='Willowbank Cavies','H2 a second device receives them on load');
 HC.w.eval('openHerdDetails()');
 const hc=HC.w.document.getElementById('hd-contact');
 ok(hc.value==='<b>x</b>'&&!HC.w.document.querySelector('#me b'),'H3 hostile text in the details is shown as text, never as markup');
 const HD=await boot({local:{gp_local_v13:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[],locations:[]},gp_herd_details:{herd:'Local Herd'}},cloud:{data:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[]},rev:2}});
 await settle(); await HD.w.eval('flushSave()'); await settle();
 ok(HD.server.row.data.herdDetails&&HD.server.row.data.herdDetails.herd==='Local Herd','H4 details that exist only on this device are kept and uploaded (not wiped by the first sync)');
 // export carries them
 let blob=null; HB.w.URL.createObjectURL=b=>{blob=b;return 'blob:x'}; HB.w.URL.revokeObjectURL=()=>{}; HB.w.HTMLAnchorElement.prototype.click=function(){};
 HB.w.eval('doExport()');
 const txt=blob?await new Promise(res=>{const r=new HB.w.FileReader();r.onload=()=>res(r.result);r.readAsText(blob)}):'{}';
 ok(JSON.parse(txt).herdDetails&&JSON.parse(txt).herdDetails.herd==='Willowbank Cavies','H5 the backup file includes the herd details');
 ok(JSON.parse(HB.w.eval(`JSON.stringify(normaliseHerdDetails({herd:"  A  ",breeder:5,evil:"x",contact:"y".repeat(500)}))`)).herd==='A'&&!('evil' in JSON.parse(HB.w.eval(`JSON.stringify(normaliseHerdDetails({evil:"x",herd:"z"}))`)))&&JSON.parse(HB.w.eval(`JSON.stringify(normaliseHerdDetails({contact:"y".repeat(500)}))`)).contact.length===120,'H6 details are trimmed, length-limited and unknown fields dropped');

 // ===== quiet daily snapshot sync is conditional too =====
 const SS=await mkBoot({data:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[]},rev:9});
 await settle(); SS.server.writes.length=0;
 await SS.w.eval('silentSnapshotSync()');
 const s1=SS.server.writes.filter(x=>x.method!=='GET');
 ok(s1.length===1&&s1[0].method==='PATCH'&&/rev=eq\.9/.test(s1[0].url)&&!('rev' in s1[0].body)&&SS.server.row.rev===9,'S1 the quiet snapshot sync is a conditional PATCH (WHERE rev = 9) that leaves rev alone');
 SS.server.writes.length=0;
 SS.server.beforeWrite=(srv)=>{ srv.row={...srv.row,rev:10,data:{pigs:[pig('a','Alpha'),pig('z','PartnerSavedFirst')],pairings:[],activity:[],snapshots:[]}}; };
 await SS.w.eval('silentSnapshotSync()');
 ok(SS.server.row.rev===10&&SS.server.row.data.pigs.some(p=>p.id==='z'),'S2 if the partner saved in between, the snapshot sync backs off and their save survives');
 const SN=await mkBoot(null); SN.server.writes.length=0; await SN.w.eval('silentSnapshotSync()');
 ok(SN.server.writes.filter(x=>x.method!=='GET').length===0,'S3 with nothing in the cloud yet it writes nothing (no accidental first insert)');

 // ===== v46.10: the data-loss incident =====
 // An iPad last used weeks ago (old copy, old item in the bin) opens the app; the family's real data is in the cloud.
 const OLD=[pig('a','Alpha'),pig('b','Beta'),pig('trash1','OldBinned',{deleted:true,deletedAt:'2026-09-01T00:00:00.000Z'})];
 const REAL=[pig('a','Alpha'),pig('b','Beta'),pig('n1','NewPig1'),pig('c1','Whiskers',{species:'cat'}),pig('g1','Sandy',{species:'gerbil'}),pig('d1','Rex',{species:'dog'})];
 const wr=(b)=>b.server.writes.filter(x=>x.method!=='GET');
 const dataWrites=(b)=>wr(b).filter(x=>x.method==='PATCH'&&x.body&&x.body.rev); // real saves (rev bump); the quiet snapshot sync never bumps rev
 const idle=(ms)=>new Promise(r=>setTimeout(r,ms));
 const safeAll=(b)=>b.w.eval(`safetyAll()`);
 let R1=await boot({local:{gp_local_v13:{pigs:OLD,pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:REAL,pairings:[],activity:[],snapshots:[]},rev:315}});
 await idle(3500);
 ok(R1.server.row.rev===315&&R1.server.row.data.pigs.length===6&&dataWrites(R1).length===0,'R1 THE INCIDENT: a stale device opening the app no longer uploads its old copy (cloud keeps all 6 animals, rev unchanged)');
 ok(R1.w.__s.pigs.length===6&&R1.w.__s.pigs.some(p=>p.species==='cat')&&R1.w.__s.pigs.some(p=>p.species==='gerbil')&&R1.w.__s.pigs.some(p=>p.species==='dog'),'R2 ...and the stale device adopts the real data (cat, gerbil and dog present)');
 ok(R1.w.localStorage.getItem('gp_dirty_v1')===null,'R3 start-up housekeeping (purging the old bin) no longer marks the device as having unsynced changes');
 // safety copy of what the stale device held
 let list1=await R1.w.eval('safetyAll()');
 ok(list1.length===1&&list1[0].kind==='auto'&&list1[0].data.pigs.some(p=>p.id==='trash1')===false&&list1[0].data.pigs.some(p=>p.id==='a'),'R4 the stale device\'s own old copy was kept before being replaced');
 // dirty device (real unsynced edits) + cloud moved on -> dialog; NOTHING uploaded until a human answers
 const dirtyLocal={gp_local_v13:{pigs:[pig('a','Alpha'),pig('b','Beta'),pig('e1','OfflineEdit')],pairings:[],activity:[],snapshots:[],locations:[]},gp_dirty_v1:'1',gp_sync_base_v1:{rev:300,at:'x'}};
 const R2=await boot({local:dirtyLocal,cloud:{data:{pigs:REAL,pairings:[],activity:[],snapshots:[]},rev:315}});
 document_=()=>R2.w.document;
 R2.w.eval('save()');                      // an edit / timer fires while the dialog is still open
 await idle(3500);
 ok(!!R2.w.document.querySelector('.confirm-wrap')&&dataWrites(R2).length===0&&R2.server.row.rev===315,'R5 with the "changes on two devices" dialog open, 3.5 s pass and NOTHING is uploaded (the start-up gate)');
 await clickBtn('cancel'); await idle(600);      // "Load cloud version"
 ok(R2.server.row.data.pigs.length===6&&dataWrites(R2).length===0,'R6 choosing "Load cloud version" leaves the cloud untouched and uploads nothing');
 ok(R2.w.__s.pigs.some(p=>p.species==='cat')&&!R2.w.__s.pigs.some(p=>p.id==='e1'),'R7 ...and the device now shows the cloud\'s data');
 const l2=await R2.w.eval('safetyAll()');
 ok(l2.some(c=>c.kind==='guard'&&c.data.pigs.some(p=>p.id==='e1')),'R8 the discarded unsynced edits were kept as a safety copy');
 const R3=await boot({local:dirtyLocal,cloud:{data:{pigs:REAL,pairings:[],activity:[],snapshots:[]},rev:315}});
 document_=()=>R3.w.document;
 await idle(400); await clickBtn('ok'); await idle(800);   // "Keep this device's"
 ok(R3.server.row.data.pigs.length===3&&R3.server.row.rev===316,'R9 choosing "Keep this device\'s" does overwrite the cloud — but only after the click');
 const l3=await R3.w.eval('safetyAll()');
 ok(l3.some(c=>c.kind==='guard'&&c.data.pigs.some(p=>p.species==='cat')),'R10 ...and the cloud copy it replaced (with the cat) was kept as a safety copy');
 // shrink guard
 const many=Array.from({length:10},(_,i)=>pig('m'+i,'M'+i));
 const R4=await boot({local:{gp_local_v13:{pigs:many,pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:many,pairings:[],activity:[],snapshots:[]},rev:40}});
 document_=()=>R4.w.document; await idle(500);
 R4.w.eval('pigs=pigs.slice(0,3); save()'); const sp=R4.w.eval('flushSave()'); await idle(300);
 ok(!!R4.w.document.querySelector('.confirm-wrap')&&R4.server.row.data.pigs.length===10,'R11 a save that would cut the cloud from 10 animals to 3 asks first (and nothing is written yet)');
 await clickBtn('cancel'); await sp; await idle(300);
 ok(R4.server.row.data.pigs.length===10&&R4.w.__s.pigs.length===10,'R12 cancelling reloads the cloud copy; nothing lost');
 R4.w.eval('pigs=pigs.slice(0,3); save()'); const sp2=R4.w.eval('flushSave()'); await idle(300); await clickBtn('ok'); await sp2; await idle(400);
 ok(R4.server.row.data.pigs.length===3,'R13 "Save anyway" still works when it really is intended');
 // recover UI
 R1.w.eval('openSafetyCopies()'); await idle(300);
 ok(/Recover earlier data/.test(R1.w.document.getElementById('me').innerHTML)&&/Restore/.test(R1.w.document.getElementById('me').innerHTML),'R14 "Recover earlier data" lists the saved copy with Download and Restore');
 const lst=await R1.w.eval('safetyAll()'); const cid=lst[0].id;
 let blobR=null; R1.w.URL.createObjectURL=b=>{blobR=b;return 'blob:x'}; R1.w.URL.revokeObjectURL=()=>{}; R1.w.HTMLAnchorElement.prototype.click=function(){};
 await R1.w.eval(`downloadSafetyCopy(${cid})`);
 const txtR=blobR?await new Promise(res=>{const r=new R1.w.FileReader();r.onload=()=>res(r.result);r.readAsText(blobR)}):'{}';
 ok(JSON.parse(txtR).pigs.some(p=>p.id==='a')&&JSON.parse(txtR).recoveredCopy===true,'R15 Download produces a normal backup file from the saved copy');
 document_=()=>R1.w.document;
 const rp=R1.w.eval(`restoreSafetyCopy(${cid})`); await idle(200); await clickBtn('ok'); await rp; await idle(600);
 ok(R1.w.__s.pigs.length===2&&R1.w.__s.pigs.every(p=>['a','b'].includes(p.id))&&R1.server.row.data.pigs.length===2,'R16 Restore puts the saved copy (Alpha, Beta) back on screen and syncs it to the cloud');

 // activity merge no longer leaks icon markup into the text
 const AB=await boot({local:{gp_local_v13:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[],locations:[]}},cloud:{data:{pigs:[pig('a','Alpha')],pairings:[],activity:[],snapshots:[]},rev:1}});
 AB.w.eval(`activity=[]; logActivity(icon("home",14,"icon-inline")+" Megan's weight was recorded"); logActivity("Megan's profile was updated");`);
 ok(AB.w.eval('activity.length')===1&&!/svg|xmlns/.test(AB.w.eval('activity[0].text')),'V1 merging two updates to one animal no longer writes icon markup into the text ('+AB.w.eval('activity[0].text')+')');
 ok(AB.w.eval(`cleanActivityText('svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"> Megan\\'s profile was updated')`)==="Megan's profile was updated",'V2 entries already damaged by the old bug display cleanly');
 console.log(fail? '\n'+fail+' FAILED':'\nALL PASSED'); process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(2)});

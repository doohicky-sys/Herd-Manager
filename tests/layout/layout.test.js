// Real-browser layout checks:  npm run test:layout   (needs `npm install` once; downloads a bundled Chromium)
// Guards the two layout bugs from v46.6: the herd grid running off the screen on phones, and
// stretched dashboard charts on tablets.
const path=require('path'); const {open,makeHerd}=require('./harness');
const ROOT=path.resolve(__dirname,'..','..'); let fail=0;
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) fail++;};
setTimeout(()=>{console.error('FAIL: layout run timed out');process.exit(3)},240000);
(async()=>{
  const herd=makeHerd(50); herd[0].n='Supercalifragilisticexpialidocious-Guinea'; herd[2].de='Averyveryverylongunbreakabledescriptionwithoutspaces';
  for (const w of [390,360,320]) for (const hostile of [false,true]) {
    const h=await open({root:ROOT,width:w,height:844,pigs:herd,scale:1,mobile:true,extra:async pg=>{ if(hostile) await pg.evaluateOnNewDocument(()=>document.addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='.cn,.cs{white-space:nowrap}';document.head.appendChild(s)})); }});
    const m=await h.pg.evaluate(()=>{const de=document.documentElement,g=document.getElementById('grid');const rs=[...g.querySelectorAll('.card')].map(c=>c.getBoundingClientRect());return {sw:de.scrollWidth,vw:innerWidth,maxRight:Math.max(...rs.map(r=>r.right)),heroRight:document.querySelector('.stats-hero').getBoundingClientRect().right}});
    ok(m.sw<=m.vw,`P1 phone ${w}px${hostile?' (hostile nowrap)':''}: page has no sideways overflow`);
    ok(m.maxRight<=m.heroRight+1,`P2 phone ${w}px${hostile?' (hostile nowrap)':''}: every card ends at or before the right edge of the summary above (${Math.round(m.maxRight)} <= ${Math.round(m.heroRight)})`);
    await h.close();
  }
  for (const [w,hgt,name] of [[820,1180,'tablet portrait'],[1024,768,'tablet landscape']]) {
    const h=await open({root:ROOT,width:w,height:hgt,pigs:makeHerd(50),scale:1,mobile:true});
    await h.pg.evaluate(()=>navGo('dashboard')); await new Promise(r=>setTimeout(r,2500));
    const m=await h.pg.evaluate(()=>{const de=document.documentElement;const s=document.querySelector('#viz-grid .viz-hero svg');const r=s.getBoundingClientRect();const vb=s.viewBox.baseVal;const t=document.querySelector('#menagerie-grid .viz-tiles').getBoundingClientRect(),g=document.getElementById('menagerie-grid').getBoundingClientRect();return {sw:de.scrollWidth,vw:innerWidth,ratio:(r.width/r.height)/(vb.width/vb.height),tilesW:t.width,gridW:g.width}});
    ok(m.sw<=m.vw,`T1 ${name}: no sideways overflow`);
    ok(Math.abs(m.ratio-1)<0.03,`T2 ${name}: chart keeps its proportions (distortion ${(m.ratio).toFixed(2)}x)`);
    ok(m.tilesW>=m.gridW-2,`T3 ${name}: Species/Breeds row fills the width`);
    const aw=await h.pg.evaluate(()=>{const a=document.querySelector('.activity-panel').getBoundingClientRect().width,b=document.getElementById('health-list').parentElement.getBoundingClientRect().width;return [a,b]});
    ok(Math.abs(aw[0]-aw[1])<2,`T4 ${name}: Recent activity card is as wide as the other dashboard cards`);
    await h.close();
  }
  console.log(fail?`\n${fail} FAILED`:'\nALL LAYOUT CHECKS PASSED'); process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(2)});

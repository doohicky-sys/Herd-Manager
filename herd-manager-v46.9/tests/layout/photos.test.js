// Real-browser checks for client-side photo shrinking + upload sign-in:  npm run test:photos
const path=require('path'),fs=require('fs'),os=require('os'); const {open,makeHerd}=require('./harness');
const ROOT=path.resolve(__dirname,'..','..'); let fail=0;
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m); if(!c) fail++;};
setTimeout(()=>{console.error('FAIL: photo run timed out');process.exit(3)},180000);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  const reqs=[];
  const h=await open({root:ROOT,width:390,height:844,pigs:makeHerd(3),scale:1,mobile:true,onRequest:rq=>{
    if(!rq.url().includes('/imgbb-upload')) return false;
    reqs.push({method:rq.method(),auth:rq.headers()['authorization']||'',len:(rq.postData()||'').length});
    rq.respond({status:200,contentType:'application/json',body:JSON.stringify({success:true,data:{url:'https://i.ibb.co/aaa/medium.jpg',medium:{url:'https://i.ibb.co/aaa/medium.jpg'},thumb:{url:'https://i.ibb.co/aaa/thumb.jpg'}}})}); return true; }});
  const pg=h.pg;
  // Build test images inside the page (noisy, so JPEG can't cheat by compressing flat colour)
  const mk=`(w,h,type,alpha)=>new Promise(res=>{const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d');
    const img=x.createImageData(w,h);for(let i=0;i<img.data.length;i+=4){const v=(Math.random()*255)|0;img.data[i]=v;img.data[i+1]=(v*3)&255;img.data[i+2]=(v*7)&255;img.data[i+3]=alpha?128:255}
    x.putImageData(img,0,0);c.toBlob(b=>res(b),type,0.95)})`;
  const big=await pg.evaluate(`(async()=>{const b=await (${mk})(4000,3000,'image/jpeg');const f=new File([b],'big.jpg',{type:'image/jpeg'});const r=await prepareImageForUpload(f);
     const im=new Image();await new Promise(z=>{im.onload=z;im.src=r.dataUrl});return {ok:r.ok,shrunk:r.shrunk,origBytes:b.size,w:im.naturalWidth,h:im.naturalHeight,outBytes:Math.round(r.dataUrl.length*0.75),type:r.dataUrl.slice(5,15)}})()`);
  ok(big.ok&&big.shrunk&&Math.max(big.w,big.h)===1600,`P1 4000x3000 phone photo -> ${big.w}x${big.h}`);
  ok(big.outBytes<big.origBytes/5,`P2 ...and ${Math.round(big.origBytes/1024)} KB -> ${Math.round(big.outBytes/1024)} KB (under 20% of the original)`);
  ok(big.w/big.h>1.32&&big.w/big.h<1.34,'P3 aspect ratio preserved (4:3)');
  const small=await pg.evaluate(`(async()=>{const b=await (${mk})(300,200,'image/jpeg');const f=new File([b],'s.jpg',{type:'image/jpeg'});const r=await prepareImageForUpload(f);const orig=await blobToDataUrl(b);return {ok:r.ok,shrunk:r.shrunk,same:r.dataUrl===orig}})()`);
  ok(small.ok&&!small.shrunk&&small.same,'P4 an already-small photo is left byte-for-byte untouched (no needless quality loss)');
  const png=await pg.evaluate(`(async()=>{const b=await (${mk})(2400,1800,'image/png',true);const r=await prepareImageForUpload(new File([b],'a.png',{type:'image/png'}));return {ok:r.ok,shrunk:r.shrunk,type:(r.dataUrl||'').slice(5,15),w:r.width}})()`);
  ok(png.ok&&png.shrunk&&png.type==='image/jpeg'&&png.w===1600,'P5 a big transparent PNG becomes a 1600px JPEG (white background)');
  const bad=await pg.evaluate(`(async()=>{const r=await prepareImageForUpload(new File([new TextEncoder().encode('<script>alert(1)</script>')],'x.jpg',{type:'image/jpeg'}));const n=await prepareImageForUpload(new File(['hi'],'x.txt',{type:'text/plain'}));return [r.ok,r.error,n.ok,n.error]})()`);
  ok(bad[0]===false&&/isn.t supported/.test(bad[1])&&bad[2]===false,'P6 a non-image (even named .jpg) is refused with a plain message, nothing uploaded');
  ok(reqs.length===0,'P7 none of that touched the network');
  // upload path: signed-in header + small body
  const dataUrl=await pg.evaluate(`(async()=>{const b=await (${mk})(4000,3000,'image/jpeg');return await blobToDataUrl(b)})()`);
  const up=await pg.evaluate(`uploadToImgBB(${JSON.stringify(dataUrl)})`);
  ok(up.ok&&up.url.startsWith('https://i.ibb.co/'),'P8 a huge embedded photo uploads successfully');
  ok(reqs.length===1&&reqs[0].auth==='Bearer a','P9 the upload carries the signed-in token (Authorization: Bearer …)');
  ok(reqs[0].len<1300000,`P10 and the request body is small (worst case: random noise, which JPEG compresses badly) (${Math.round(reqs[0].len/1024)} KB instead of ~${Math.round(dataUrl.length/1024)} KB)`);
  // end to end through the real file picker on the edit form
  const bigFile=path.join(os.tmpdir(),'herd-test-big.jpg'); fs.writeFileSync(bigFile,Buffer.from(dataUrl.split(',')[1],'base64'));
  await pg.evaluate(()=>openEdit('p0')); await wait(600);
  const input=await pg.$('#pfip0'); await input.uploadFile(bigFile); await wait(2500);
  const st=await pg.evaluate(()=>({photo:pigs.find(p=>p.id==='p0').photo,thumb:pigs.find(p=>p.id==='p0').photoThumb}));
  ok(reqs.length===2&&reqs[1].len<1300000&&st.photo==='https://i.ibb.co/aaa/medium.jpg'&&st.thumb==='https://i.ibb.co/aaa/thumb.jpg','P11 picking a 4000x3000 photo on the edit form: shrunk, uploaded, saved on the animal');
  // signed out / offline: no network call, plain message
  await pg.evaluate(()=>authSaveSession(null));
  const before=reqs.length; const out=await pg.evaluate(`uploadToImgBB(${JSON.stringify(dataUrl.slice(0,200000)+'')}.length?${JSON.stringify(dataUrl)}:'')`);
  ok(!out.ok&&/signed out|offline/i.test(out.error)&&reqs.length===before,'P12 signed out: no request is sent, and the message says why');
  fs.unlinkSync(bigFile); await h.close();
  console.log(fail?`\n${fail} FAILED`:'\nALL PHOTO CHECKS PASSED'); process.exit(fail?1:0);
})().catch(e=>{console.error(e);process.exit(2)});

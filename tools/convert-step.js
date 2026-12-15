// Usage: npm i occt-import-js@0.0.23 gltfpack@0.21.0 && node tools/convert-step.js parts models
// Re-runs skip files already listed in models/manifest.json.
// STEP -> raw GLB (one primitive per colour), then gltfpack compresses it.
const fs=require('fs'),path=require('path'),{execFileSync}=require('child_process');const occt=require('occt-import-js');
const [src,dst]=process.argv.slice(2);
function glb(meshes){
  const groups=new Map();
  for(const m of meshes){const c=(m.color||[0.75,0.77,0.8]).map(v=>Math.round(v*255)).join(',');if(!groups.has(c))groups.set(c,[]);groups.get(c).push(m)}
  const bufs=[],views=[],acc=[],prims=[],mats=[];let off=0;
  const add=(arr,target)=>{const b=Buffer.from(arr.buffer,arr.byteOffset,arr.byteLength);const pad=(4-b.length%4)%4;bufs.push(b,Buffer.alloc(pad));views.push({buffer:0,byteOffset:off,byteLength:b.length,target});off+=b.length+pad;return views.length-1};
  for(const [c,ms] of groups){
    let nv=0,ni=0;for(const m of ms){nv+=m.attributes.position.array.length/3;ni+=m.index.array.length}
    const P=new Float32Array(nv*3),N=new Float32Array(nv*3),I=new Uint32Array(ni);let v=0,k=0;
    for(const m of ms){const p=m.attributes.position.array,n=m.attributes.normal?m.attributes.normal.array:null;P.set(p,v*3);if(n)N.set(n,v*3);for(const i of m.index.array)I[k++]=i+v;v+=p.length/3}
    const mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];for(let i=0;i<P.length;i+=3)for(let j=0;j<3;j++){mn[j]=Math.min(mn[j],P[i+j]);mx[j]=Math.max(mx[j],P[i+j])}
    acc.push({bufferView:add(P,34962),componentType:5126,count:nv,type:'VEC3',min:mn,max:mx});const pa=acc.length-1;
    acc.push({bufferView:add(N,34962),componentType:5126,count:nv,type:'VEC3'});const na=acc.length-1;
    acc.push({bufferView:add(I,34963),componentType:5125,count:ni,type:'SCALAR'});const ia=acc.length-1;
    const col=c.split(',').map(x=>+x/255);mats.push({pbrMetallicRoughness:{baseColorFactor:[...col,1],metallicFactor:0.3,roughnessFactor:0.6}});
    prims.push({attributes:{POSITION:pa,NORMAL:na},indices:ia,material:mats.length-1});
  }
  const bin=Buffer.concat(bufs);
  const json={asset:{version:'2.0',generator:'vex-build-sim'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],meshes:[{primitives:prims}],materials:mats,accessors:acc,bufferViews:views,buffers:[{byteLength:bin.length}]};
  let js=Buffer.from(JSON.stringify(json));js=Buffer.concat([js,Buffer.alloc((4-js.length%4)%4,0x20)]);
  const h=Buffer.alloc(12);h.writeUInt32LE(0x46546C67,0);h.writeUInt32LE(2,4);h.writeUInt32LE(12+8+js.length+8+bin.length,8);
  const ch=(b,t)=>{const x=Buffer.alloc(8);x.writeUInt32LE(b.length,0);x.writeUInt32LE(t,4);return x};
  return Buffer.concat([h,ch(js,0x4E4F534A),js,ch(bin,0x004E4942),bin]);
}
(async()=>{const o=await occt();const files=[];
  (function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);if(e.isDirectory())walk(f);else if(/\.(step|stp)$/i.test(e.name))files.push(f)}})(src);
  files.sort((a,b)=>fs.statSync(a).size-fs.statSync(b).size);
  const man=fs.existsSync(dst+'/manifest.json')?JSON.parse(fs.readFileSync(dst+'/manifest.json')):{};
  for(const f of files){
    const rel=path.relative(src,f).replace(/\.(step|stp)$/i,''),out=path.join(dst,rel+'.glb');
    if(man[rel]&&fs.existsSync(out))continue;
    try{
      const r=o.ReadStepFile(new Uint8Array(fs.readFileSync(f)),{linearUnit:'inch',linearDeflectionType:'bounding_box_ratio',linearDeflection:0.003,angularDeflection:0.5});
      if(!r.success||!r.meshes.length){console.log('FAIL',rel);continue}
      fs.mkdirSync(path.dirname(out),{recursive:true});const raw=out+'.raw.glb';fs.writeFileSync(raw,glb(r.meshes));
      let tri=0,mn=[1e9,1e9,1e9],mx=[-1e9,-1e9,-1e9];for(const m of r.meshes){tri+=m.index.array.length/3;const p=m.attributes.position.array;for(let i=0;i<p.length;i+=3)for(let k=0;k<3;k++){mn[k]=Math.min(mn[k],p[i+k]);mx[k]=Math.max(mx[k],p[i+k])}}
      const si=tri>60000?Math.max(0.08,30000/tri):tri>15000?0.5:1;
      execFileSync(process.execPath,[require.resolve('gltfpack/cli.js'),'-i',raw,'-o',out,'-cc','-si',String(si),'-noq'].filter(x=>x!=='-noq'),{stdio:'pipe'});fs.unlinkSync(raw);
      man[rel]={tris:tri,simplify:si,bb:[mn.map(v=>+v.toFixed(3)),mx.map(v=>+v.toFixed(3))],kb:Math.round(fs.statSync(out).size/1024)};
      fs.writeFileSync(dst+'/manifest.json',JSON.stringify(man,null,1));console.log('ok',rel,man[rel].kb+'KB');
    }catch(e){console.log('ERR',rel,String(e).slice(0,200))}
  }
  console.log('DONE',Object.keys(man).length);
})();

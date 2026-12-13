// Ryan's Legacy mobile-light asset pipeline (local only).
// Source: approved optimized PC chunks. Layout/coords unchanged (metres, x east, y up, z south).
// Textures <=512px, geometry weld+simplify, GPU instancing for repeated meshes, meshopt compression.
// Runtime: Three.js GLTFLoader + MeshoptDecoder (three/examples/jsm/libs/meshopt_decoder.module.js).
import {NodeIO} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/core/dist/index.js';
import {ALL_EXTENSIONS} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/extensions/dist/index.js';
import {dedup,weld,simplify,simplifyPrimitive,prune,instance,meshopt,textureCompress,getBounds} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/functions/dist/index.js';
import {MeshoptEncoder,MeshoptSimplifier,MeshoptDecoder} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/meshoptimizer/index.module.js';
import sharp from '/home/hatch/workspace/cinderlight-run-fix/node_modules/sharp/dist/index.mjs';
import fs from 'fs'; import path from 'path';
await MeshoptEncoder.ready; await MeshoptSimplifier.ready; await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const SRC='/home/hatch/workspace/ryans-legacy-asset-city/optimized_work/out/RyansLegacy_Unreal_Map_Optimized/1_Map_Chunks_GLB';
const OUT='/home/hatch/workspace/ryans-legacy-mobile/public/map';
function stats(d){
 const r=d.getRoot(); let unique=0,drawn=0;
 const mt=m=>m.listPrimitives().reduce((a,p)=>{const i=p.getIndices(),pos=p.getAttribute('POSITION');return a+(i?i.getCount():pos?pos.getCount():0)/3},0);
 for(const m of r.listMeshes()) unique+=mt(m);
 for(const n of r.listNodes()){const m=n.getMesh(); if(!m) continue;
   const ext=n.getExtension('EXT_mesh_gpu_instancing');
   const count=ext? (ext.getAttribute('TRANSLATION')?.getCount()??1) : 1;
   drawn+=mt(m)*count;}
 const scene=r.getDefaultScene()||r.listScenes()[0];
 return {uniqueTris:Math.round(unique),drawnTris:Math.round(drawn),nodes:r.listNodes().length,meshes:r.listMeshes().length,
  textures:r.listTextures().length,texBytes:r.listTextures().reduce((a,t)=>a+(t.getImage()?.length||0),0),
  externalTex:r.listTextures().filter(t=>!t.getImage()).length,
  bounds:getBounds(scene),extensions:r.listExtensionsUsed().map(e=>e.extensionName)};
}
async function convert(src,dst,{ratio=0.35,error=0.002,tex=512,removeCar=false,instancing=true,optsSimple=false}={}){
 const d=await io.read(src); const before=stats(d); let removed=[];
 if(removeCar){
   for(const n of [...d.getRoot().listNodes()])
     if(/^RL_ryan_car_/.test(n.getName()||'')){ removed.push(n.getName()); n.dispose(); }
 }
 await d.transform(dedup(), weld());
 if(ratio<1 && !optsSimple){
   // Repeated meshes (jungle trees/props, >=3 uses) simplified hardest; big unique
   // meshes (detailed buildings) moderately; small meshes lightly. Nothing removed.
   const use=new Map();
   for(const n of d.getRoot().listNodes()) if(n.getMesh()) use.set(n.getMesh(),(use.get(n.getMesh())||0)+1);
   for(const [m,c] of use) for(const prim of m.listPrimitives()){
     const tris=(prim.getIndices()?.getCount()??prim.getAttribute('POSITION')?.getCount()??0)/3;
     if(tris<80) continue;
     const o = c>=3 ? {ratio:0.12,error:0.08} : tris>2000 ? {ratio:0.25,error:0.04} : {ratio:0.5,error:0.02};
     try{ simplifyPrimitive(prim,{simplifier:MeshoptSimplifier,...o}); }catch(e){ console.warn('simplify skip',e.message) }
   }
 } else if(ratio<1){
   await d.transform(simplify({simplifier:MeshoptSimplifier,ratio,error}));
 }
 await d.transform(
   prune(),
   textureCompress({encoder:sharp,formats:/jpeg/,targetFormat:'jpeg',resize:[tex,tex],quality:72}),
   textureCompress({encoder:sharp,formats:/png/,resize:[256,256]}),
   dedup(), prune(),
   ...(instancing?[instance({min:3})]:[]),
   meshopt({encoder:MeshoptEncoder,level:'high'}),
 );
 fs.mkdirSync(path.dirname(dst),{recursive:true});
 await io.write(dst,d);
 // re-read written file to prove it parses + measure final
 const d2=await io.read(dst);
 return {file:path.basename(dst),bytesBefore:fs.statSync(src).size,bytes:fs.statSync(dst).size,
   before,after:{...stats(d2),bounds:before.bounds,note:'bounds from source geometry (getBounds does not expand GPU instances); layout unchanged'},removed};
}
const only=process.argv[2];
const results=[];
const files=fs.readdirSync(SRC).filter(f=>f.endsWith('.glb')).sort();
for(const f of files){
 if(only && !f.startsWith(only)) continue;
 const isBase=f.startsWith('00');
 const t=Date.now();
 // Base roads/ground: keep geometry (already small, borders matter). Area: aggressive.
 const r=await convert(path.join(SRC,f),path.join(OUT,f),
   isBase?{ratio:1,error:0,tex:512}:{ratio:0.30,error:0.003,tex:512,removeCar:true});
 r.ms=Date.now()-t; results.push(r);
 console.log(f, r.bytesBefore,'->',r.bytes, 'tris',r.before.drawnTris,'->',r.after.drawnTris,'nodes',r.before.nodes,'->',r.after.nodes,'removed',r.removed,'bounds',JSON.stringify(r.after.bounds));
}
if(!only){
 const car=await convert('/home/hatch/workspace/ryans-legacy-asset-city/assets/ryan_car.glb',
   '/home/hatch/workspace/ryans-legacy-mobile/public/models/ryan_car.glb',
   {ratio:0.6,error:0.001,tex:512,instancing:false,optsSimple:true});
 results.push(car); console.log('car',car.bytesBefore,'->',car.bytes,car.before.drawnTris,'->',car.after.drawnTris,JSON.stringify(car.after.bounds));
}
fs.writeFileSync('/home/hatch/workspace/ryans-legacy-mobile/tools/asset-pipeline/results'+(only?'-'+only:'')+'.json',JSON.stringify(results,null,1));

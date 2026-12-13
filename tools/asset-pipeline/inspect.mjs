import {NodeIO} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/core/dist/index.js';
import {ALL_EXTENSIONS} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/extensions/dist/index.js';
import {getBounds} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/functions/dist/index.js';
import fs from 'fs';
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
for(const f of process.argv.slice(2)){
 const d=await io.read(f), r=d.getRoot();
 let tris=0, prims=0, verts=0;
 for(const m of r.listMeshes()) for(const p of m.listPrimitives()){prims++; const i=p.getIndices(),pos=p.getAttribute('POSITION'); verts+=pos?pos.getCount():0; tris+=(i?i.getCount():(pos?pos.getCount():0))/3;}
 let nodeTris=0, meshNodes=0;
 for(const n of r.listNodes()){const m=n.getMesh(); if(m){meshNodes++; for(const p of m.listPrimitives()){const i=p.getIndices(),pos=p.getAttribute('POSITION'); nodeTris+=(i?i.getCount():pos.getCount())/3;}}}
 const tex=r.listTextures().map(t=>({n:t.getName(),mime:t.getMimeType(),size:t.getSize(),bytes:t.getImage()?.length,uri:t.getURI()}));
 const scene=r.getDefaultScene()||r.listScenes()[0];
 let b; try{b=getBounds(scene)}catch(e){b=String(e)}
 console.log(JSON.stringify({f:f.split('/').pop(),bytes:fs.statSync(f).size,meshes:r.listMeshes().length,nodes:r.listNodes().length,meshNodes,prims,uniqueTris:tris,drawnTris:nodeTris,verts,texCount:tex.length,texBytes:tex.reduce((a,t)=>a+(t.bytes||0),0),externalTex:tex.filter(t=>t.uri&&!t.bytes).length,texSizes:[...new Set(tex.map(t=>t.mime+' '+t.size))].slice(0,25),bounds:b,extensions:r.listExtensionsUsed().map(e=>e.extensionName)}));
 const names=r.listNodes().map(n=>n.getName()).filter(n=>/ryan|cafe/i.test(n||''));
 if(names.length) console.log('  named:',[...new Set(names)].slice(0,60));
}

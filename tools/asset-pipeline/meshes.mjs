import {NodeIO} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/core/dist/index.js';
import {ALL_EXTENSIONS} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/extensions/dist/index.js';
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
for(const f of process.argv.slice(2)){
 const d=await io.read(f),r=d.getRoot(); const use=new Map();
 for(const n of r.listNodes()) if(n.getMesh()) use.set(n.getMesh(),(use.get(n.getMesh())||0)+1);
 console.log(f);
 const rows=[...use].map(([m,c])=>{const t=m.listPrimitives().reduce((a,p)=>a+(p.getIndices()?.getCount()??p.getAttribute('POSITION').getCount())/3,0);
  return {name:m.getName(),count:c,tris:t,drawn:t*c,prims:m.listPrimitives().length}}).sort((a,b)=>b.drawn-a.drawn);
 console.log(rows.slice(0,25));
 console.log('mesh count',rows.length,'repeated>=3 drawn',rows.filter(x=>x.count>=3).reduce((a,x)=>a+x.drawn,0),'single drawn',rows.filter(x=>x.count<3).reduce((a,x)=>a+x.drawn,0));
}

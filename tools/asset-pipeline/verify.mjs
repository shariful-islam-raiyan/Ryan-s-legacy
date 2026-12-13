import {NodeIO} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/core/dist/index.js';
import {ALL_EXTENSIONS} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/@gltf-transform/extensions/dist/index.js';
import {MeshoptDecoder} from '/home/hatch/workspace/cinderlight-run-fix/node_modules/meshoptimizer/index.module.js';
import fs from 'fs';
await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.decoder':MeshoptDecoder});
for(const f of process.argv.slice(2)){
 const d=await io.read(f),r=d.getRoot();
 const tex=r.listTextures();
 console.log(f.split('/').pop(),'OK bytes',fs.statSync(f).size,'nodes',r.listNodes().length,
  'tex',tex.length,'external',tex.filter(t=>!t.getImage()).length,
  'maxTex',Math.max(0,...tex.map(t=>Math.max(...(t.getSize()||[0])))),
  'ryanCarNodes',r.listNodes().filter(n=>/^RL_ryan_car/.test(n.getName()||'')).length,
  'houseNodes',r.listNodes().filter(n=>/ryan_house/.test(n.getName()||'')).length,
  'cafeNodes',r.listNodes().filter(n=>/cafe_shop/.test(n.getName()||'')).length);
}

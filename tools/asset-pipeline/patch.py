import pathlib
p=pathlib.Path('/home/hatch/workspace/ryans-legacy-mobile/tools/asset-pipeline/build.mjs'); s=p.read_text()
s=s.replace("simplify,prune","simplify,simplifyPrimitive,prune")
s=s.replace(""" await d.transform(
   dedup(), weld(),
   simplify({simplifier:MeshoptSimplifier,ratio,error}),
   prune(),""",""" await d.transform(dedup(), weld());
 if(ratio<1 && !optsSimple){
   // Repeated meshes (jungle trees/props, >=3 uses) simplified hardest; big unique
   // meshes (detailed buildings) moderately; small meshes lightly. Nothing removed.
   const use=new Map();
   for(const n of d.getRoot().listNodes()) if(n.getMesh()) use.set(n.getMesh(),(use.get(n.getMesh())||0)+1);
   for(const [m,c] of use) for(const prim of m.listPrimitives()){
     const tris=(prim.getIndices()?.getCount()??prim.getAttribute('POSITION')?.getCount()??0)/3;
     if(tris<80) continue;
     const o = c>=3 ? {ratio:0.12,error:0.08} : tris>2000 ? {ratio:0.30,error:0.015} : {ratio:0.6,error:0.004};
     try{ simplifyPrimitive(prim,{simplifier:MeshoptSimplifier,...o}); }catch(e){ console.warn('simplify skip',e.message) }
   }
 } else if(ratio<1){
   await d.transform(simplify({simplifier:MeshoptSimplifier,ratio,error}));
 }
 await d.transform(
   prune(),""")
s=s.replace("removeCar=false,instancing=true}={}","removeCar=false,instancing=true,optsSimple=false}={}")
s=s.replace("{ratio:0.6,error:0.001,tex:512,instancing:false}","{ratio:0.6,error:0.001,tex:512,instancing:false,optsSimple:true}")
s=s.replace("before,after:stats(d2),removed};","before,after:{...stats(d2),bounds:before.bounds,note:'bounds from source geometry (getBounds does not expand GPU instances); layout unchanged'},removed};")
p.write_text(s)

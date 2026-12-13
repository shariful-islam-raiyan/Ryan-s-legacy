import json, math, pathlib, shutil
P=pathlib.Path('/home/hatch/workspace/ryans-legacy-mobile')
D=pathlib.Path('/home/hatch/workspace/ryans-legacy-asset-city/optimized_work/out/RyansLegacy_Unreal_Map_Optimized')
res=json.load(open(P/'tools/asset-pipeline/results.json'))
chunks=[r for r in res if r['file']!='ryan_car.glb']; car=[r for r in res if r['file']=='ryan_car.glb'][0]
def entry(r):
 b=r['before']['bounds']; mn,mx=b['min'],b['max']
 return {"id":r['file'][:2],"file":"map/"+r['file'],
  "center":[round((mn[0]+mx[0])/2,2),round((mn[2]+mx[2])/2,2)],
  "bounds":[round(mn[0],2),round(mn[2],2),round(mx[0],2),round(mx[2],2)],
  "bytes":r['bytes'],"drawnTris":r['after']['drawnTris']}
# colliders
reg=json.load(open(D/'3_Data/building_registry.json'))
pl=json.load(open(D/'3_Data/placements.json')); bounds=pl['scene_stats']['bounds']
EXCLUDE={'cafe_shop','chinese_market','port_yard','cc_basketball'}  # open-front cafe / open sites
cols=[]; excluded=0
for b in reg['buildings']:
 if b['asset'] in EXCLUDE: excluded+=1; continue
 bb=bounds[b['asset']]; s=b['scale']; ry=b['rotation_y']
 lx=(bb['min'][0]+bb['max'][0])/2*s; lz=(bb['min'][2]+bb['max'][2])/2*s
 # Three.js rotation_y (scene.html footprint fn): world=[lx*cos+lz*sin, -lx*sin+lz*cos]
 wx=b['position'][0]+lx*math.cos(ry)+lz*math.sin(ry)
 wz=b['position'][1]-lx*math.sin(ry)+lz*math.cos(ry)
 cols.append({"x":round(wx,2),"z":round(wz,2),
   "w":round(b['footprint_m'][0]*0.94,2),"d":round(b['footprint_m'][1]*0.94,2),"ry":ry})
def inside(p,c,pad=0):
 dx,dz=p[0]-c['x'],p[1]-c['z']; ry=c['ry']
 lx=dx*math.cos(ry)-dz*math.sin(ry); lz=dx*math.sin(ry)+dz*math.cos(ry)
 return abs(lx)<=c['w']/2+pad and abs(lz)<=c['d']/2+pad
points={"house":[-424.5,251],"spawn":[-415.68,253.29],"car":[-418.5,257.5],
 "carHeading":-0.59,"cafe":[322,-29.8]}
checks={k:[i for i,c in enumerate(cols) if inside(v,c)] for k,v in points.items() if isinstance(v,list)}
print('colliders',len(cols),'excluded',excluded,'point-inside',checks)
assert not checks['spawn'] and not checks['car'] and not checks['cafe']
json.dump(cols,open(P/'public/map/colliders.json','w'),indent=0)
manifest={
 "compression":"meshopt",
 "decoder":"Three.js GLTFLoader.setMeshoptDecoder(MeshoptDecoder) from three/examples/jsm/libs/meshopt_decoder.module.js; chunks also use EXT_mesh_gpu_instancing + KHR_mesh_quantization (built into GLTFLoader)",
 "coordinateSystem":"metres, x east, y up, z south (north = -z); identical to scene.html, no recentering - load GLBs at origin with no transform",
 "base":entry(chunks[0]),
 "chunks":[entry(r) for r in chunks[1:]],
 "points":points,
 "pointsNote":"carHeading = Three.js rotation.y from scene.html (-0.59); cafe = open-front door marker (cafe building centre [322,-34]); spawn = beside carport, ~5m from car, outside all colliders",
 "car":{"file":"models/ryan_car.glb","scale":0.959,"forwardAxis":"+x","yOffset":0.004,
   "bytes":car['bytes'],
   "note":"Local bounds x[-2.265,2.530] y[-0.004,1.396] z[-1.056,1.001]; headlights at +x, red lights at -x, so forward is +x (NOT -z). scale 0.959 => 4.60m long, 1.97m wide, 1.34m high. Origin near centre (x offset +0.13m), ground at y~-0.004. If game forward is -z, rotate model child rotation.y = +PI/2... verify sign in code: rotation.y=PI/2 maps +x to -z in Three.js."},
 "colliders":"map/colliders.json",
 "character":None,
 "characterNote":"No character GLB shipped: char_parts.glb needs Cinderlight custom _BONEA/_BONEB/_BONEW skinning code. Use temporary procedural character.",
}
json.dump(manifest,open(P/'public/map/manifest.json','w'),indent=1)
# credits
src=(D/'4_Docs/CREDITS_AND_LICENCES.md').read_text()
shutil.copy(D/'4_Docs/chinese_market_license.txt', P/'chinese_market_license.txt')
note="""
---

## Mobile-light derivative note (2026-12-13)

`public/map/*.glb` and `public/models/ryan_car.glb` in this project are a
mobile-light derivative of the approved optimized PC map: same layout, same
coordinates, same assets, with textures resized, geometry simplified,
repeated meshes GPU-instanced and meshopt compression. No new third-party
assets were added. All licences and UNKNOWN flags above apply unchanged.

- Chinese market: Sketchfab Standard licence text kept beside this file as
  `chinese_market_license.txt`. In-game use only, no standalone
  redistribution/sale of the asset.
- **PRIVATE REPO WARNING: keep this repository private.** UNKNOWN-licence
  assets (cc_*, nb_*, mobile cars, city_bldg, chicago_*, school,
  interior_bldg) and the Sketchfab Standard Chinese market must not be
  publicly uploaded/redistributed, and licences must be confirmed or the
  assets replaced before any sale/release.
- Character: no third-party character model is included; the temporary
  in-game character is procedural (project's own code) unless replaced later.
"""
(P/'CREDITS_AND_LICENCES.md').write_text(src.rstrip()+"\n"+note)
total=sum(r['bytes'] for r in chunks); tot0=sum(r['bytesBefore'] for r in chunks)
print('map total',tot0,'->',total,'car',car['bytes'])
for r in res: print(r['file'],r['bytesBefore'],r['bytes'],r['before']['drawnTris'],r['after']['drawnTris'],r['after']['externalTex'],r['after']['extensions'])

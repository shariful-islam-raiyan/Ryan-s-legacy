# Ryan's Legacy — mobile asset report (2026-12-13, local only)

Source: the REAL approved map — optimized PC chunks whose byte sizes match
`RyansLegacy_Unreal_Map_UE5.8_Optimized_PC.zip` exactly (unzipped copy in
`ryans-legacy-asset-city/optimized_work/out/`), layout verified against
`scene.html`. No substitute map, no layout/coordinate change, no trees or
buildings removed. Only removal: the baked static Ryan car (see below).

## Runtime requirement (important)

Compression is **meshopt**. Game code must do:

```js
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
loader.setMeshoptDecoder(MeshoptDecoder);
```

Chunks also use `EXT_mesh_gpu_instancing` and `KHR_mesh_quantization`, both
built into Three.js GLTFLoader (no extra decoder files). No Draco.

## Coordinate system (verified from geometry + scene.html)

Metres, **x east, y up, z south** (north = -z), identical in scene.html and
the GLBs — no recentering or axis flip; load every GLB at the origin with no
transform. Verified: house node `RL_ryan_house_1165` in chunk 03
(bounds x[-479.35,-173.22] z[70.56,303.17], contains [-424.5,251]);
`RL_cafe_shop_62` in chunk 11 (x[268.17,475.54] z[-101,100.24], contains
[322,-34]); base water plane is ±2800 m (do not use base bounds for
distance loading). Scene source: `heroExact('ryan_house',-424.5,251,-.59,0.028)`,
car placed (-418.5,257.5,-.59), `heroExact('cafe_shop',322,-34,0,.017)`,
cafe door [322,0,-29.8]. Mission-points JSON was not trusted blindly; these
agree with scene.html.

Points in manifest: house [-424.5,251], spawn [-415.68,253.29] (beside the
carport, ~5 m from the car, on land, outside all colliders), car
[-418.5,257.5], carHeading -0.59 (Three.js rotation.y as in scene.html),
cafe [322,-29.8] (open-front door marker; building centre [322,-34]).

## What was reduced

- Textures: JPEG max 512 px, quality 72; PNG (alpha/foliage/signs) max 256 px.
  All embedded, zero external texture refs.
- Geometry (meshoptimizer simplify after dedup+weld; meshes <80 tris untouched):
  repeated meshes (≥3 uses — jungle trees/props) ratio 0.12 / error 0.08;
  big unique meshes (>2000 tris) ratio 0.25 / error 0.04; other meshes
  ratio 0.5 / error 0.02. Base chunk geometry NOT simplified (roads/ground).
  Tree/building counts and positions unchanged, so the jungle stays as dense;
  each tree is just lower-poly. Prune only dropped unreferenced/duplicate data.
- Repeated meshes (≥3) converted to GPU instancing (e.g. chunk 01:
  3,111 nodes -> 210, 2,967 instances), then meshopt compression (high).
- UVs outside [0,1] were left unquantized by the tool (warning only, correct).

## Sizes and triangles (drawn tris = unique tris x instances)

| File | Bytes before | Bytes after | Drawn tris before | After |
|---|---:|---:|---:|---:|
| 00_Base_Roads_Ground_Water.glb | 4,483,700 | 1,106,428 | 77,806 | 77,806 |
| 01_West_North.glb | 15,302,456 | 1,989,212 | 2,679,559 | 359,827 |
| 02_West_Middle.glb | 21,059,832 | 3,077,140 | 2,947,930 | 401,416 |
| 03_West_South.glb | 25,502,916 | 4,551,112 | 2,799,391 | 428,026 |
| 04_WestCity_North.glb | 50,998,908 | 8,517,988 | 732,296 | 450,525 |
| 05_WestCity_Middle.glb | 69,400,104 | 12,346,228 | 765,425 | 526,240 |
| 06_WestCity_South.glb | 35,858,908 | 5,771,660 | 352,864 | 202,944 |
| 07_Centre_North.glb | 39,813,548 | 7,300,148 | 488,293 | 289,515 |
| 08_Centre_Middle.glb | 50,260,432 | 9,044,980 | 550,969 | 372,167 |
| 09_Centre_South.glb | 35,059,112 | 5,108,840 | 264,848 | 158,648 |
| 10_East_North.glb | 24,969,304 | 5,610,392 | 398,477 | 267,148 |
| 11_East_Middle.glb | 56,793,460 | 13,948,744 | 611,985 | 493,036 |
| 12_East_South.glb | 43,847,832 | 6,228,256 | 331,301 | 177,178 |
| **Map total** | **473,350,512** | **84,601,128 (~80.7 MiB)** | | |
| models/ryan_car.glb | 405,020 | 149,792 | 26,736 | 20,102 |

Every file is well under 25 MB (largest 13.9 MB); total well under ~120 MB.

## Duplicate car

Removed safely: node `RL_ryan_car_1166` (named, in chunk 03) deleted before
compression; verified 0 `RL_ryan_car*` nodes in all outputs, house nodes
still present. The drivable car is the separate model only.

## Drivable car

`public/models/ryan_car.glb`, 149,792 bytes, no textures. Local bounds
x[-2.265,2.530] y[-0.004,1.396] z[-1.056,1.001]. **Forward is +x**
(headlight nodes at x≈+2.2, red lights at x≈-1.98), not -z. Origin near
centre (x offset +0.13 m), ground at y≈-0.004. Manifest scale 0.959 gives
4.60 m long / 1.97 m wide / 1.34 m high, yOffset 0.004. If game forward is
-z, put the model in a child group with rotation.y = +PI/2 (maps +x to -z),
then apply heading on the parent. Wheels are not separate named nodes, so
wheel spin/steer animation is not available from this model.

## Character

No character GLB shipped — use the temporary procedural character.
`char_parts.glb` (Cinderlight, original Blender kit) is Draco-compressed,
has no skin/animations, overlapping variants (3 hairs, sleeves, vest/coat),
most parts baked at origin with no joint pivots, and needs Cinderlight's
custom `_BONEA/_BONEB/_BONEW` skinning code; not practical as a simple
animated-by-code character for this test. No supplied character in asset-city.

## Colliders

`public/map/colliders.json`: 514 oriented boxes `{"x","z","w","d","ry"}` from
building_registry.json (518 buildings) with centres corrected using the real
asset bounds from placements.json (origins are not always centred), footprint
shrunk to 94% for eaves/overhangs. `w` is along local x, `d` along local z,
`ry` is Three.js rotation.y (world = [lx*cos+lz*sin, -lx*sin+lz*cos]).
Excluded 4: Mira cafe (open front), Chinese market, port yard and basketball
court (open sites a solid box would wrongly block). Ryan house IS included;
verified spawn, car and cafe marker are inside no collider (house centre
itself is, as expected). Trees/props/parked cars have no colliders in v1.

## Verification

Every output GLB re-parsed with gltf-transform + MeshoptDecoder
(`tools/asset-pipeline/verify.mjs`): all OK, 0 external textures, max texture
512 px, house/cafe nodes present, baked car absent. Chunk bounds in the
manifest are computed from source geometry + node transforms (getBounds does
not expand GPU instances, and layout is unchanged). No visual render was done
in this pipeline pass — bounds/node checks only.

## Risks

- Simplification is lossy and was not visually rendered here: detailed city
  buildings and trees may show collapsed small detail up close; check the
  first phone/browser preview, especially house (03), cafe (11) and jungle.
- City chunks are still 160k-526k drawn tris (topology/UV seams limit the
  simplifier). Load only nearby chunks and keep draw distance modest;
  loading all 13 at once (~4.2M tris) will likely be slow/OOM on a phone.
- 256 px alpha textures will look soft up close. Instanced meshes frustum-cull
  as whole batches (fine at chunk scale).
- Colliders are footprint boxes: no door gaps, stairs, bridges, trees or
  water collision; ground is assumed flat y=0 (house hill/cove decor exists
  visually near spawn).
- Licences: UNKNOWN assets and Sketchfab Standard Chinese market remain —
  **private repo only**, see CREDITS_AND_LICENCES.md.

Pipeline scripts: `tools/asset-pipeline/build.mjs`, `finalize.py`,
`verify.mjs`, `results.json` (uses existing gltf-transform/meshoptimizer/sharp
from cinderlight-run-fix; nothing downloaded).

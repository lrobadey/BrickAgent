import * as T from 'three';

// Image-only stage presets. Keep camera fitting, geometry, and the cached reflection
// atlas in the shared viewer; changing lights does not change the model.
const presets = {
  daylight: {
    backdrop:0x53615c, direct: 2.22, directColor:0xffecd1, dir:[.23,1.27,1.18],
    sky:0xd6e7ff, ground:0xa58a67, hemi:.90, environment:.35, bounce:.24,
    bounceColor:0xe1cba8, bounceDir:[.9,.43,-.42], opacity:.49, contact:.16, roughness:.34,
    mapSize:1024, radius:1.85, strength:.96, exposure:.94
  },
  studio: {
    backdrop:0x586668, direct:1.93, directColor:0xfff6e9, dir:[.82,1.64,1.32],
    sky:0xe7f1ff, ground:0xa8a198, hemi:.85, environment:.51, bounce:.23,
    bounceColor:0xe0e7ff, bounceDir:[-.82,.36,-.53], opacity:.38, contact:.23, roughness:.37,
    mapSize:1024, radius:2.4, strength:.94, exposure:.97
  },
};

export const DEFAULT_LIGHTING = 'refined';
export const LIGHTING_MODES = Object.freeze(['original', 'studio', 'daylight', 'refined', 'lite']);

export function validateLighting(name) {
  if (!LIGHTING_MODES.includes(name)) {
    throw new RangeError(`Unknown lighting mode: ${name}. Choose ${LIGHTING_MODES.join(', ')}.`);
  }
  return name;
}

// Call once, after the fully detailed static model is loaded and before any shots.
// A single fitted depth map serves all camera angles in the batch.
export function applyScreenshotLighting(viewer, name = DEFAULT_LIGHTING) {
  validateLighting(name);
  if (name === 'original') return; // Exact legacy path: no scene or renderer changes.
  const p = presets[name === 'refined' || name === 'lite' ? 'studio' : name];
  const {scene, renderer} = viewer;
  const b = new T.Box3();
  const opaque = [];
  const opaqueBounds = new T.Box3();
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (!o.isMesh) return;
    b.expandByObject(o);
    if (!o.material.transparent) {
      opaque.push(o);
      opaqueBounds.expandByObject(o);
    }
  });
  if (b.isEmpty() || b.getSize(new T.Vector3()).lengthSq() === 0) return;

  renderer.toneMappingExposure = p.exposure;
  scene.background = new T.Color(p.backdrop);
  scene.environmentIntensity = p.environment;
  // The fixed reflection environment is unchanged; use a sky/ground diffuse
  // approximation and a low-power bounce light rather than tracing extra rays.
  for (const light of scene.children.filter(o => o.isLight)) scene.remove(light);
  scene.add(new T.HemisphereLight(p.sky, p.ground, p.hemi));
  const center = b.getCenter(new T.Vector3());
  const size = b.getSize(new T.Vector3());
  const extent = size.length();
  const sun = new T.DirectionalLight(p.directColor, p.direct);
  sun.position.set(...p.dir).normalize().multiplyScalar(extent * 1.15).add(center);
  sun.target.position.copy(center);
  scene.add(sun, sun.target);

  // Do not give clear pieces an opaque shadow or ground-contact silhouette.
  // Transparencies retain their original material properties.
  const shadowSize = Math.min(p.mapSize, renderer.capabilities.maxTextureSize);
  if (opaque.length && shadowSize >= 128) {
    for (const mesh of opaque) {
      mesh.material.roughness = p.roughness;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    const floorCenter = opaqueBounds.getCenter(new T.Vector3());
    const floorSize = opaqueBounds.getSize(new T.Vector3());
    const floor = new T.Mesh(new T.PlaneGeometry(extent * 15, extent * 15),
      new T.ShadowMaterial({color:0x101918,opacity:p.opacity}));
    // A broad analytic contact falloff keeps the stage grounded even when the
    // main cast shadow falls behind it. It is feathered around the floor footprint.
    floor.material.onBeforeCompile=shader=>{
      shader.uniforms.floorCenter={value:new T.Vector2(floorCenter.x,floorCenter.z)};
      shader.uniforms.floorHalfSize={value:new T.Vector2(floorSize.x*.5,floorSize.z*.5)};
      shader.uniforms.floorContact={value:p.contact};
      shader.vertexShader='varying vec2 floorXZ;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\nfloorXZ=(modelMatrix*vec4(position,1.0)).xz;');
      shader.fragmentShader='varying vec2 floorXZ; uniform vec2 floorCenter, floorHalfSize; uniform float floorContact;\n'
        +shader.fragmentShader.replace(
        'opacity * ( 1.0 - getShadowMask() )',
        '1.0 - (1.0 - opacity * (1.0 - getShadowMask())) * (1.0 - floorContact * (1.0 - smoothstep(0.0, 38.0, length(max(abs(floorXZ - floorCenter) - floorHalfSize, vec2(0.0))))))');
    };
    floor.name='Infinite shadow catcher';
    floor.rotation.x=-Math.PI/2;
    floor.position.set(center.x,b.min.y-.28,center.z);
    floor.receiveShadow=true;
    scene.add(floor);
    sun.castShadow=true;
    sun.shadow.mapSize.set(shadowSize,shadowSize);
    sun.shadow.radius=p.radius;
    sun.shadow.intensity=p.strength;
    sun.shadow.normalBias=.61;
    sun.shadow.bias=-.00024;
    scene.updateMatrixWorld(true);
    sun.shadow.updateMatrices(sun);
    const points=[];
    for (const x of [b.min.x,b.max.x])
      for (const y of [b.min.y,b.max.y])
        for (const z of [b.min.z,b.max.z])
          points.push(new T.Vector3(x,y,z).applyMatrix4(sun.shadow.camera.matrixWorldInverse));
    const f=new T.Box3().setFromPoints(points);
    const margin=extent*.04;
    const camera=sun.shadow.camera;
    Object.assign(camera,{left:f.min.x-margin,right:f.max.x+margin,bottom:f.min.y-margin,
      top:f.max.y+margin,near:Math.max(.1,-f.max.z-margin),far:-f.min.z+extent*.3});
    camera.updateProjectionMatrix();
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFShadowMap;
    renderer.shadowMap.autoUpdate=false;
    renderer.shadowMap.needsUpdate=true;
  }
  const bounce=new T.DirectionalLight(p.bounceColor,p.bounce);
  bounce.position.set(...p.bounceDir).normalize().multiplyScalar(extent).add(center);
  bounce.target.position.copy(center);
  scene.add(bounce,bounce.target);
}

import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { supportsRefined, createRefinedTarget, finish } from './abs-materials.mjs';

function capability({float=true,samples=[4],complete=true,error=0,throwOnSet=false}={}) {
  const gl={RENDERBUFFER:1,RGBA16F:2,SAMPLES:3,FRAMEBUFFER:4,FRAMEBUFFER_COMPLETE:5,NO_ERROR:0,
    getExtension:()=>float?{}:null,getInternalformatParameter:()=>samples,
    checkFramebufferStatus:()=>complete?5:6,getError:()=>error};
  const calls=[];
  const renderer={getContext:()=>gl,setRenderTarget:t=>{
    calls.push(t);if(t&&throwOnSet)throw Error('allocation');
  }};
  return {renderer,gl,calls};
}
test('Refined capability requires both half-float color and four-sample support',()=>{
  assert.equal(supportsRefined(capability().gl),true);
  assert.equal(supportsRefined(capability({float:false}).gl),false);
  assert.equal(supportsRefined(capability({samples:[2]}).gl),false);
  assert.equal(supportsRefined({}),false);
});
test('Refined target probes actual completeness, failure clears target for Lite fallback',()=>{
  for(const options of [{float:false},{samples:[2]},{complete:false},{error:1},{throwOnSet:true}]){
    const c=capability(options);assert.equal(createRefinedTarget(c.renderer,1440,960),null);
    if(c.calls.length)assert.equal(c.calls.at(-1),null);
  }
  const c=capability();const h=createRefinedTarget(c.renderer,1440,960);
  assert.equal(h.samples,4);assert.equal(h.texture.type,T.HalfFloatType);
  assert.equal(h.texture.colorSpace,T.LinearSRGBColorSpace);h.dispose();
});
function instance(part,material){
  const g=new T.BoxGeometry(20,8,20).translate(0,4,0).toNonIndexed();
  g.computeBoundingBox();g.userData.studyPart=part;
  const mesh=new T.InstancedMesh(g,material,1);mesh.setMatrixAt(0,new T.Matrix4());
  return mesh;
}
for(const mode of ['refined','lite'])test(mode+' handles opaque, unrecognized shapes, transparent, chrome without mutating positions or normals',()=>{
  const physical=new T.MeshStandardMaterial({color:0xabcdef});
  const clearMaterial=new T.MeshStandardMaterial({transparent:true,opacity:.45,roughness:.31});
  const chromeMaterial=new T.MeshStandardMaterial({metalness:1,roughness:.2});
  const scene=new T.Scene();
  const standard=instance('3024.dat',physical),tile=instance('3068b.dat',physical),
    slope=instance('54200.dat',physical),unknown=instance('unrecognized.dat',physical),
    clear=instance('3001.dat',clearMaterial),chrome=instance('3001.dat',chromeMaterial);
  scene.add(standard,tile,slope,unknown,clear,chrome);
  const old=scene.children.map(m=>[m.geometry.attributes.position.array.slice(),m.geometry.attributes.normal.array.slice()]);
  const report=finish(scene,mode);
  assert.equal(standard.material.roughness,.46);assert.equal(tile.material.roughness,.39);assert.equal(slope.material.roughness,.54);
  assert.equal(standard.material.color.getHex(),physical.color.getHex());
  assert.equal(clear.material,clearMaterial);assert.equal(chrome.material,chromeMaterial);
  assert.equal(clear.material.roughness,.31);assert.equal(chrome.material.roughness,.2);
  assert.equal(clear.geometry.attributes.studyUV,undefined);assert.equal(chrome.geometry.attributes.studyUV,undefined);
  assert.ok(standard.geometry.attributes.studyEdgeBox.array.some(n=>n>0));
  assert.ok(unknown.geometry.attributes.studyEdgeBox.array.every(n=>n===0));
  assert.ok(slope.geometry.attributes.studyEdgeBox.array.every(n=>n===0));
  assert.ok(Number.isFinite(unknown.geometry.attributes.studyUV.array[0]));
  assert.equal(report.geometries,4);
  assert.equal(!!report.texture,mode==='refined');
  for(let i=0;i<scene.children.length;i++){
    const m=scene.children[i];assert.deepEqual(m.geometry.attributes.position.array,old[i][0]);
    assert.deepEqual(m.geometry.attributes.normal.array,old[i][1]);
    assert.deepEqual(m.instanceMatrix.array,new Float32Array(new T.Matrix4().elements));
  }
});
test('Explicit legacy lighting modes do not touch ABS materials or geometry',()=>{
  for(const mode of ['original','studio','daylight']){
    const m=new T.MeshStandardMaterial();const i=instance('3001.dat',m);const scene=new T.Scene();scene.add(i);
    assert.equal(finish(scene,mode),undefined);assert.equal(i.material,m);assert.equal(i.geometry.attributes.studyUV,undefined);
  }
});

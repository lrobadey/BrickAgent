import * as T from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {cachedStudio} from './studio-cache.mjs';

export const isABSMode = mode=>mode==='refined'||mode==='lite';
export function supportsRefined(gl){
  try { return !!gl.getExtension('EXT_color_buffer_float') && Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES)||[]).some(n=>n>=4); } catch { return false; }
}
// Allocate and verify the actual multisample half-float target before applying any new material.
export function createRefinedTarget(renderer,width,height){
  const gl=renderer.getContext();
  if(!supportsRefined(gl))return null;
  const target=new T.WebGLRenderTarget(width,height,{samples:4,type:T.HalfFloatType,colorSpace:T.LinearSRGBColorSpace});
  try {
    renderer.setRenderTarget(target);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE && gl.getError()===gl.NO_ERROR)return target;
  } catch { /* a driver/allocation failure may select the documented Lite fallback */ }
  renderer.setRenderTarget(null);
  target.dispose();
  return null;
}
export function studioFor(mode) {
  if (!isABSMode(mode)) return cachedStudio;
  return (renderer, _generate) => {
    return cachedStudio(renderer,()=>{
        const room=new RoomEnvironment();
        room.traverse(o=>{
          if (!o.isMesh || !(o.material.emissiveIntensity>1)) return;
          const scales=o.scale.toArray();
          const thin=scales.indexOf(Math.min(...scales));
          for (let i=0;i<3;i++) if(i!==thin) scales[i]*=1.38;
          o.scale.set(...scales);
          o.material.emissiveIntensity*=.58;
        });
        const pmrem=new T.PMREMGenerator(renderer);
        const rt=pmrem.fromScene(room,.07);
        pmrem.dispose();room.dispose();
        return rt;
    },'abs-broad-v1');
  };
}
function materialTuning(scene){
  // Physically appropriate ABS dielectric; retain existing material categories.
  scene.environmentIntensity=.58;
  for (const o of scene.children) if(o.isDirectionalLight && o.castShadow) o.intensity=1.72;
  for (const o of scene.children) if(o.isHemisphereLight) o.intensity=.93;
}
function makeTexture(){
  // Periodic lightly correlated random height field, then encode its finite differences.
  const n=256, h=new Float32Array(n*n), q=new Uint8Array(n*n*4);
  let seed=751533;
  function rand(){seed=(Math.imul(seed,1664525)+1013904223)|0;return (seed>>>0)/4294967296;}
  for(let i=0;i<h.length;i++)h[i]=rand()*2-1;
  const idx=(x,y)=>(y+n)%n*n+(x+n)%n;
  const blur=new Float32Array(h.length);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++)blur[idx(x,y)]=(2*h[idx(x,y)]+h[idx(x+1,y)]+h[idx(x-1,y)]+h[idx(x,y+1)]+h[idx(x,y-1)])/6;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    let i=idx(x,y), dx=(blur[idx(x+1,y)]-blur[idx(x-1,y)])*.7, dy=(blur[idx(x,y+1)]-blur[idx(x,y-1)])*.7;
    q[i*4]=Math.round(127.5*(1+dx));q[i*4+1]=Math.round(127.5*(1+dy));
    q[i*4+2]=Math.round(127.5*(1+blur[i]));q[i*4+3]=255;
  }
  const tex=new T.DataTexture(q,n,n,T.RGBAFormat,T.UnsignedByteType);
  tex.colorSpace=T.NoColorSpace;tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.generateMipmaps=true;tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
  tex.needsUpdate=true;return tex;
}
const polished=new Set(['2431.dat','3068b.dat','3069b.dat','3070b.dat','87079.dat','6636.dat','63864.dat','4162.dat','25269.dat']);
const textured=new Set(['54200.dat','85984.dat','3039.dat','3040b.dat','3298.dat','4286.dat','6141.dat','98138.dat','24866.dat','32607.dat','59900.dat']);
const boxes=new Set(['3001.dat','3002.dat','3003.dat','3004.dat','3005.dat','3006.dat','3007.dat','3008.dat','3009.dat','3010.dat','3020.dat','3021.dat','3022.dat','3023.dat','3024.dat','3029.dat','3031.dat','3032.dat','3033.dat','3034.dat','3035.dat','3036.dat','3070b.dat','3068b.dat','3069b.dat','3622.dat','3623.dat','3666.dat','3710.dat','3795.dat','3832.dat','3958.dat','4282.dat','6111.dat','6112.dat','2431.dat','63864.dat','6636.dat','87079.dat','4162.dat','3460.dat','2445.dat','2456.dat','2465.dat','92438.dat']);
function attrs(g,part,edge){
  const pos=g.attributes.position;const uv=new Float32Array(pos.count*2);
  // One projection per source triangle: no triplanar fragment burden. Generate at part level.
  for(let i=0;i<pos.count;i+=3){
    const ax=pos.getX(i+1)-pos.getX(i),ay=pos.getY(i+1)-pos.getY(i),az=pos.getZ(i+1)-pos.getZ(i);
    const bx=pos.getX(i+2)-pos.getX(i),by=pos.getY(i+2)-pos.getY(i),bz=pos.getZ(i+2)-pos.getZ(i);
    const nx=Math.abs(ay*bz-az*by),ny=Math.abs(az*bx-ax*bz),nz=Math.abs(ax*by-ay*bx);
    for(let j=i;j<Math.min(i+3,pos.count);j++){
      uv[j*2]=(nx>ny&&nx>nz?pos.getZ(j):pos.getX(j))/24;
      uv[j*2+1]=(ny>=nx&&ny>=nz?pos.getZ(j):pos.getY(j))/24;
    }
  }
  g.setAttribute('studyUV',new T.BufferAttribute(uv,2));
  if(edge){
    // Bounding dims of the rectangular shell. The top body plane of standard LDraw plates/bricks is y=0.
    const b=g.boundingBox;const enabled=boxes.has(part)&&b.max.y>0&&b.min.y<=0;
    const edgeBox=new Float32Array(pos.count*4);
    if(enabled)for(let i=0;i<pos.count;i++)edgeBox.set([Math.max(Math.abs(b.min.x),Math.abs(b.max.x)),b.max.y,Math.max(Math.abs(b.min.z),Math.abs(b.max.z)),1],i*4);
    g.setAttribute('studyEdgeBox',new T.BufferAttribute(edgeBox,4));
  }
}
function patch(m,tex,edge,lite=false){
  m.onBeforeCompile=shader=>{
    if(!lite)shader.uniforms.absSurface={value:tex};
    shader.vertexShader='attribute vec2 studyUV; varying vec2 vStudyUV;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvStudyUV=studyUV;');
    let fsHead=lite?'':'uniform sampler2D absSurface; varying vec2 vStudyUV;\n';
    if(edge){
      shader.vertexShader='attribute vec4 studyEdgeBox; varying vec4 vEdgeBox; varying vec3 vLocal; varying vec3 vStudyX; varying vec3 vStudyY; varying vec3 vStudyZ;\n'+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      vEdgeBox=studyEdgeBox;vLocal=position;mat3 basis=mat3(modelViewMatrix);
      #ifdef USE_INSTANCING
        basis*=mat3(instanceMatrix);
      #endif
      vStudyX=normalize(basis[0]);vStudyY=normalize(basis[1]);vStudyZ=normalize(basis[2]);`);
      fsHead+='varying vec4 vEdgeBox; varying vec3 vLocal; varying vec3 vStudyX; varying vec3 vStudyY; varying vec3 vStudyZ;\n';
    }
    shader.fragmentShader=fsHead+shader.fragmentShader;
    if(!lite)shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
      vec4 microData=texture2D(absSurface,vStudyUV);
      roughnessFactor=clamp(roughnessFactor+(microData.b-.5)*.085,.3,.75);`);
    let normals=lite?'':`
      // One packed sample and a compact derivative tangent frame. Mipmaps fade grain at distance.
      vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition);
      vec2 s0=dFdx(vStudyUV),s1=dFdy(vStudyUV);
      vec3 t0=cross(q1,normal),t1=cross(normal,q0);
      vec3 u=t0*s0.x+t1*s1.x,v=t0*s0.y+t1*s1.y;
      float tangentScale=inversesqrt(max(1.e-12,max(dot(u,u),dot(v,v))));
      normal=normalize(normal+(u*(2.*microData.r-1.)+v*(2.*microData.g-1.))*tangentScale*.12);`;
    if(edge) normals+=`
      // Analytic normal-only edge treatment. No geometry, placement, collider, or silhouette alteration.
      if(vEdgeBox.w>.5){
        vec3 nL=vec3(dot(nonPerturbedNormal,vStudyX),dot(nonPerturbedNormal,vStudyY),dot(nonPerturbedNormal,vStudyZ));
        const float width=.65; // 0.26 mm, a test visual radius; not a measured mold dimension.
        float xDist=max(0.,vEdgeBox.x-abs(vLocal.x));
        float zDist=max(0.,vEdgeBox.z-abs(vLocal.z));
        float ty=abs(vLocal.y),by=abs(vLocal.y-vEdgeBox.y);
        float wX=(1.-smoothstep(.0,width,xDist))*(1.-abs(nL.x));
        float wZ=(1.-smoothstep(.0,width,zDist))*(1.-abs(nL.z));
        float wY=(1.-smoothstep(.0,width,min(ty,by)))*(1.-abs(nL.y));
        float body=step(-.05,vLocal.y)*step(vLocal.y,vEdgeBox.y+.05);
        vec3 change=(sign(vLocal.x)*wX*vStudyX+sign(vLocal.z)*wZ*vStudyZ+(ty<by?-1.:1.)*wY*vStudyY)*body;
        normal=normalize(normal+.68*change);
      }`;
    shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+normals);
  };
  m.customProgramCacheKey=()=>lite?'abs-lite-v1':edge?'abs-refined-v1':'abs-refined-micro-v1';
  m.needsUpdate=true;
}
export function finish(scene,mode){
  if(!isABSMode(mode))return;
  materialTuning(scene);
  const lite=mode==='lite';
  const edge=true;
  const tex=lite?null:makeTexture();
  const mats=new Set(),geom=new Set(),finishCache=new Map();
  // Viewer only builds InstancedMesh groups for actual parts, and root is shared.
  scene.traverse(o=>{
    if(!o.isInstancedMesh||o.material.transparent||o.material.metalness>.5) return;
    {
      const id=o.geometry.userData.studyPart||'';
      const r=polished.has(id) ? .39 : textured.has(id) ? .54 : .46;
      const key=o.material.id+'|'+r;
      if(!finishCache.has(key)){const m=o.material.clone();m.roughness=r;patch(m,tex,edge,lite);finishCache.set(key,m);}
      o.material=finishCache.get(key);
    }
    mats.add(o.material);
    if(!geom.has(o.geometry)){
      geom.add(o.geometry);
      attrs(o.geometry,o.geometry.userData.studyPart||'',edge);
    }
  });
  return {materials:mats.size,geometries:geom.size,texture:tex};
}

// Node-only lossless cache of the fixed studio's original linear half-float CubeUV atlas.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import * as THREE from 'three';

const digest = b => createHash('sha256').update(b).digest('hex');
const W = 768, H = 1024, VALUES = W * H * 4, BYTES = VALUES * 2;

function dataTexture(raw) {
  const data = new Uint16Array(Uint8Array.from(raw).buffer);
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType,
    THREE.CubeUVReflectionMapping, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping,
    THREE.LinearFilter, THREE.LinearFilter, 1, THREE.LinearSRGBColorSpace);
  tex.name = 'PMREM.cubeUv';
  tex.needsUpdate = true;
  return tex;
}
export function cachedStudio(renderer, generate, variant = 'original') {
  if (process.env.BRICKAGENT_LIGHT_CACHE === '0') return generate().texture;
  const gl = renderer.getContext();
  let filename;
  try {
    const driver = gl.getParameter(gl.VERSION);
    const hw = gl.getParameter(gl.RENDERER);
    // Only enable persistence for the explicitly tested backend. Other GPU/driver
    // combinations use original lighting unless validated independently.
    if (!hw.includes('llvmpipe')) return generate().texture;
    const key = digest(JSON.stringify([
      'studio-v1', variant, THREE.REVISION, process.platform, process.arch, os.endianness(),
      driver, hw, gl.getParameter(gl.VENDOR), gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
      (gl.getSupportedExtensions() || []).sort(),
      ...['viewer.js', 'studio-cache.mjs', 'package-lock.json', ...(variant === 'original' ? [] : ['abs-materials.mjs'])].map(f => digest(fs.readFileSync(new URL(f, import.meta.url)))),
      ...Object.keys(process.env).filter(k => /^(MESA|GALLIUM|LP_|LIBGL|EGL_|__EGL)/.test(k) && k !== 'MESA_SHADER_CACHE_DISABLE')
        .sort().map(k => [k,process.env[k]]),
    ]));
    const dir = process.env.BRICKAGENT_LIGHT_CACHE || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'brickagent', 'studio');
    filename = path.join(dir, key + '.bin');
    const bytes = fs.readFileSync(filename);
    const raw = bytes.subarray(64);
    if (raw.length === BYTES && bytes.subarray(0,64).toString('ascii') === digest(raw)) return dataTexture(raw);
  } catch { /* miss, old or corrupt cache: regenerate */ }

  const target = generate();
  if (!filename || target.width !== W || target.height !== H ||
      target.texture.type !== THREE.HalfFloatType || target.texture.format !== THREE.RGBAFormat) return target.texture;
  try {
    const data = new Uint16Array(VALUES);
    if (gl.getError() !== gl.NO_ERROR) return target.texture;
    renderer.readRenderTargetPixels(target, 0, 0, W, H, data);
    if (gl.getError() !== gl.NO_ERROR || !data.some(v => v !== 0)) return target.texture;
    const raw = Buffer.from(data.buffer);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const temp = filename + '.' + randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, Buffer.concat([Buffer.from(digest(raw), 'ascii'), raw]), {flag:'wx'});
      fs.renameSync(temp, filename);
    } finally { try { fs.unlinkSync(temp); } catch {} }
  } catch { /* unwritable or unsupported readback: preserve original target */ }
  return target.texture;
}

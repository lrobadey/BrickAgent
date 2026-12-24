import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { applyScreenshotLighting, DEFAULT_LIGHTING, validateLighting } from './screenshot-lighting.mjs';
import { studioFor, finish, createRefinedTarget } from './abs-materials.mjs';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import * as T from 'three';
import { createWebGL2Context } from 'webgl-node';
import { PNG } from 'pngjs';
import { createViewer } from './viewer.js';
import { LoadingManager, WebGLRenderTarget, SRGBColorSpace } from 'three';
import { LDrawLoader } from './LDrawLoader.js';
const args = process.argv.slice(2);
// Explicit slow backend. The existing raster path remains unchanged.
if (args[0] === '--lighting' && args[1] === 'gallery') {
  const gallery = fileURLToPath(new URL('../gallery.py', import.meta.url));
  const rest = args.slice(2);
  let gargs;
  if (rest[0] === '--batch') {
    const [, input, width, height, palette, ldraw, shots] = rest;
    gargs = [input, '--batch', shots, '--width', width, '--height', height, '--palette', palette];
    if (ldraw) gargs.push('--ldraw', ldraw);
  } else {
    const [input, output, az, el, width, height, palette, ldraw] = rest;
    gargs = [input, output, '--width', width, '--height', height, '--palette', palette];
    if (az != null && az !== '') gargs.push('--az', az);
    if (el != null && el !== '') gargs.push('--el', el);
    if (ldraw) gargs.push('--ldraw', ldraw);
  }
  if (gargs.some(a => a == null)) throw new Error('Incomplete Gallery arguments');
  const result = spawnSync(process.env.BRICKAGENT_PYTHON || 'python3', [gallery, ...gargs], {stdio:'inherit'});
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const lighting = validateLighting(args[0] === '--lighting'
  ? args.splice(0, 2)[1] : DEFAULT_LIGHTING);
const batch = args[0] === '--batch';
const [input, width, height, palette, ldraw = ''] = batch
  ? args.slice(1, 6) : [args[0], args[4], args[5], args[6], args[7]];
const shots = batch ? JSON.parse(fs.readFileSync(args[6], 'utf8'))
  : [{output: args[1], az: args[2], el: args[3]}];
const [w, h] = [width, height].map(Number);
if (![w, h].every(v => Number.isSafeInteger(v) && v > 0)) {
  throw new RangeError('width and height must be positive integer pixels');
}
if (!Array.isArray(shots) || !shots.length || !shots.every(s =>
  typeof s.output === 'string' && s.output.length &&
  [s.az,s.el].every(v => v == null || v === '' || Number.isFinite(Number(v))))) {
  throw new RangeError('az and el must be finite degrees or omitted');
}

// Three.js emits browser progress events while reading files in Node.
globalThis.ProgressEvent ??= class extends Event {
  constructor(type, init) {
    super(type);
    Object.assign(this, init);
  }
};
const manager = new LoadingManager().setURLModifier(file =>
  `data:text/plain;base64,${fs.readFileSync(file).toString('base64')}`,
);
const loader = new LDrawLoader(manager).setPartsLibraryPath(ldraw ? `${ldraw}/` : '');
const { canvas, gl, destroy } = createWebGL2Context(w, h);
const container = { clientWidth: w, clientHeight: h, appendChild() {} };
const viewer = createViewer(container, { canvas, context: gl, interactive: false, studioEnvironment: studioFor(lighting) });
await viewer.load(fs.readFileSync(input, 'utf8'), JSON.parse(fs.readFileSync(palette, 'utf8')).colors, loader);
let mode = lighting;
let hdr = null;
if (mode === 'refined') {
  hdr = createRefinedTarget(viewer.renderer, w, h);
  if (!hdr) {
    mode = 'lite';
    console.warn('Refined HDR target unavailable; using Lite ABS screenshot finish.');
  }
}
applyScreenshotLighting(viewer, mode);
finish(viewer.scene, mode);
const target = new WebGLRenderTarget(w, h, { samples: hdr ? 0 : 4, depthBuffer: !hdr });
target.texture.colorSpace = hdr ? T.NoColorSpace : SRGBColorSpace;
const out = hdr ? new OutputPass() : null;
if (hdr) {
  viewer.renderer.toneMapping = T.NeutralToneMapping;
  viewer.renderer.toneMappingExposure = 1.31;
}
const stride = w * 4, pixels = Buffer.alloc(stride * h);
for (const {output, az, el} of shots) {
  viewer.frame(az == null || az === '' ? undefined : Number(az), el == null || el === '' ? undefined : Number(el));
  viewer.renderer.setRenderTarget(hdr || target);
  viewer.render();
  if (out) out.render(viewer.renderer, target, hdr);
  viewer.renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    pixels.copy(png.data, (h - 1 - y) * stride, y * stride, (y + 1) * stride);
  }
  fs.writeFileSync(output, PNG.sync.write(png));
}
if (hdr) hdr.dispose();
if (out) out.dispose();
target.dispose();
destroy();

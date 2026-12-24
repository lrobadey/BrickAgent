import fs from 'node:fs';
import { applyScreenshotLighting, DEFAULT_LIGHTING, validateLighting } from './screenshot-lighting.mjs';
import { cachedStudio } from './studio-cache.mjs';
import { createWebGL2Context } from 'webgl-node';
import { PNG } from 'pngjs';
import { createViewer } from './viewer.js';
import { LoadingManager, WebGLRenderTarget, SRGBColorSpace } from 'three';
import { LDrawLoader } from './LDrawLoader.js';
const args = process.argv.slice(2);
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
const viewer = createViewer(container, { canvas, context: gl, interactive: false, studioEnvironment: cachedStudio });
await viewer.load(fs.readFileSync(input, 'utf8'), JSON.parse(fs.readFileSync(palette, 'utf8')).colors, loader);
applyScreenshotLighting(viewer, lighting);
const target = new WebGLRenderTarget(w, h, { samples: 4 });
target.texture.colorSpace = SRGBColorSpace;
const stride = w * 4, pixels = Buffer.alloc(stride * h);
for (const {output, az, el} of shots) {
  viewer.frame(az == null || az === '' ? undefined : Number(az), el == null || el === '' ? undefined : Number(el));
  viewer.renderer.setRenderTarget(target);
  viewer.render();
  viewer.renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    pixels.copy(png.data, (h - 1 - y) * stride, y * stride, (y + 1) * stride);
  }
  fs.writeFileSync(output, PNG.sync.write(png));
}
target.dispose();
destroy();

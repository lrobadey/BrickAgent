// Export existing native LDraw mesh geometry for the optional Cycles backend.
// No WebGL context, rendered screenshot, part substitution, or proxy geometry.
import fs from 'node:fs';
import * as T from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { LDrawLoader } from './LDrawLoader.js';
import { readMPD, geometry } from './viewer.js';

const [input, output, paletteFile, ldraw = ''] = process.argv.slice(2);
if (!input || !output || !paletteFile) throw new Error('Usage: gallery-export.mjs model.mpd out.glb colors.json [ldraw]');
globalThis.ProgressEvent ??= class extends Event {
  constructor(type, init) { super(type); Object.assign(this, init); }
};
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(value => {
      this.result = value;
      this.onloadend?.();
    });
  }
};
const manager = new T.LoadingManager().setURLModifier(file =>
  'data:text/plain;base64,' + fs.readFileSync(file).toString('base64'),
);
const loader = new LDrawLoader(manager).setPartsLibraryPath(ldraw ? ldraw + '/' : '');
const palette = JSON.parse(fs.readFileSync(paletteFile, 'utf8')).colors;
const {files, placements} = readMPD(fs.readFileSync(input, 'utf8'));
if (!placements.length) throw new Error('Empty MPD');
const parts = await geometry(files, new Set(placements.map(p => p.name)), palette, loader);
const colors = new Map(palette.map(p => [p.code,p]));
const materials = new Map();
const root = new T.Group();
root.name = 'LDrawAssembly';
root.rotation.x = Math.PI;
root.scale.setScalar(.0004); // 1 LDraw unit is 0.4 mm; glTF units are meters
for (const part of placements) {
  for (const piece of parts.get(part.name)) {
    const code = piece.code === 16 ? part.color : piece.code;
    const color = colors.get(code);
    const opacity = (color?.alpha ?? 255) / 255;
    if (!materials.has(code)) {
      materials.set(code, new T.MeshStandardMaterial({
        name: 'LDraw ' + code,
        color: code >= 0x2000000 ? code & 0xffffff : color?.hex || '#9ba19d',
        roughness: .42,
        metalness: color?.material === 'chrome' ? 1 : 0,
        opacity,
        transparent: opacity < 1,
        depthWrite: opacity === 1,
      }));
    }
    // Ordinary nodes sharing meshes avoid requiring a glTF instancing extension.
    const mesh = new T.Mesh(piece.geometry, materials.get(code));
    mesh.name = part.name;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(part.matrix);
    root.add(mesh);
  }
}
const result = await new GLTFExporter().parseAsync(root, {binary:true, trs:false, onlyVisible:false});
fs.writeFileSync(output, Buffer.from(result));
console.log('Gallery export: ' + placements.length + ' native placements, ' + root.children.length + ' geometry nodes');

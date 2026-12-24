import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import { applyScreenshotLighting, DEFAULT_LIGHTING } from './screenshot-lighting.mjs';

function fixture({clear = false, maxTextureSize = 4096} = {}) {
  const scene = new T.Scene();
  scene.background = new T.Color(0x000000);
  const material = new T.MeshStandardMaterial({color: 0xbc3822, transparent: clear, opacity: clear ? .5 : 1});
  const mesh = new T.Mesh(new T.BoxGeometry(80, 24, 40), material);
  scene.add(mesh, new T.HemisphereLight(0xffffff, 0x555566, 1));
  const renderer = {toneMappingExposure: 1, capabilities: {maxTextureSize}, shadowMap: {enabled: false, autoUpdate: true}};
  return {scene, renderer, mesh, material};
}
test('original does not touch the scene, material or shadow map', () => {
  const view = fixture();
  const oldScene = view.scene.children.slice();
  applyScreenshotLighting(view, 'original');
  assert.deepEqual(view.scene.children, oldScene);
  assert.equal(view.scene.background.getHex(), 0x000000);
  assert.equal(view.material.roughness, 1);
  assert.equal(view.renderer.shadowMap.enabled, false);
});
test('refined base stage defaults to one fitted static shadow map and preserves palette', () => {
  const view = fixture();
  assert.equal(DEFAULT_LIGHTING, 'refined');
  applyScreenshotLighting(view);
  assert.equal(view.scene.background.getHex(), 0x586668);
  assert.equal(view.material.color.getHex(), 0xbc3822);
  assert.equal(view.mesh.castShadow, true);
  assert.equal(view.mesh.receiveShadow, true);
  const lights = view.scene.children.filter(o => o.isLight && o.castShadow);
  assert.equal(lights.length, 1);
  const shadow = lights[0].shadow;
  assert.equal(shadow.mapSize.x, 1024);
  assert.ok(shadow.camera.right > shadow.camera.left && shadow.camera.far > shadow.camera.near);
  assert.equal(view.renderer.shadowMap.enabled, true);
  assert.equal(view.renderer.shadowMap.autoUpdate, false);
  assert.equal(view.renderer.shadowMap.needsUpdate, true);
});
test('transparent-only assembly retains material properties and is lit without opaque shadows', () => {
  const view = fixture({clear: true});
  applyScreenshotLighting(view, 'daylight');
  assert.equal(view.material.opacity, .5);
  assert.equal(view.material.roughness, 1);
  assert.equal(view.mesh.castShadow, false);
  assert.ok(view.scene.children.some(o => o.isDirectionalLight));
  assert.equal(view.scene.children.some(o => o.isLight && o.castShadow), false);
  assert.equal(view.scene.getObjectByName('Infinite shadow catcher'), undefined);
  assert.equal(view.renderer.shadowMap.enabled, false);
});
test('shadow resolution is capped and unsuitable limits skip the shadow pass', () => {
  const small = fixture({maxTextureSize: 512});
  applyScreenshotLighting(small);
  assert.equal(small.scene.children.find(o => o.isLight && o.castShadow).shadow.mapSize.x, 512);
  const fallback = fixture({maxTextureSize: 64});
  applyScreenshotLighting(fallback, 'daylight');
  assert.equal(fallback.renderer.shadowMap.enabled, false);
  assert.equal(fallback.scene.background.getHex(), 0x53615c);
  assert.equal(fallback.scene.children.some(o => o.isLight && o.castShadow), false);
  assert.throws(() => applyScreenshotLighting(fallback, 'unknown'), /Unknown lighting mode/);
});

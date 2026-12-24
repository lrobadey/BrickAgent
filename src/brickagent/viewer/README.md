# Viewer
`viewer.js` supplies the shared LDraw loading, materials, instancing, lighting, and camera.
`index.html` runs it in a browser; `view.mjs` runs it in Node and saves a PNG.

`LDrawLoader.js` is three.js's LDraw loader with one performance change, under its MIT license.
Three.js itself, the native WebGL implementation (`webgl-node`), and PNG encoding (`pngjs`) come
from npm; their source and binaries are not in BrickAgent's release.
The manifest and lockfile live here. Install with Node 22.14+ (22.x) or 23.6+ and npm:

```sh
# Source checkout:
npm ci --prefix src/brickagent/viewer

# Installed Python package:
npm ci --prefix "$(python -c 'from importlib.resources import files; print(files("brickagent") / "viewer")')"
```

Node PNG output needs an EGL/GLES runtime and the C++ runtime required by `native-gles`.
On Linux, Mesa's `libegl1`, `libgles2`, `libegl-mesa0`, and `libgl1-mesa-dri` provide software
rendering when GPU drivers are unavailable. The browser uses its own WebGL implementation.

## Python
```python
from brickagent import view

view(model, "model.png")  # Softbox Studio, the default
view(model, "side.png", az=90, el=10, width=1200, height=800, lighting="daylight")
view(model, "legacy.png", lighting="original")
```

Set `BRICKAGENT_LDRAW=/path/to/ldraw`, containing the original `parts/` and `p/` directories,
or pass `ldraw=...` to `view`. `BRICKAGENT_VIEWER` is a single executable path, defaulting to
`node` on PATH. A launcher must forward arguments unchanged and make the package, model,
output, npm dependencies, and LDraw library accessible to its runtime.

Python passes these arguments separately, without shell parsing:

```text
view.mjs --lighting studio model.mpd output.png az el width height colors.json ldraw
```

Paths are absolute. An omitted `az` or `el` is an empty argument selecting the automatic angle.
Explicit angles are finite degrees; dimensions are positive integer pixels. Each call waits
for completion and releases its process and temporary files. Errors propagate to Python.
The script also accepts geometry-packed MPDs, for which the final `ldraw` argument is optional.
The leading `--lighting MODE` option is optional and defaults to `studio`; put it before the
model path (or before `--batch`). Unknown modes are rejected instead of silently substituted.

## Browser
`index.html` is an interactive viewer for people. It needs the same `npm ci` as above and must be served
over HTTP from inside the package; the model and LDraw library can live anywhere on the same server:

```sh
mkdir www && cd www
ln -s "$(python -c 'from importlib.resources import files; print(files("brickagent"))')" brickagent
ln -s /path/to/ldraw ldraw
cp /path/to/model.mpd .
python -m http.server 8000
```

Then open `http://localhost:8000/brickagent/viewer/index.html?model=/model.mpd&ldraw=/ldraw/`. The `ldraw`
URL must end in `/`. Drag to orbit, right-drag to pan, scroll to zoom, and press F to fit.

Both modes use original geometry, surface colors and transparency.
The interactive browser retains its original black background and lighting.
PNG output uses full geometry and four-sample antialiasing; its lighting is selectable. The interactive viewer uses boxes
for parts projected below three pixels. LDraw lines and conditional edges are not drawn.

## Fork: faster lossless headless rendering

This fork is based on upstream commit `b3df55e36c669b22ef089b13db1ee841907d09b3`.
The browser viewer, geometry, antialiasing, PNG compression and physical validator remain unchanged.
These optimizations apply to the Node renderer; they retain the exact original lighting as a mode:

* `view_many` keeps one assembly and WebGL context alive for multiple camera angles.
* On Mesa llvmpipe, the constant studio's 768×1024 linear half-float CubeUV reflection atlas is cached verbatim (6 MiB). Changing the source, pinned viewer dependencies, renderer/driver, relevant environment overrides, platform or byte order invalidates the cache. Corrupted data or an unwritable cache directory falls back to original rendering; other renderers use the original calculation by default.

```python
from brickagent import view, view_many
view(model, "front.png")  # studio lighting by default
view_many(model, [("front.png", 35, 22), ("side.png", 121, 29),
                  ("auto.png", None, None)], width=1600, height=1100, lighting="studio")
```

To batch from the Node CLI:

```sh
node src/brickagent/viewer/view.mjs --lighting studio --batch model.mpd 1600 1100 \
  src/brickagent/_data/v1/colors.json "$BRICKAGENT_LDRAW" shots.json
```

For example, `shots.json` is `[{"output":"front.png","az":35,"el":22},{"output":"side.png","az":121,"el":29}]`.
The cache lives under `$XDG_CACHE_HOME/brickagent/studio` (or `~/.cache/brickagent/studio`).
Set `BRICKAGENT_LIGHT_CACHE=/path/to/cache` to override the location; use `BRICKAGENT_LIGHT_CACHE=0` to opt out.

## Screenshot lighting presets

| `lighting` value | Appearance |
| --- | --- |
| `studio` (default) | Neutral, softbox-like lighting with gentle cast and contact shadows; best for model review and brick details. |
| `daylight` | Warm directional sunlight, cooler sky fill and subtle warm bounce; more directional contrast. |
| `original` | Exact previous black-background renderer, useful for matching earlier screenshots and benchmarks. |

Both new presets reuse the existing cached reflection atlas and use a single fitted 1024×1024
depth shadow map, generated once per loaded model and reused for each shot in a batch.
Diffuse sky/ground and bounce lights approximate indirect illumination, and a feathered ground
contact term anchors the model. This is not ray tracing or true global illumination: it is a
fast raster approximation. The bricks' geometry, color identifiers, and transparency are not
changed. Clear pieces do not cast solid shadows, and clear-only assemblies are still lit.
The existing reflection cache still falls back to on-the-fly generation if it is disabled,
unavailable, unwritable or corrupt. Shadow resolution is capped at the renderer's limit;
if that limit is too low, the stage keeps its lighting but skips the shadow catcher.
For strict historical fidelity, or if a renderer has problems with the new shading,
explicitly choose `original`. Rendering errors are not silently hidden.

These presets affect **headless PNG screenshots only**, not the interactive browser or
physical validation. Use the same lighting preset for every angle in a `view_many` batch.

### Local setup and verification

Install a supported Node/npm runtime, curl, tar, and EGL/GLES/Mesa libraries as above. From the repository root:

```sh
bash scripts/setup_local.sh
export BRICKAGENT_LDRAW="$PWD/.brickagent-dev/ldraw"
python3 scripts/smoke_renderer.py
node --test src/brickagent/viewer/test-lighting.mjs
```

For the Python API and physics validation, install Python 3.11 with venv/pip, then use `bash scripts/setup_local.sh --full` and follow its printed environment instructions. The setup uses npm's lockfile, the upstream LDraw snapshot pinned by Git SHA, pinned core Python package versions, and the original BrickNet physics mesh fetch command. It does not commit/download credentials or place dependency data in Git.

With the full Python dependencies installed, also run:

```sh
python scripts/smoke_python_render.py
```

### Measured results

In a cloud Linux Mesa llvmpipe benchmark, with equal full-resolution settings:

| Workload | Original | Optimized | Speedup |
|---|---:|---:|---:|
| One 763-part assembly view (median of three pairs) | 4.157 s | 2.918 s | 1.42× |
| Four 763-part assembly views | 12.892 s | 4.987 s | 2.59× |
| Three small-fixture views | 5.367 s | 1.190 s | 4.51× |

The table measures the original-lighting mode (not the new modes); the large assembly is
not included in this public repository. New shadow computation adds some render cost, particularly
for large assemblies, and timings vary by machine. Batching keeps the new static shadow map alive
rather than recomputing it for every angle. The included smoke tests generate small solid and
transparent-brick fixtures, compare independent shots against batch and cached shots by byte-for-byte
PNG hashes for each mode, check automatic and repeated angles, verify corrupted-cache recovery,
and verify that the default matches Studio. Cache behavior and image equality within each mode are
the regression checks, not a speed threshold. No images or model designs are included in these tests.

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

view(model, "model.png")  # Refined ABS, the default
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
The leading `--lighting MODE` option is optional and defaults to `refined`; put it before the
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
view(model, "front.png")  # Refined ABS by default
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
| `refined` (default) | Broader softbox reflections, finish-specific roughness, subtle molded microtexture, render-only edge glints, HDR highlight rolloff. Best for polished model review. |
| `lite` | Same broad reflections, finish-specific roughness, and edge glints. No HDR output pass or microtexture. |
| `studio` | Exact previous neutral Softbox Studio look, with gentle cast and contact shadows. |
| `daylight` | Warm directional sunlight, cooler sky fill and subtle warm bounce; more directional contrast. |
| `original` | Exact previous black-background renderer, useful for matching earlier screenshots and benchmarks. |

Studio and daylight reuse the existing cached reflection atlas. The two ABS presets use a separate
source-keyed cached atlas; all four use a single fitted 1024×1024
depth shadow map, generated once per loaded model and reused for each shot in a batch.
Diffuse sky/ground and bounce lights approximate indirect illumination, and a feathered ground
contact term anchors the model. This is not ray tracing or true global illumination: it is a
fast raster approximation. The bricks' geometry, color identifiers, and transparency are not
changed. Clear pieces do not cast solid shadows, and clear-only assemblies are still lit.
Refined otherwise falls back to Lite with a warning only when the renderer cannot allocate a four-sample half-float color target. This retains the edge treatment. Other rendering errors are not silently hidden. Transparent and metallic chrome material objects are left alone by the ABS finish; unrecognized part shapes receive the general plastic roughness, but not the analytic box-edge glint.
The existing reflection cache still falls back to on-the-fly generation if it is disabled,
unavailable, unwritable or corrupt. Shadow resolution is capped at the renderer's limit;
if that limit is too low, the stage keeps its lighting but skips the shadow catcher.
For strict historical fidelity, explicitly choose `studio`, `daylight` or `original`. If a renderer has problems with the new shading, select `studio`. Rendering errors are not silently hidden.

These presets affect **headless PNG screenshots only**, not the interactive browser or
physical validation. Use the same lighting preset for every angle in a `view_many` batch.

### Local setup and verification

Install a supported Node/npm runtime, curl, tar, and EGL/GLES/Mesa libraries as above. From the repository root:

```sh
bash scripts/setup_local.sh
export BRICKAGENT_LDRAW="$PWD/.brickagent-dev/ldraw"
python3 scripts/smoke_renderer.py
node --test src/brickagent/viewer/test-lighting.mjs src/brickagent/viewer/test-abs-materials.mjs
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
and verify that the default matches Refined. Cache behavior and image equality within each mode are
the regression checks, not a speed threshold. No images or model designs are included in these tests.


### Refined materials and measured cost

Refined uses the existing physically based standard shader, not path tracing. It retains
ordinary opaque plastics as dielectrics, selects roughness by finish, adds one shared
256×256 packed micro-normal/roughness texture (around 0.33 MiB with mipmaps), and changes
normals near the edges of selected rectangular parts. The edge effect is visual only:
it neither adds triangles nor alters the part geometry, silhouette, connections, collision
meshes or render inputs. The apparent rounding is not a measured physical mold dimension.
The half-float linear render target allows Three's Neutral output tone mapper to preserve
highlight rolloff and apply display color correctly; Lite keeps the original eight-bit
render path. Existing explicit Studio, Daylight and Original modes retain their prior output.

A private 18,835-element model (not included here) was tested with three 1440×960
views per batch on a shared Mesa llvmpipe CPU renderer. Warm-cache median wall times
(three runs) were Studio 11.13 s, Refined 11.51 s and Lite 12.13 s. The median
draw phase was 7.39 s, 8.58 s and 8.79 s respectively, suggesting a roughly 16–19%
draw cost in this scene. Wall times were noisy on the shared machine (Refined
11.48–15.45 s); these are measured observations, not a hardware or mode speed guarantee.
The isolated Refined prototype's calibration was then checked against the exact integrated
default using byte-identical matched images. No private model or photograph is in this repo.

The integrated CLI was also timed on three matched full-model angles of the same assembly,
with randomized mode order and three warm-cache repetitions each: Studio median 12.58 s
(9.21–13.76 s), Refined 10.07 s (9.50–10.32 s), Lite 9.80 s (9.53–16.76 s). These
are end-to-end software-renderer observations; shared-machine variance means the lower
medians do not establish that the additional shader work inherently renders faster.


## Gallery: true Cycles path tracing (optional, for final renders)

The **Refined** preset remains the unchanged default for everyday iteration.
Explicitly select **Gallery** for completed collector/display photographs. It
uses actual Blender Cycles CPU path tracing, physically evaluated rectangular
softboxes, reflected light and shadows, a matte cyclorama, opaque plastic
material roughness and shading-only micro-bevels. It is separate from raster
presets and does not modify native model geometry or physical validation.

Install Blender 4.3+ with Cycles; `blender` must be on PATH or set
`BRICKAGENT_BLENDER` to its executable. Blender builds with OpenImageDenoise
use it; builds without it warn and retain unfiltered actual samples. There is
no silent raster fallback. Gallery can take many times longer than Refined.
Start with 96 samples for final renders, or 192 when OIDN is unavailable.

```sh
python3 src/brickagent/gallery.py model.mpd final.png --az 35 --el 22 --samples 96
python3 src/brickagent/gallery.py model.glb final.png --samples 192 --width 2360 --height 1440
python3 src/brickagent/gallery.py model.mpd --batch shots.json --samples 96
```

```python
view(model, "gallery.png", lighting="gallery", width=2360, height=1440)
view_many(model, [("side.png", 90, 12), ("quarter.png", 35, 22)],
          width=2360, height=1440, lighting="gallery")
```

```sh
BRICKAGENT_GALLERY_SAMPLES=96 node src/brickagent/viewer/view.mjs --lighting gallery \
  model.mpd final.png 35 22 2360 1440 src/brickagent/_data/v1/colors.json "$BRICKAGENT_LDRAW"
```

The Python wrapper is also directly callable with `render_gallery(model_path,
shots, width=..., height=..., samples=..., threads=...)`. The normal Node
entry point delegates to Python 3 (`BRICKAGENT_PYTHON` optionally selects
an executable). Set `BRICKAGENT_GALLERY_SAMPLES` or
`BRICKAGENT_GALLERY_THREADS` to configure the Node/Python view entry points.
Standalone `gallery.py` renders native GLB directly without Node or LDraw.
MPD input uses the same original part loader and palette as the raster viewer,
exports shared meshes/individual physical occurrences to a temporary GLB,
and deletes temporary data after rendering. Gallery uses the same camera
angle convention with a fit based on imported mesh bounds; framing may differ
slightly from raster. Source GLBs should use meters and standard glTF Y-up
coordinates. Existing raster presets and their defaults are untouched.

Optional smoke test (requires Blender, Node viewer and LDraw):
```sh
python3 scripts/smoke_gallery.py
```

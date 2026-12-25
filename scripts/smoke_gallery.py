"""Opt-in smoke test for native MPD -> GLB -> actual Cycles and batch dispatch."""
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import zlib

ROOT = Path(__file__).resolve().parents[1]
VIEWER = ROOT / "src/brickagent/viewer/view.mjs"
PALETTE = ROOT / "src/brickagent/_data/v1/colors.json"
LDRAW = Path(os.environ["BRICKAGENT_LDRAW"]).resolve()
NODE = os.environ.get("BRICKAGENT_VIEWER", "node")


def png_size(path):
    with path.open("rb") as f:
        b = f.read(24)
    assert b[:16] == b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR", path
    return struct.unpack(">II", b[16:24])


def png_image_data(path):
    # Blender records wall-clock time and render duration in PNG text chunks.
    # Compare deterministic scanlines, not those (intentionally) changing stamps.
    raw = path.read_bytes()
    chunks = []
    offset = 8
    while offset + 12 <= len(raw):
        length = struct.unpack_from(">I", raw, offset)[0]
        kind = raw[offset + 4:offset + 8]
        end = offset + 8 + length
        assert end + 4 <= len(raw), path
        if kind == b"IDAT":
            chunks.append(raw[offset + 8:end])
        if kind == b"IEND":
            break
        offset = end + 4
    return zlib.decompress(b"".join(chunks))


with tempfile.TemporaryDirectory(prefix="brickagent-gallery-test-") as d:
    d = Path(d)
    model = d / "fixture.mpd"
    model.write_text("0 FILE main.ldr\n0 smoke test\n"
                     "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat\n"
                     "1 71 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat\n")
    env = dict(os.environ, BRICKAGENT_GALLERY_SAMPLES="4", BRICKAGENT_GALLERY_THREADS="4")
    cmd = [NODE, str(VIEWER), "--lighting", "gallery"]
    first = d / "single.png"
    single = cmd + [str(model), str(first), "35", "25", "320", "240", str(PALETTE), str(LDRAW)]
    run = subprocess.run(single, env=env, check=True, capture_output=True, text=True)
    assert "Gallery: Cycles CPU" in run.stdout
    assert "Gallery export: 2 native placements" in run.stdout
    batch = d / "batch.json"
    outputs = [d / "repeat.png", d / "auto.png"]
    batch.write_text(json.dumps([{"output":str(outputs[0]),"az":35,"el":25},
                                 {"output":str(outputs[1]),"az":None,"el":None}]))
    run = subprocess.run(cmd + ["--batch", str(model), "320", "240", str(PALETTE), str(LDRAW), str(batch)],
                         env=env, check=True, capture_output=True, text=True)
    assert run.stdout.count("Gallery export: 2 native placements") == 1
    assert run.stdout.count("Gallery: Cycles CPU") == 1
    assert all(png_size(p)==(320,240) for p in [first,*outputs])
    assert png_image_data(first) == png_image_data(outputs[0])
    assert png_image_data(outputs[0]) != png_image_data(outputs[1])
    missing = d / "missing.png"
    run = subprocess.run(cmd + [str(model), str(missing), "", "", "320", "240", str(PALETTE), str(LDRAW)],
                         env=dict(env, BRICKAGENT_BLENDER=str(d / "absent-blender")),
                         capture_output=True, text=True)
    assert run.returncode != 0 and not missing.exists()
    assert "Gallery requires Blender" in run.stderr
print("Gallery smoke test: real native MPD, single/batch, auto angle, output dimensions, "
      "deterministic repeated shot, explicit missing-Blender failure")

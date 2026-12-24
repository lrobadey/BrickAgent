"""Headless renderer regression checks using a generated, non-proprietary fixture."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src" / "brickagent"
CLI = SRC / "viewer" / "view.mjs"
PALETTE = SRC / "_data" / "v1" / "colors.json"
LDRAW = Path(os.environ["BRICKAGENT_LDRAW"]).resolve()
NODE = os.environ.get("BRICKAGENT_VIEWER", "node")
ANGLES = [(35, 22), (121, 29), (None, None), (35, 22)]

def run():
    with tempfile.TemporaryDirectory(prefix="brickagent-render-test-") as folder:
        work = Path(folder)
        model = work / "fixtures.mpd"
        model.write_text(
            "0 FILE bricks.ldr\n"
            "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n"
            "1 36 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n"
            "1 1 80 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n"
        )
        env = os.environ.copy()
        env.setdefault("EGL_PLATFORM", "surfaceless")
        env.setdefault("LIBGL_ALWAYS_SOFTWARE", "1")
        mesa = "/usr/share/glvnd/egl_vendor.d/50_mesa.json"
        if Path(mesa).exists():
            env.setdefault("__EGL_VENDOR_LIBRARY_FILENAMES", mesa)
        cache = work / "cache"

        def render(tag, angles, cache_path, batch):
            env["BRICKAGENT_LIGHT_CACHE"] = str(cache_path)
            outputs = [work / f"{tag}-{i}.png" for i in range(len(angles))]
            t = time.perf_counter()
            if batch:
                manifest = work / "shots.json"
                manifest.write_text(json.dumps([
                    {"output": str(out), "az": az, "el": el}
                    for out, (az, el) in zip(outputs, angles)
                ]))
                subprocess.run(
                    [NODE, str(CLI), "--batch", str(model), "900", "700",
                     str(PALETTE), str(LDRAW), str(manifest)], check=True, env=env
                )
            else:
                for out, (az, el) in zip(outputs, angles):
                    subprocess.run(
                        [NODE, str(CLI), str(model), str(out),
                         "" if az is None else str(az), "" if el is None else str(el),
                         "900", "700", str(PALETTE), str(LDRAW)],
                        check=True, env=env
                    )
            duration = time.perf_counter() - t
            hashes = [hashlib.sha256(out.read_bytes()).hexdigest() for out in outputs]
            assert all(out.read_bytes().startswith(b"\x89PNG\r\n\x1a\n") for out in outputs)
            print(f"{tag}: {duration:.3f}s", flush=True)
            return hashes

        expected = render("uncached-single", ANGLES, "0", False)
        assert render("uncached-batch", ANGLES, "0", True) == expected
        assert render("cold-batch", ANGLES, cache, True) == expected
        files = list(cache.glob("*.bin"))
        if files:
            assert len(files) == 1
            entry = files[0]
            assert entry.stat().st_size == 64 + 768 * 1024 * 4 * 2
            stamp = entry.stat().st_mtime_ns
            assert render("warm-batch", ANGLES, cache, True) == expected
            assert entry.stat().st_mtime_ns == stamp, "warm path regenerated cache"
            entry.write_bytes(b"corrupt")
            assert render("recovered-batch", ANGLES, cache, True) == expected
            assert entry.stat().st_size == 64 + 768 * 1024 * 4 * 2
        else:
            print("Persistent cache unavailable on this renderer; original rendering fallback verified.")
        print("PASS: all compared PNG files were identical.")

if __name__ == "__main__":
    run()

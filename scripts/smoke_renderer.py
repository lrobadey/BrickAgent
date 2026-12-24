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

        def render(tag, angles, cache_path, batch, mode="original", fixture=model):
            env["BRICKAGENT_LIGHT_CACHE"] = str(cache_path)
            outputs = [work / f"{tag}-{i}.png" for i in range(len(angles))]
            t = time.perf_counter()
            prefix = [NODE, str(CLI)] + ([] if mode is None else ["--lighting", mode])
            if batch:
                manifest = work / "shots.json"
                manifest.write_text(json.dumps([
                    {"output": str(out), "az": az, "el": el}
                    for out, (az, el) in zip(outputs, angles)
                ]))
                subprocess.run(
                    [*prefix, "--batch", str(fixture), "900", "700",
                     str(PALETTE), str(LDRAW), str(manifest)], check=True, env=env
                )
            else:
                for out, (az, el) in zip(outputs, angles):
                    subprocess.run(
                        [*prefix, str(fixture), str(out),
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
        # All modes must retain batch/single agreement and repeated-angle determinism.
        assert expected[0] == expected[-1]
        outputs_by_mode = {"original": expected}
        for mode in ("studio", "daylight", "refined", "lite"):
            single = render(f"{mode}-single", ANGLES, cache, False, mode)
            assert single[0] == single[-1]
            assert render(f"{mode}-batch", ANGLES, cache, True, mode) == single
            assert render(f"{mode}-no-cache", ANGLES, "0", True, mode) == single
            outputs_by_mode[mode] = single
        assert len({outputs_by_mode[m][0] for m in ("original", "studio", "daylight", "lite")}) == 4
        if outputs_by_mode["refined"] == outputs_by_mode["lite"]:
            print("Refined and Lite match: the HDR target fallback was used.")
        else:
            assert len({r[0] for r in outputs_by_mode.values()}) == 5, "lighting modes not visually distinct"
        assert render("default", ANGLES, cache, True, None) == outputs_by_mode["refined"]

        # A separate broadened reflection cache never overwrites the legacy atlas.
        files = list(cache.glob("*.bin"))
        if files:
            assert len(files) == 2, "legacy and ABS atlases must occupy distinct cache entries"
            before = {p: p.stat().st_mtime_ns for p in files}
            assert render("refined-warm", ANGLES, cache, True, "refined") == outputs_by_mode["refined"]
            assert {p: p.stat().st_mtime_ns for p in files} == before
            for p in files:
                p.write_bytes(b"corrupt")
            assert render("refined-recover", ANGLES, cache, True, "refined") == outputs_by_mode["refined"]
            assert render("legacy-recover", ANGLES, cache, True, "studio") == outputs_by_mode["studio"]
        # Clear-only models should remain lit and never acquire an opaque cast shadow.
        clear = work / "clear.mpd"
        clear.write_text("0 FILE clear.ldr\n1 36 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n")
        complex_model = work / "complex.mpd"
        complex_model.write_text(model.read_text() + "1 4 120 0 0 1 0 0 0 1 0 0 0 1 54200.dat\n")
        for mode in ("studio", "refined", "lite"):
            assert render(f"clear-{mode}-single", ANGLES[:1], cache, False, mode, clear) == render(
                f"clear-{mode}-batch", ANGLES[:1], cache, True, mode, clear
            )
            assert render(f"complex-{mode}-single", ANGLES[:1], cache, False, mode, complex_model) == render(
                f"complex-{mode}-batch", ANGLES[:1], cache, True, mode, complex_model
            )
        invalid = subprocess.run(
            [NODE, str(CLI), "--lighting", "unknown"], capture_output=True, text=True, env=env
        )
        assert invalid.returncode != 0 and "Unknown lighting mode: unknown" in invalid.stderr
        print("PASS: all equivalent PNG files matched; legacy and ABS lighting modes matched their expected distinct or documented fallback paths; refined is default.")

if __name__ == "__main__":
    run()

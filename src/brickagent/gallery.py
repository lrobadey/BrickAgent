"""Optional, true Cycles path-traced gallery rendering from native MPD or GLB."""
from pathlib import Path
import argparse
import json
import math
import os
import shutil
import struct
import subprocess
import tempfile


def _positive_integer(value, name):
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError(f"{name} must be a positive integer")
    return value


def _png_size(path):
    with path.open("rb") as fp:
        header = fp.read(24)
    if header[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
        raise RuntimeError(f"Cycles did not produce a PNG: {path}")
    return struct.unpack(">II", header[16:24])


def render_gallery(
    model, shots, *, width=2360, height=1440, samples=96, threads=None,
    denoise=True, blender=None, ldraw=None, palette=None,
):
    """Render an MPD or GLB using true Cycles light transport into a sequence of PNGs.

    shots: (output path, azimuth degrees or None, elevation degrees or None).
    Returns absolute output paths. Errors never substitute a raster image.
    """
    model = Path(model).resolve(strict=True)
    if model.suffix.lower() not in (".mpd", ".glb"):
        raise ValueError("Gallery expects a native .mpd or .glb model")
    for value, name in ((width, "width"), (height, "height"), (samples, "samples")):
        _positive_integer(value, name)
    if threads is not None:
        _positive_integer(threads, "threads")
    if not isinstance(denoise, bool):
        raise ValueError("denoise must be a bool")
    entries = []
    for output, az, el in shots:
        output = Path(output).resolve()
        if output.suffix.lower() != ".png" or output == model:
            raise ValueError("Gallery output must be a .png file")
        for value, name in ((az, "azimuth"), (el, "elevation")):
            if value is not None and not math.isfinite(float(value)):
                raise ValueError(f"{name} must be finite or None")
        if el is not None and not -89.99 <= float(el) <= 89.99:
            raise ValueError("elevation must be between -89.99 and 89.99 degrees")
        entries.append((output, None if az is None else float(az), None if el is None else float(el)))
    if not entries:
        return ()
    outputs = tuple(entry[0] for entry in entries)
    if len(set(outputs)) != len(outputs):
        raise ValueError("Gallery output paths must be distinct")
    executable = shutil.which(os.fspath(blender or os.environ.get("BRICKAGENT_BLENDER", "blender")))
    if executable is None:
        raise RuntimeError("Gallery requires Blender with Cycles. Install Blender 4.3+ "
                           "or set BRICKAGENT_BLENDER to its executable; no raster fallback.")
    with tempfile.TemporaryDirectory(prefix="brickagent-gallery-") as folder:
        folder = Path(folder)
        if model.suffix.lower() == ".mpd":
            export = folder / "model.glb"
            viewer = Path(__file__).with_name("viewer")
            color_file = palette or Path(__file__).with_name("_data") / os.environ.get("BRICKNET_CATALOG", "v1") / "colors.json"
            library = ldraw or os.environ.get("BRICKAGENT_LDRAW")
            subprocess.run(
                [os.environ.get("BRICKAGENT_VIEWER", "node"), str(viewer / "gallery-export.mjs"),
                 str(model), str(export), str(Path(color_file).resolve()),
                 str(Path(library).resolve()) if library else ""], check=True,
            )
            model = export
        job = {
            "model": str(model), "width": width, "height": height, "samples": samples,
            "threads": threads, "denoise": denoise, "shots": [
                {"output": str(folder / f"{i}.png"), "az": az, "el": el}
                for i, (_, az, el) in enumerate(entries)
            ],
        }
        config = folder / "job.json"
        config.write_text(json.dumps(job, allow_nan=False))
        subprocess.run(
            [executable, "--background", "--factory-startup",
             "--python-exit-code", "1", "--python", str(Path(__file__).with_name("gallery_cycles.py")),
             "--", str(config)], check=True,
        )
        for shot in job["shots"]:
            if _png_size(Path(shot["output"])) != (width, height):
                raise RuntimeError("Cycles produced a PNG with unexpected dimensions")
        for shot, output in zip(job["shots"], outputs):
            output.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(shot["output"], output)
    return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path, help="native model .mpd or .glb file")
    parser.add_argument("output", type=Path, nargs="?", help="one PNG output file")
    parser.add_argument("--batch", type=Path, help="JSON array of {output, az, el} objects")
    parser.add_argument("--az", type=float)
    parser.add_argument("--el", type=float)
    parser.add_argument("--width", type=int, default=2360)
    parser.add_argument("--height", type=int, default=1440)
    parser.add_argument("--samples", type=int, default=int(os.environ.get("BRICKAGENT_GALLERY_SAMPLES", "96")))
    parser.add_argument("--threads", type=int, default=int(os.environ["BRICKAGENT_GALLERY_THREADS"]) if "BRICKAGENT_GALLERY_THREADS" in os.environ else None)
    parser.add_argument("--no-denoise", action="store_true")
    parser.add_argument("--blender", help="Blender executable path")
    parser.add_argument("--ldraw", type=Path, help="LDraw part library for MPD input")
    parser.add_argument("--palette", type=Path, help="optional palette JSON for MPD input")
    args = parser.parse_args()
    if (args.output is None) == (args.batch is None):
        parser.error("provide either a single output PNG or --batch, not both")
    if args.batch and (args.az is not None or args.el is not None):
        parser.error("set individual angles in the batch JSON")
    shots = [(args.output, args.az, args.el)] if args.output else [
        (s["output"], s.get("az"), s.get("el")) for s in json.loads(args.batch.read_text())
    ]
    render_gallery(args.model, shots, width=args.width, height=args.height,
                   samples=args.samples, threads=args.threads,
                   denoise=not args.no_denoise, blender=args.blender,
                   ldraw=args.ldraw, palette=args.palette)


if __name__ == "__main__":
    main()

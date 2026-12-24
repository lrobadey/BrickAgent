"""Three.js views of LDraw geometry."""

import json
import os
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
from typing import Literal

from .export import write
from .model import Assembly, Occurrence
from .catalog import _DATA

VIEWER = Path(__file__).with_name("viewer")
Lighting = Literal["original", "studio", "daylight", "refined", "lite", "gallery"]


def _lighting_args(lighting: Lighting) -> list[str]:
    if lighting not in ("original", "studio", "daylight", "refined", "lite", "gallery"):
        raise ValueError(f"Unknown lighting mode: {lighting!r}. Choose original, studio, daylight, refined, lite, gallery.")
    return ["--lighting", lighting]


def view(
    model: Assembly | Occurrence,
    out: str | Path = "view.png",
    *,
    az: float | None = None,
    el: float | None = None,
    width: int = 1400,
    height: int = 900,
    ldraw: str | Path | None = None,
    lighting: Lighting = "refined",
) -> Path:
    """Render a PNG. az/el override automatic angles (degrees); ldraw defaults to BRICKAGENT_LDRAW.

    Choose refined (default), lite, studio, daylight, original, or gallery (Cycles) lighting.
    """
    light_args = _lighting_args(lighting)
    out = Path(out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="brickagent-view-") as folder:
        model_file = write(model, Path(folder) / "model.mpd")
        subprocess.run(
            [
                os.environ.get("BRICKAGENT_VIEWER", "node"),
                str(VIEWER / "view.mjs"),
                *light_args,
                str(model_file),
                str(out),
                *("" if v is None else str(v) for v in (az, el, width, height)),
                str(_DATA / "colors.json"),
                str(Path(ldraw or os.environ["BRICKAGENT_LDRAW"]).resolve()),
            ],
            check=True,
        )
    return out


def view_many(
    model: Assembly | Occurrence,
    shots: list[tuple[str | Path, float | None, float | None]],
    *,
    width: int = 1400,
    height: int = 900,
    ldraw: str | Path | None = None,
    lighting: Lighting = "refined",
) -> tuple[Path, ...]:
    """Render several views (output path, azimuth, elevation) with one lighting mode and GL context."""
    light_args = _lighting_args(lighting)
    if not shots:
        return ()
    outputs = tuple(Path(out).resolve() for out, _, _ in shots)
    for out in outputs:
        out.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="brickagent-view-") as folder:
        model_file = write(model, Path(folder) / "model.mpd")
        shot_file = Path(folder) / "shots.json"
        shot_file.write_text(json.dumps([
            {"output": str(out), "az": az, "el": el}
            for out, (_, az, el) in zip(outputs, shots)
        ], allow_nan=False))
        subprocess.run(
            [
                os.environ.get("BRICKAGENT_VIEWER", "node"),
                str(VIEWER / "view.mjs"),
                *light_args,
                "--batch", str(model_file), str(width), str(height),
                str(_DATA / "colors.json"),
                str(Path(ldraw or os.environ["BRICKAGENT_LDRAW"]).resolve()),
                str(shot_file),
            ],
            check=True,
        )
    return outputs

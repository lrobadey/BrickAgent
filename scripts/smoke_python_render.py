"""Optional renderer API smoke test (requires full Python dependencies and LDraw)."""
from pathlib import Path
import tempfile

from brickagent import Assembly, at, view, view_many


def run():
    model = Assembly("lighting fixture")
    model.add("3001", color=4)
    model.add("3001", pose=at(0, -24, 0), color=36)
    model.add("3001", pose=at(80, 0, 0), color=1)
    settings = dict(width=640, height=480)

    with tempfile.TemporaryDirectory(prefix="brickagent-api-test-") as folder:
        work = Path(folder)
        expected = {}
        for mode in ("original", "studio", "daylight", "refined", "lite"):
            opts = dict(settings, lighting=mode)
            shots = [(work / f"{mode}-a.png", 35, 22), (work / f"{mode}-b.png", None, None)]
            outputs = view_many(model, shots, **opts)
            assert outputs == tuple(path for path, _, _ in shots)
            for path, az, el in shots:
                single = view(model, work / "single.png", az=az, el=el, **opts)
                assert path.read_bytes() == single.read_bytes()
            expected[mode] = shots[0][0].read_bytes()
        assert len({expected[m] for m in ("original", "studio", "daylight", "lite")}) == 4
        if expected["refined"] != expected["lite"]:
            assert len(set(expected.values())) == 5
        assert view(model, work / "default.png", az=35, el=22, **settings).read_bytes() == expected["refined"]
        assert view_many(model, [(work / "batch-default.png", 35, 22)], **settings)[0].read_bytes() == expected["refined"]
        assert view_many(model, []) == ()
        for call in [lambda: view(model, lighting="bad"), lambda: view_many(model, [], lighting="bad")]:
            try:
                call()
            except ValueError as exc:
                assert "Unknown lighting mode" in str(exc)
            else:
                raise AssertionError("Unexpectedly accepted unknown lighting mode")
        print("PASS: Python API lighting choices, default, batch/single equivalence and error handling.")


if __name__ == "__main__":
    run()

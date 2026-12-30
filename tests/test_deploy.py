"""Deployment configs of the web version stay consistent with the build script."""

import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


def test_vercel_config_builds_into_its_output_directory():
    cfg = json.loads((ROOT / "vercel.json").read_text())
    assert cfg["framework"] is None  # not the Python/FastAPI preset: a static site
    script = re.fullmatch(r"sh (\S+)", cfg["buildCommand"]).group(1)
    text = (ROOT / script).read_text()
    assert f"scripts/build_site.py {cfg['outputDirectory']}" in text
    for rule in cfg["headers"]:
        assert rule["source"].startswith("/")
    ignored = (ROOT / ".vercelignore").read_text().split()
    assert not {"cs2demo/", "scripts/", "scripts/build_static.sh"} & set(ignored)


def test_vercel_functions_exist():
    cfg = json.loads((ROOT / "vercel.json").read_text())
    for path, opts in cfg.get("functions", {}).items():
        assert (ROOT / path).is_file(), path
        assert opts["maxDuration"] <= 60  # the Hobby plan's limit without fluid compute
    ignored = (ROOT / ".vercelignore").read_text().split()
    assert "api/" not in ignored


def test_render_blueprint_matches_the_build():
    yaml = pytest.importorskip("yaml")
    cfg = yaml.safe_load((ROOT / "render.yaml").read_text(encoding="utf-8"))
    services = {s["name"]: s for s in cfg["services"]}
    site, faceit = services["cs2demo"], services["cs2demo-faceit"]
    assert site["type"] == "web" and site["runtime"] == "static"
    script = re.fullmatch(r"sh (\S+)", site["buildCommand"]).group(1)
    out = site["staticPublishPath"].removeprefix("./")
    assert f"scripts/build_site.py {out}" in (ROOT / script).read_text()
    env = {e["key"]: e for e in site["envVars"]}
    assert env["SKIP_INSTALL_DEPS"]["value"] == "true"  # no pip install of the server's requirements
    assert env["FACEIT_SERVICE_URL"].get("sync") is False
    for rule in site["headers"]:
        assert rule["path"].startswith("/") and rule["name"] and rule["value"]
    # the FACEIT service: free, nothing to install, its key never in the file
    assert faceit["runtime"] == "node" and faceit["plan"] == "free"
    start = faceit["startCommand"].split()
    assert start[0] == "node" and (ROOT / start[1]).is_file()
    fenv = {e["key"]: e for e in faceit["envVars"]}
    assert fenv["FACEIT_API_KEY"] == {"key": "FACEIT_API_KEY", "sync": False}
    assert all("value" not in e for k, e in fenv.items() if "TOKEN" in k or "KEY" in k)
    for path in faceit["buildFilter"]["paths"]:
        assert any(ROOT.glob(path)), path


def test_static_build_writes_the_faceit_service(tmp_path):
    import importlib.util

    spec = importlib.util.spec_from_file_location("build_site", ROOT / "scripts/build_site.py")
    build_site = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build_site)
    config = tmp_path / "config.js"
    config.write_text((ROOT / "cs2demo/web/js/config.js").read_text())
    build_site.write_config(config, build_site.faceit_service("https://cs2demo-faceit.onrender.com/"))
    text = config.read_text()
    assert "export const STATIC = true;" in text
    assert 'export const FACEIT_SERVICE = "https://cs2demo-faceit.onrender.com";' in text
    with pytest.raises(SystemExit):
        build_site.faceit_service("javascript:alert(1)")

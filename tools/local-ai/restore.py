"""Restore published model files without copying the original machine's environment."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
from urllib.request import urlopen


ROOT = Path(__file__).resolve().parent
MANIFEST = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))
BASE = "https://github.com/Zircon81/code-judge/releases/download/" + MANIFEST["tag"]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(url, target, expected, size=None):
    """Keep a verified cache entry and retry interrupted transfers."""
    if target.exists() and digest(target) == expected:
        return
    if target.exists():
        raise ValueError(f"Existing file differs from the manifest: {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + ".partial")
    for attempt in range(3):
        try:
            with urlopen(url, timeout=90) as response, temp.open("wb") as output:
                shutil.copyfileobj(response, output, length=1024 * 1024)
            if (size is not None and temp.stat().st_size != size) or digest(temp) != expected:
                raise ValueError(f"Invalid download: {url}")
            temp.replace(target)
            return
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def restore(model):
    target = ROOT / model["path"]
    if target.exists():
        if digest(target) != model["sha256"]:
            raise ValueError(f"Existing model differs from the manifest: {target}")
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + ".partial")
    chunk = target.with_name(target.name + ".part.tmp")
    part_size = MANIFEST["partSize"]
    with temp.open("a+b") as output:
        output.seek(0)
        for i, expected in enumerate(model["parts"]):
            size = min(part_size, model["bytes"] - i * part_size)
            if hashlib.sha256(output.read(size)).hexdigest() == expected:
                continue
            output.seek(i * part_size)
            output.truncate()
            name = f'{model["name"]}-{i:03}.part'
            print(f'{model["path"]} ({i + 1}/{len(model["parts"])})', flush=True)
            download(f"{BASE}/{name}", chunk, expected, size)
            with chunk.open("rb") as source:
                shutil.copyfileobj(source, output, length=1024 * 1024)
            output.flush()
            chunk.unlink()
    if temp.stat().st_size != model["bytes"] or digest(temp) != model["sha256"]:
        raise ValueError(f"Invalid assembled model: {target}")
    temp.replace(target)


def setup():
    if os.name != "nt":
        raise SystemExit("The bundled AI workers require Windows x64.")
    python = ROOT / ".venv/Scripts/python.exe"
    if not python.exists():
        if shutil.which("uv"):
            subprocess.run(["uv", "venv", "--python", "3.12", ".venv"], cwd=ROOT, check=True)
        else:
            subprocess.run(["py", "-3.12", "-m", "venv", ".venv"], cwd=ROOT, check=True)
    pip = ["uv", "pip", "install", "--python", str(python)] if shutil.which("uv") else [
        str(python), "-m", "pip", "install"
    ]
    subprocess.run([*pip, "-r", "requirements.txt"], cwd=ROOT, check=True)
    subprocess.run(["npm.cmd", "ci", "--no-audit", "--no-fund"], cwd=ROOT, check=True)
    if not (ROOT / "engine/llama-server.exe").exists():
        subprocess.run([sys.executable, "install-engine.py"], cwd=ROOT, check=True)
    voice = "https://huggingface.co/rhasspy/piper-voices/resolve/main/zh/zh_CN/huayan/medium/"
    for suffix, expected in [
        ("", "9929917bf8cabb26fd528ea44d3a6699c11e87317a14765312420be230be0f3d"),
        (".json", "d521dc45504a8ccc99e325822b35946dd701840bfb07e3dbb31a40929ed6a82b"),
    ]:
        name = "zh_CN-huayan-medium.onnx" + suffix
        download(voice + name, ROOT / "voice" / name, expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--setup", action="store_true", help="install Windows AI dependencies too")
    parser.add_argument("models", nargs="*", help="optional model names from models.json")
    args = parser.parse_args()
    selected = set(args.models)
    unknown = selected - {model["name"] for model in MANIFEST["models"]}
    if unknown:
        parser.error(f"Unknown models: {', '.join(sorted(unknown))}")
    if args.setup and selected:
        parser.error("--setup requires all models")
    for model in MANIFEST["models"]:
        if not selected or model["name"] in selected:
            restore(model)
    if args.setup:
        setup()

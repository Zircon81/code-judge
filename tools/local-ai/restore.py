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
from urllib.error import HTTPError
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent


def python_target():
    """目标 Python 主次版本：环境变量优先，其次仓库根 .python-version，禁止写死。"""
    raw = os.environ.get("PYEXAM_PYTHON_VERSION", "").strip()
    if not raw:
        version_file = ROOT.parents[1] / ".python-version"
        try:
            raw = version_file.read_text(encoding="utf-8").splitlines()[0].strip()
        except (OSError, IndexError):
            raise SystemExit("缺少 Python 版本配置：请设置 PYEXAM_PYTHON_VERSION 或在仓库根提供 .python-version")
    parts = raw.split(".")
    if len(parts) < 2 or not all(part.isdigit() for part in parts[:2]):
        raise SystemExit(f"Python 版本格式无效：{raw}（应形如 主版本.次版本）")
    return f"{int(parts[0])}.{int(parts[1])}"


MANIFEST = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))
BASE = "https://github.com/Zircon81/code-judge/releases/download/" + MANIFEST["tag"]
UPSTREAM = {
    "qwen": "unsloth/Qwen3.5-9B-GGUF/resolve/3885219b6810b007914f3a7950a8d1b469d598a5/Qwen3.5-9B-Q4_K_M.gguf",
    "deepseek": "bartowski/DeepSeek-Coder-V2-Lite-Instruct-GGUF/resolve/8f248fa2072348f77a8bc37754e470de1f61866e/DeepSeek-Coder-V2-Lite-Instruct-Q4_K_M.gguf",
    "embedding": "onnx-community/Qwen3-Embedding-0.6B-ONNX/resolve/c25a394dd583836952667c12f008335071b3f43d/onnx/model_quantized.onnx",
    "reranker": "onnx-community/bge-reranker-v2-m3-ONNX/resolve/6f5ff65298512715a1e669753bc754d2bc8f367b/onnx/model_quantized.onnx",
    "whisper": "mobiuslabsgmbh/faster-whisper-large-v3-turbo/resolve/0a363e9161cbc7ed1431c9597a8ceaf0c4f78fcf/model.bin",
    "minilm": "Xenova/paraphrase-multilingual-MiniLM-L12-v2/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900/onnx/model_quantized.onnx",
    "jina": "jinaai/jina-embeddings-v2-base-code/resolve/516f4baf13dec4ddddda8631e019b5737c8bc250/onnx/model_quantized.onnx",
}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(url, target, expected, size=None, offset=None):
    """Keep a verified cache entry and retry interrupted transfers."""
    if target.exists() and digest(target) == expected:
        return
    if target.exists():
        raise ValueError(f"Existing file differs from the manifest: {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_name(target.name + ".partial")
    for attempt in range(3):
        try:
            request = Request(url)
            if offset is not None:
                request.add_header("Range", f"bytes={offset}-{offset + size - 1}")
            with urlopen(request, timeout=90) as response, temp.open("wb") as output:
                if offset is not None and response.status != 206:
                    raise ValueError(f"Missing range support: {url}")
                shutil.copyfileobj(response, output, length=1024 * 1024)
            if (size is not None and temp.stat().st_size != size) or digest(temp) != expected:
                raise ValueError(f"Invalid download: {url}")
            temp.replace(target)
            return
        except HTTPError as error:
            if error.code in (403, 404) or attempt == 2:
                raise
            time.sleep(2 ** attempt)
        except (OSError, ValueError):
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)


def release_part(name, target, expected, size):
    """Large blocks may be shipped as individually verified smaller assets."""
    fragments = MANIFEST.get("splits", {}).get(name)
    if not fragments:
        download(f"{BASE}/{name}.part", target, expected, size)
        return
    if target.exists() and digest(target) == expected:
        return
    step = MANIFEST["splitSize"]
    with target.open("a+b") as output:
        output.seek(0)
        for i, part_hash in enumerate(fragments):
            count = min(step, size - i * step)
            if hashlib.sha256(output.read(count)).hexdigest() == part_hash:
                continue
            output.seek(i * step)
            output.truncate()
            fragment = target.with_name(target.name + ".fragment.tmp")
            download(f"{BASE}/{name}-{i:02}.part", fragment, part_hash, count)
            with fragment.open("rb") as source:
                shutil.copyfileobj(source, output, length=1024 * 1024)
            output.flush()
            fragment.unlink()
    if target.stat().st_size != size or digest(target) != expected:
        raise ValueError(f"Invalid assembled part: {name}")


def restore(model, upstream=False):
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
            name = f'{model["name"]}-{i:03}'
            print(f'{model["path"]} ({i + 1}/{len(model["parts"])})', flush=True)
            if not upstream:
                try:
                    release_part(name, chunk, expected, size)
                except HTTPError as error:
                    if error.code not in (403, 404):
                        raise
                    print("Release unavailable. Using the verified upstream revision.", flush=True)
                    upstream = True
            if upstream:
                url = "https://huggingface.co/" + UPSTREAM[model["name"]]
                # A previous release attempt may have left verified fragments here.
                if chunk.exists() and chunk.stat().st_size < size:
                    chunk.unlink()
                download(url, chunk, expected, size, i * part_size)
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
        target = python_target()
        if shutil.which("uv"):
            subprocess.run(["uv", "venv", "--python", target, ".venv"], cwd=ROOT, check=True)
        else:
            subprocess.run(["py", f"-{target}", "-m", "venv", ".venv"], cwd=ROOT, check=True)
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
    parser.add_argument("--upstream", action="store_true", help="use the original model repositories")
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
            restore(model, args.upstream)
    if args.setup:
        setup()

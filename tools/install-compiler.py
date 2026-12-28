"""Restore the Windows UCRT64 compiler from verified MSYS2 packages."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import tempfile
from urllib.request import urlopen


TOOLS = Path(__file__).resolve().parent
TARGET = TOOLS / "msys64" / "ucrt64"
BASE = "https://repo.msys2.org/mingw/ucrt64/"


def install():
    if os.name != "nt":
        raise SystemExit("This toolchain is for Windows x64.")
    if TARGET.exists():
        print("Existing toolchain:", TARGET)
        return
    packages = json.loads((TOOLS / "compiler-packages.json").read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(dir=TOOLS, prefix=".tmp-compiler-") as tmp:
        work = Path(tmp)
        for name, expected in packages.items():
            print(name, flush=True)
            archive = work / name
            with urlopen(BASE + name, timeout=120) as response, archive.open("wb") as output:
                shutil.copyfileobj(response, output)
            with archive.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError(f"Checksum mismatch: {name}")
            subprocess.run(["tar.exe", "-xf", str(archive), "-C", tmp, "ucrt64"], check=True)
        for compiler in ("gcc.exe", "g++.exe"):
            subprocess.run([str(work / "ucrt64/bin" / compiler), "--version"], check=True)
        TARGET.parent.mkdir(exist_ok=True)
        (work / "ucrt64").rename(TARGET)


if __name__ == "__main__":
    install()

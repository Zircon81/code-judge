"""Generate portable Windows links with relative targets and no host metadata."""
from pathlib import Path, PureWindowsPath
import json
import os
import hashlib
import struct
import urllib.request
import uuid


ROOT = Path(__file__).resolve().parents[1]
# 版本以桌面端配置为准；仓库启用不可变发布，已发布过的标签名会被永久保留，
# 因此发行标签单独指定（首次 v0.10.10 被不可变发布占用，实际发行标签为 v0.10.10-r1）。
VERSION = json.loads((ROOT / "desktop/tauri.conf.json").read_text(encoding="utf-8"))["version"]
RELEASE_TAG = "v0.10.10-r1"
RELEASE = f"https://github.com/Zircon81/code-judge/releases/download/{RELEASE_TAG}/"
SETUP_FILE = f"Code Judge_{VERSION}_x64-setup.exe"
CLIENTS = {
    f"Code-Judge-{VERSION}-x64-setup.exe": (
        f"desktop/target/release/bundle/nsis/{SETUP_FILE}",
        "c57424ee8710a734e48a6fcb20aed5bb691fbaee5f95a70eb170febb0a7f7cb4",
    ),
    "code-judge-desktop.exe": (
        "desktop/target/release/code-judge-desktop.exe",
        "d9be63a152e2e4767e558a480ba9a90500038debdd887b85810b771c87d7fcaf",
    ),
    "CodeJudge-debug.apk": (
        "mobile/android/build/CodeJudge-debug.apk",
        "bf28a9a4ea75c18c703e1598c7637106f0c7881b5443c4e406b495cd4d461185",
    ),
    "CodeJudge-Harmony-0.2.1.hap": (
        "mobile/harmony/entry/build/default/outputs/default/entry-default-signed.hap",
        "b293609e92792c1e87138eb8ca1278fdad4f4f9b8ced9bb65f3a288c3236c0f4",
    ),
}
LINKS = {
    "Code-Judge.lnk": "start.bat",
    "快捷方式/启动判题平台.lnk": "start.bat",
    "快捷方式/停止判题平台.lnk": "stop.bat",
    "快捷方式/桌面客户端程序.lnk": "desktop/target/release/code-judge-desktop.exe",
    "快捷方式/桌面安装包.lnk": f"desktop/target/release/bundle/nsis/{SETUP_FILE}",
    "快捷方式/Android 安装包.lnk": "mobile/android/build/CodeJudge-debug.apk",
    "快捷方式/鸿蒙安装包.lnk": "mobile/harmony/entry/build/default/outputs/default/entry-default-signed.hap",
}


def relative_link(path):
    # MS-SHLLINK: HasRelativePath and IsUnicode. No volume ID, host ID or absolute path.
    clsid = uuid.UUID("00021401-0000-0000-c000-000000000046").bytes_le
    header = struct.pack("<I16sIIQQQIiIHHII", 76, clsid, 0x88, 0x20,
                         0, 0, 0, 0, 0, 1, 0, 0, 0, 0)
    encoded = str(PureWindowsPath(path)).encode("utf-16-le")
    return header + struct.pack("<H", len(encoded) // 2) + encoded + bytes(4)


def create(root):
    for name, target in LINKS.items():
        link = root / name
        link.parent.mkdir(parents=True, exist_ok=True)
        if link.exists():
            print("Keeping existing link:", name)
            continue
        path = os.path.relpath(root / target, link.parent)
        link.write_bytes(relative_link(path))
        print("Created:", name)


def install_clients(root):
    for name, (path, expected) in CLIENTS.items():
        target = root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            with target.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError(f"Existing file has a different version: {target}")
            continue
        temp = target.with_name(target.name + ".partial")
        print("Downloading:", name, flush=True)
        with urllib.request.urlopen(RELEASE + name, timeout=120) as response, temp.open("wb") as stream:
            digest = hashlib.sha256()
            while block := response.read(1024 * 1024):
                digest.update(block)
                stream.write(block)
        if digest.hexdigest() != expected:
            raise ValueError(f"Checksum mismatch: {name}")
        temp.replace(target)


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true", help="download and verify client files")
    args = parser.parse_args()
    if args.download:
        install_clients(ROOT)
    create(ROOT)

"""Generate portable Windows links with relative targets and no host metadata."""
from pathlib import Path, PureWindowsPath
import os
import hashlib
import struct
import urllib.request
import uuid


ROOT = Path(__file__).resolve().parents[1]
RELEASE = "https://github.com/Zircon81/code-judge/releases/download/v0.10.8/"
CLIENTS = {
    "Code-Judge-0.10.8-x64-setup.exe": (
        "desktop/target/release/bundle/nsis/Code Judge_0.10.8_x64-setup.exe",
        "6bd25e73cfd9ccafb5a17c0d8707584f64fa5347d1590aa9fec205b269fab922",
    ),
    "code-judge-desktop.exe": (
        "desktop/target/release/code-judge-desktop.exe",
        "a6c3918ec6fb2443e2f606faad42fa8ea287e71195720a106d68734ab02e0e94",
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
    "快捷方式/桌面安装包.lnk": "desktop/target/release/bundle/nsis/Code Judge_0.10.8_x64-setup.exe",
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

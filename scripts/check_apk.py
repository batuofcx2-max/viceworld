#!/usr/bin/env python3
"""Derlenen APK'nın paket yapısını, içeriğini ve imzasını denetler.

  python3 scripts/check_apk.py build/ViceWorldMobile-Lite.apk [--report dosya] [--require-tools]

--require-tools: aapt2 / apksigner bulunamazsa denetim başarısız sayılır.
"""
import argparse
import hashlib
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = "com.viceworld.mobile.lite"
ASSETS = ["index.html", "logic.js", "missions.js", "roads.js", "traffic.js", "police.js", "map.js", "audio.js", "session.js", "render.js", "game.js"]


class Report:
    def __init__(self):
        self.lines = []
        self.failed = 0

    def add(self, state, name, detail=""):
        self.lines.append(f"[{state}] {name}" + (f": {detail}" if detail else ""))
        if state == "KALDI":
            self.failed += 1

    def check(self, ok, name, detail=""):
        self.add("GECTI" if ok else "KALDI", name, detail)
        return ok


def find_tool(name):
    found = shutil.which(name)
    if found:
        return found
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not sdk:
        return None
    versions = [p for p in Path(sdk, "build-tools").glob("*") if re.fullmatch(r"\d+\.\d+\.\d+", p.name)]
    for folder in sorted(versions, key=lambda p: [int(x) for x in p.name.split(".")], reverse=True):
        if (folder / name).exists():
            return str(folder / name)
    return None


def data_offset(path, info):
    with open(path, "rb") as handle:
        handle.seek(info.header_offset)
        header = handle.read(30)
    name_length, extra_length = struct.unpack("<HH", header[26:30])
    return info.header_offset + 30 + name_length + extra_length


def central_directory_offset(raw):
    end = raw.rfind(b"PK\x05\x06")
    return struct.unpack("<I", raw[end + 16:end + 20])[0] if end >= 0 else -1


def check_archive(path, report):
    raw = path.read_bytes()
    report.check(len(raw) > 20_000, "dosya boyutu", f"{len(raw)} bayt")
    try:
        archive = zipfile.ZipFile(path)
        broken = archive.testzip()
    except (zipfile.BadZipFile, OSError) as error:
        report.check(False, "zip yapısı", str(error))
        return
    report.check(broken is None, "zip bütünlüğü", broken or f"{len(archive.namelist())} girdi")
    names = set(archive.namelist())
    required = ["AndroidManifest.xml", "classes.dex", "resources.arsc"] + [f"assets/{a}" for a in ASSETS]
    missing = [n for n in required if n not in names]
    report.check(not missing, "zorunlu dosyalar", "eksik: " + ", ".join(missing) if missing else "tamam")

    different = [a for a in ASSETS
                 if f"assets/{a}" in names and archive.read(f"assets/{a}") != (ROOT / "app" / "assets" / a).read_bytes()]
    report.check(not different, "oyun dosyaları kaynakla aynı", ", ".join(different) or "bayt bayt aynı")

    if "classes.dex" in names:
        dex = archive.read("classes.dex")
        valid = len(dex) > 112 and dex[:4] == b"dex\n" and struct.unpack("<I", dex[32:36])[0] == len(dex)
        report.check(valid, "classes.dex başlığı", f"{len(dex)} bayt")
        report.check(b"Lcom/viceworld/mobile/lite/MainActivity;" in dex, "MainActivity dex içinde")

    if "resources.arsc" in names:
        info = archive.getinfo("resources.arsc")
        stored = info.compress_type == zipfile.ZIP_STORED
        aligned = data_offset(path, info) % 4 == 0
        report.check(stored and aligned, "resources.arsc sıkıştırılmamış ve hizalı (Android 11+)")

    directory = central_directory_offset(raw)
    signed = directory > 16 and raw[directory - 16:directory] == b"APK Sig Block 42"
    report.check(signed, "APK imza bloğu (v2/v3)")


def check_badging(path, report, require):
    aapt2 = find_tool("aapt2")
    if not aapt2:
        report.add("KALDI" if require else "ATLANDI", "aapt2 bulunamadı")
        return
    result = subprocess.run([aapt2, "dump", "badging", str(path)], capture_output=True, text=True)
    if not report.check(result.returncode == 0, "aapt2 paketi okuyabiliyor", result.stderr.strip()[:300]):
        return
    out = result.stdout
    package = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']*)'", out, re.M)
    report.check(bool(package) and package.group(1) == PACKAGE, "paket adı",
                 " ".join(package.groups()) if package else "okunamadı")
    minimum = re.search(r"^(?:sdkVersion|minSdkVersion):'(\d+)'", out, re.M)
    target = re.search(r"^targetSdkVersion:'(\d+)'", out, re.M)
    report.check(bool(minimum) and minimum.group(1) == "24", "en düşük Android sürümü (API 24)")
    report.check(bool(target) and target.group(1) == "34", "hedef API 34")
    report.check(f"launchable-activity: name='{PACKAGE}.MainActivity'" in out, "başlatılabilir etkinlik")
    permissions = re.findall(r"^uses-permission[^:]*: name='([^']+)'", out, re.M)
    report.check(not permissions, "izin istemiyor", ", ".join(permissions))


def check_signature(path, report, require):
    apksigner = find_tool("apksigner")
    if not apksigner:
        report.add("KALDI" if require else "ATLANDI", "apksigner bulunamadı")
        return
    result = subprocess.run([apksigner, "verify", "--verbose", "--print-certs", str(path)], capture_output=True, text=True)
    report.check(result.returncode == 0, "apksigner doğrulaması", result.stderr.strip()[:300])
    for line in result.stdout.splitlines():
        if "scheme" in line.lower() or "SHA-256 digest" in line:
            report.add("BILGI", line.strip())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("apk", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--require-tools", action="store_true")
    args = parser.parse_args()

    report = Report()
    if report.check(args.apk.is_file(), "APK dosyası var", str(args.apk)):
        check_archive(args.apk, report)
        check_badging(args.apk, report, args.require_tools)
        check_signature(args.apk, report, args.require_tools)
        report.add("BILGI", "SHA-256", hashlib.sha256(args.apk.read_bytes()).hexdigest())
    skipped = sum(line.startswith("[ATLANDI]") for line in report.lines)
    passed = "ÇALIŞTIRILAN DENETİMLER GEÇTİ" + (f" ({skipped} denetim ATLANDI)" if skipped else "")
    report.lines.append("SONUC: " + (passed if report.failed == 0 else f"{report.failed} DENETİM KALDI"))
    text = "\n".join(report.lines) + "\n"
    print(text, end="")
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(text, encoding="utf-8")
    return 1 if report.failed else 0


if __name__ == "__main__":
    sys.exit(main())

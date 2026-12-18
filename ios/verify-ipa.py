#!/usr/bin/env python3
"""Strictly validate an unsigned Room Rise IPA for iPhone sideloading.

Usage: python3 ios/verify-ipa.py RoomRise.ipa [--bundle-id ID] [--version X.Y.Z]
Exits non-zero with a clear message if anything is wrong.
"""
import argparse
import plistlib
import re
import sys
import zipfile

APP = "Payload/App.app/"
MACHO_ARM64 = bytes.fromhex("cffaedfe0c000001")  # 64-bit Mach-O, CPU_TYPE_ARM64


def fail(message: str) -> None:
    print(f"IPA INVALID: {message}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("ipa")
    parser.add_argument("--bundle-id")
    parser.add_argument("--version")
    args = parser.parse_args()

    if not args.ipa.endswith(".ipa"):
        fail(f"{args.ipa} must end in .ipa")
    try:
        archive = zipfile.ZipFile(args.ipa)
    except zipfile.BadZipFile:
        fail("file is not a valid zip archive")
    bad = archive.testzip()
    if bad:
        fail(f"corrupt zip entry: {bad}")

    names = archive.namelist()
    top = {name.split("/", 1)[0] for name in names}
    if top != {"Payload"}:
        fail(f"top level must contain only Payload/, found: {sorted(top)}")
    stray = [n for n in names if n not in ("Payload/", APP) and not n.startswith(APP)]
    if stray:
        fail(f"Payload/ must contain only App.app, found: {stray[:5]}")
    if any("__MACOSX" in n or n.endswith(".DS_Store") for n in names):
        fail("archive contains macOS metadata (__MACOSX/.DS_Store)")

    try:
        info = plistlib.loads(archive.read(APP + "Info.plist"))
    except KeyError:
        fail("Payload/App.app/Info.plist is missing")

    bundle_id = info.get("CFBundleIdentifier", "")
    if not re.fullmatch(r"[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", bundle_id):
        fail(f"CFBundleIdentifier is not a valid reverse-DNS ID: {bundle_id!r}")
    if args.bundle_id and bundle_id != args.bundle_id:
        fail(f"CFBundleIdentifier is {bundle_id!r}, expected {args.bundle_id!r}")

    short_version = info.get("CFBundleShortVersionString", "")
    if not re.fullmatch(r"\d+(\.\d+){0,2}", short_version):
        fail(f"CFBundleShortVersionString must look like 1.2.3, got {short_version!r}")
    if args.version and short_version != args.version:
        fail(f"CFBundleShortVersionString is {short_version!r}, expected {args.version!r}")

    build = info.get("CFBundleVersion", "")
    if not re.fullmatch(r"\d+(\.\d+){0,2}", build):
        fail(f"CFBundleVersion must be numeric, got {build!r}")
    if "$(" in repr(info):
        fail("Info.plist still contains unexpanded $(...) build variables")
    if "iPhoneOS" not in info.get("CFBundleSupportedPlatforms", []):
        fail("CFBundleSupportedPlatforms does not include iPhoneOS (simulator build?)")

    executable = info.get("CFBundleExecutable", "")
    try:
        header = archive.read(APP + executable)[:8]
    except KeyError:
        fail(f"executable Payload/App.app/{executable} is missing")
    if header != MACHO_ARM64:
        fail(f"executable is not an arm64 iPhone binary (header {header.hex()})")

    for required in ("public/index.html", "capacitor.config.json", "Frameworks/Capacitor.framework/"):
        if not any(n.startswith(APP + required) for n in names):
            fail(f"missing {APP}{required}")

    print("IPA OK")
    print(f"  structure:  Payload/App.app ({len(names)} entries)")
    print(f"  bundle id:  {bundle_id}")
    print(f"  version:    {short_version} (build {build})")
    print(f"  name:       {info.get('CFBundleDisplayName', info.get('CFBundleName', ''))}")
    print(f"  min iOS:    {info.get('MinimumOSVersion', '?')}")
    print(f"  binary:     {executable} (arm64)")


if __name__ == "__main__":
    main()

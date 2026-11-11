"""Create the "Lecture Switch Test" Anki profile, holding one deck package with its media.

    "$HOME/Library/Application Support/AnkiProgramFiles/.venv/bin/python" \
        scripts/make_test_profile.py --package "<deck>.apkg"

Close Anki first. This runs on Anki's own Python because it uses Anki's profile
manager, so the profile is added exactly as File > Switch Profile > Add does.
Other profiles are not touched.

SWE-061 deviation (R15): a development tool that needs Anki's GUI package
(aqt), verified by opening the profile in Anki rather than by unit tests.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest
from aqt.profiles import ProfileManager

DEFAULT_BASE = Path.home() / "Library" / "Application Support" / "Anki2"
DEFAULT_NAME = "Lecture Switch Test"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create a test profile from a deck package.")
    parser.add_argument("--package", type=Path, required=True, help="the .apkg to import")
    parser.add_argument("--base", type=Path, default=DEFAULT_BASE, help="Anki's data folder")
    parser.add_argument("--name", default=DEFAULT_NAME, help="the new profile's name")
    args = parser.parse_args(argv)
    if not args.package.is_file():
        print(f"error: {args.package} does not exist", file=sys.stderr)
        return 1

    manager = ProfileManager(args.base)
    manager.setupMeta()
    if args.name in manager.profiles():
        print(f"error: profile {args.name!r} exists; remove it in Anki first", file=sys.stderr)
        return 1
    folder = args.base / args.name
    if folder.exists():
        print(f"error: {folder} exists but isn't a profile; move it aside first", file=sys.stderr)
        return 1
    manager.create(args.name)

    # create() only records the profile; its folder and collection come next.
    folder.mkdir()
    collection = Collection(str(folder / "collection.anki2"))
    try:
        request = ImportAnkiPackageRequest(
            package_path=str(args.package),
            options=ImportAnkiPackageOptions(with_scheduling=False, with_deck_configs=True),
        )
        result = collection.import_anki_package(request)
        print(f"{args.name}: imported {len(result.log.new)} notes into {folder}")
    finally:
        collection.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Build the private test fixtures from decks and collections on this machine.

    uv run python scripts/build_fixtures.py \
        --anatomy-apkg "<path to the USU Official Anatomy Deck .apkg>" \
        --personal-collection "<path to an Anki profile's collection.anki2>"

Both sources are the school's copyright or personal review history, so the
output goes to fixtures/private/, which git ignores. From a package only the
collection database is extracted. Its media (hundreds of MB of photos) stays in
the zip, because no test reads it.
"""

from __future__ import annotations

import argparse
import shutil
import sqlite3
import sys
import zipfile
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from anki.collection import Collection

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "fixtures" / "private"
# Package members, by Anki generation. A modern export pairs the real collection
# with a stub collection.anki2 that only says "please update Anki", so the stub
# is used only when nothing newer is present.
LEGACY_21_MEMBER = "collection.anki21"
COMPRESSED_MEMBER = "collection.anki21b"
LEGACY_2_MEMBER = "collection.anki2"
# The anatomy deck's collection is 8 MB; this bound only stops a hostile zip.
MAX_COLLECTION_BYTES = 2 * 1024**3


class FixtureError(RuntimeError):
    """A source that cannot become a fixture, with the reason and the fix."""


@dataclass(frozen=True)
class CollectionSummary:
    notes: int
    cards: int
    decks: tuple[str, ...]


def choose_collection_member(names: list[str]) -> str:
    """The package member that holds the real collection. Raises FixtureError."""
    available = set(names)
    if LEGACY_21_MEMBER in available:
        return LEGACY_21_MEMBER
    if COMPRESSED_MEMBER in available:
        raise FixtureError(
            "the package uses Anki's compressed format (collection.anki21b), which this "
            "builder can't read yet. Export it again from Anki with "
            "'Support older Anki versions' ticked."
        )
    if LEGACY_2_MEMBER in available:
        return LEGACY_2_MEMBER
    shown = sorted(available)[:10]
    raise FixtureError(f"no Anki collection inside the package; it lists {shown}")


def extract_package_collection(package: Path, destination: Path, *, force: bool) -> None:
    """Write the collection database inside `package` to `destination`."""
    _require_file(package)
    _prepare_destination(destination, force=force)
    try:
        with zipfile.ZipFile(package) as archive:
            info = archive.getinfo(choose_collection_member(archive.namelist()))
            if info.file_size > MAX_COLLECTION_BYTES:
                raise FixtureError(
                    f"{info.filename} is {info.file_size} bytes, over {MAX_COLLECTION_BYTES}"
                )
            with archive.open(info) as source, destination.open("wb") as target:
                shutil.copyfileobj(source, target)
    except zipfile.BadZipFile as error:
        raise FixtureError(f"{package.name} is not a valid .apkg (zip) file: {error}") from error


def copy_collection(source: Path, destination: Path, *, force: bool) -> None:
    """Copy a collection through SQLite's backup API, so the copy is consistent."""
    _require_file(source)
    _prepare_destination(destination, force=force)
    try:
        with (
            closing(sqlite3.connect(f"{source.as_uri()}?mode=ro", uri=True)) as reader,
            closing(sqlite3.connect(destination)) as writer,
        ):
            reader.backup(writer)
    except sqlite3.OperationalError as error:
        raise FixtureError(
            f"could not read {source}: {error}. If Anki is open on this profile, close it first."
        ) from error


def describe_collection(path: Path) -> CollectionSummary:
    """Open the collection at `path` and count what it holds."""
    _require_file(path)
    collection = Collection(str(path))
    try:
        decks = tuple(sorted(entry.name for entry in collection.decks.all_names_and_ids()))
        return CollectionSummary(
            notes=collection.note_count(), cards=int(collection.card_count()), decks=decks
        )
    finally:
        collection.close()


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    out: Path = args.out
    built: list[tuple[str, Path]] = []
    try:
        if args.anatomy_apkg is not None:
            target = out / "anatomy" / "collection.anki2"
            extract_package_collection(args.anatomy_apkg, target, force=args.force)
            built.append(("anatomy", target))
        if args.personal_collection is not None:
            target = out / "personal" / "collection.anki2"
            copy_collection(args.personal_collection, target, force=args.force)
            built.append(("personal", target))
        for label, path in built:
            summary = describe_collection(path)
            print(
                f"{label}: {summary.notes} notes, {summary.cards} cards, {len(summary.decks)} decks"
            )
            print(f"  {path}")
    except FixtureError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    return 0


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Build the private test fixtures.")
    parser.add_argument("--anatomy-apkg", type=Path, help="the USU anatomy deck package")
    parser.add_argument("--personal-collection", type=Path, help="an Anki profile's collection")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="fixtures folder")
    parser.add_argument("--force", action="store_true", help="replace fixtures that exist")
    args = parser.parse_args(argv)
    if args.anatomy_apkg is None and args.personal_collection is None:
        parser.error("give --anatomy-apkg, --personal-collection, or both")
    return args


def _require_file(path: Path) -> None:
    if not path.is_file():
        raise FixtureError(f"{path} does not exist or is not a file")


def _prepare_destination(path: Path, *, force: bool) -> None:
    if path.exists():
        if not force:
            raise FixtureError(f"{path} exists; pass --force to rebuild it")
        path.unlink()
    path.parent.mkdir(parents=True, exist_ok=True)


if __name__ == "__main__":
    sys.exit(main())

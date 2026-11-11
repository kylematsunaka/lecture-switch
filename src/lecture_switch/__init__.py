"""Lecture Switch: switch Anki cards on by lecture, from a curriculum pack.

Anki loads this folder as an add-on. The Qt wiring lives in `anki_entry` and is
only imported when Anki's GUI package is present, so the tests can import the
rest of the package with nothing but the `anki` library installed.
"""

import importlib.util

if importlib.util.find_spec("aqt") is not None:
    from .anki_entry import register

    register()

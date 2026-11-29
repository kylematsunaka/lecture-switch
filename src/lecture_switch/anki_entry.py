"""Anki's side: puts the Lecture Switch screen in place of Anki's deck list.

Only stable add-on hooks are used, never patches to Anki's internals:
- webview_will_set_content swaps the deck list's page for the app's bundle;
- webview_did_receive_js_message answers the app's messages;
- state_did_change gives the bottom bar back when the student leaves home;
- profile_did_open and profile_will_close check for an update and install a
  downloaded one (autoupdate).

SWE-061 deviation (R15): this module is GUI glue that only runs inside Anki's Qt
app, so it is verified by running Anki (README, "Try it in Anki"). Every
decision it makes is delegated to a tested module.
"""

from __future__ import annotations

import json
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import Any

import aqt
from anki.collection import Collection, OpChanges, SearchNode
from anki.decks import DeckId
from aqt import gui_hooks, mw
from aqt.deckbrowser import DeckBrowser, DeckBrowserBottomBar
from aqt.deckoptions import display_options_for_deck_id
from aqt.operations import CollectionOp, QueryOp
from aqt.qt import QAction
from aqt.utils import getFile, tooltip
from aqt.webview import WebContent

from . import bridge
from .autoupdate import Updater

ADDON_FOLDER = Path(__file__).resolve().parent
WEB_DIR = ADDON_FOLDER / "web"
APP_JS = "app.js"
APP_CSS = "app.css"
ROOT_ID = "lecture-switch-root"
REPLACE_HOME = "replace_home"
# Anki keeps an add-on's user_files folder across updates.
PACK_FOLDER = ADDON_FOLDER / "user_files" / "packs"


def register() -> None:
    """Wire the add-on into Anki. A no-op when aqt is importable but Anki isn't running."""
    if mw is None:
        return
    home = HomeScreen(addon_name=__name__.split(".")[0])
    bridge.configure(PACK_FOLDER)
    mw.addonManager.setWebExports(__name__, r"web/.+\.(js|css)$")
    gui_hooks.webview_will_set_content.append(home.on_will_set_content)
    gui_hooks.webview_did_receive_js_message.append(home.on_js_message)
    gui_hooks.state_did_change.append(home.on_state_did_change)
    gui_hooks.profile_did_open.append(home.updater.on_profile_open)
    gui_hooks.profile_will_close.append(home.updater.install_pending)
    home.add_tools_menu()


class HomeScreen:
    """The add-on's state inside one Anki session."""

    def __init__(self, addon_name: str) -> None:
        self.addon_name = addon_name
        self.bottom_bar_hidden = False
        self.warned_missing_bundle = False
        self.toggle_action: QAction | None = None
        self.updater = Updater(addon_name)

    # Settings

    def replace_home(self) -> bool:
        config = mw.addonManager.getConfig(self.addon_name) or {}
        return bool(config.get(REPLACE_HOME, True))

    def set_replace_home(self, enabled: bool) -> None:
        config = mw.addonManager.getConfig(self.addon_name) or {}
        config[REPLACE_HOME] = enabled
        mw.addonManager.writeConfig(self.addon_name, config)
        if self.toggle_action is not None:
            self.toggle_action.setChecked(enabled)
        if mw.state == "deckBrowser":
            mw.deckBrowser.refresh()

    def takes_over_home(self) -> bool:
        # Once an update has replaced the files, the new screen would talk to
        # this session's old Python, so Anki's own list shows until a restart.
        if not self.replace_home() or self.updater.files_replaced:
            return False
        ready = (WEB_DIR / APP_JS).is_file() and (WEB_DIR / APP_CSS).is_file()
        if not ready and not self.warned_missing_bundle:
            self.warned_missing_bundle = True
            print(f"Lecture Switch: {WEB_DIR} has no built screen; run `npm run build` in web/.")
        return ready

    # Hooks

    def on_will_set_content(self, web_content: WebContent, context: object | None) -> None:
        if not isinstance(context, DeckBrowser | DeckBrowserBottomBar):
            return
        if not self.takes_over_home():
            return
        if isinstance(context, DeckBrowserBottomBar):
            # The deck list's bottom buttons (Shared, Create Deck, Import) are
            # replaced by the app's own controls, so the bar is hidden.
            web_content.body = ""
            mw.bottomWeb.hide()
            self.bottom_bar_hidden = True
            return
        base = f"/_addons/{self.addon_name}/web"
        web_content.body = f'<div id="{ROOT_ID}"></div>'
        web_content.css = [css for css in web_content.css if css != "css/deckbrowser.css"]
        web_content.css.append(f"{base}/{APP_CSS}")
        web_content.js = ["js/webview.js", f"{base}/{APP_JS}"]

    def on_state_did_change(self, new_state: str, old_state: str) -> None:
        if old_state == "deckBrowser" and new_state != "deckBrowser" and self.bottom_bar_hidden:
            mw.bottomWeb.show()
            self.bottom_bar_hidden = False

    def on_js_message(
        self, handled: tuple[bool, Any], message: str, context: object | None
    ) -> tuple[bool, Any]:
        if not message.startswith(bridge.PREFIX):
            return handled
        try:
            request = bridge.parse_request(message)
        except bridge.BridgeError as error:
            return True, bridge.failure(error)
        if mw.col is None:
            return True, {"ok": False, "code": "closed", "error": "The collection is closed."}
        if request.type in bridge.SLOW_TYPES:
            self.start_query(request)
            return True, {"ok": True, "pending": True}
        if request.type in bridge.SYNC_TYPES:
            return True, self.run_sync(mw.col, request)
        if request.type == "importPack":
            mw.progress.single_shot(0, lambda: self.import_pack(request.id))
            return True, {"ok": True, "pending": True}
        if request.type in bridge.OP_TYPES:
            self.start_op(request)
            return True, {"ok": True, "pending": True}
        if request.type in bridge.APP_TYPES:
            return True, self.run_app(request)
        return True, self.run_action(request)

    # Message kinds

    def run_sync(self, col: Collection, request: bridge.Request) -> dict[str, Any]:
        try:
            return bridge.success(bridge.run_sync(col, request))
        except bridge.EXPECTED_ERRORS as error:
            return bridge.failure(error)
        except Exception as error:
            # The screen is waiting on this reply; report the bug there and in
            # Anki's console rather than leave it hanging.
            traceback.print_exc()
            return bridge.failure(error)

    def start_query(self, request: bridge.Request) -> None:
        """A read that scans the collection: run off the main thread, answered when done."""

        def on_failure(error: Exception) -> None:
            if not isinstance(error, bridge.EXPECTED_ERRORS):
                traceback.print_exception(error)
            self.reply(request.id, bridge.failure(error))

        QueryOp(
            parent=mw,
            op=lambda col: bridge.run_sync(col, request),
            success=lambda data: self.reply(request.id, bridge.success(data)),
        ).failure(on_failure).run_in_background()

    def import_pack(self, request_id: int) -> None:
        """Let the student pick a pack file, then check it and keep a copy."""
        # The key makes Anki remember the folder the last pack came from.
        chosen = getFile(
            mw,
            "Add a curriculum pack",
            None,
            filter="Curriculum pack (*.json)",
            key="lectureSwitchPack",
        )
        if not chosen or mw.col is None:
            self.reply(request_id, {"ok": False, "code": "cancelled", "error": "No file chosen."})
            return
        try:
            data = bridge.install_pack(mw.col, Path(str(chosen)))
        except (*bridge.EXPECTED_ERRORS, OSError) as error:
            self.reply(request_id, bridge.failure(error))
            return
        self.reply(request_id, bridge.success(data))

    def start_op(self, request: bridge.Request) -> None:
        payload: dict[str, Any] = {}

        def op(col: Collection) -> OpChanges:
            changes, data = bridge.run_op(col, request)
            payload.update(data)
            return changes

        def on_failure(error: Exception) -> None:
            if not isinstance(error, bridge.EXPECTED_ERRORS):
                traceback.print_exception(error)
            self.reply(request.id, bridge.failure(error))

        def on_success(_changes: OpChanges) -> None:
            if request.type == "revertAll":
                self.after_revert()
            self.reply(request.id, bridge.success(payload))

        # Initiated by the deck browser, so Anki doesn't redraw this page under
        # the student; the screen refreshes its own data from the reply.
        CollectionOp(parent=mw, op=op).success(on_success).failure(on_failure).run_in_background(
            initiator=mw.deckBrowser
        )

    def run_app(self, request: bridge.Request) -> dict[str, Any]:
        """Messages about the add-on itself: its version, updates, and finishing a revert."""
        try:
            if request.type == "updateStatus":
                return bridge.success(self.updater.status())
            if request.type == "setAutoUpdate":
                return bridge.success(self.updater.set_auto(bridge.bool_arg(request.args, "on")))
            if request.type == "finishRevert":
                remove = bridge.bool_arg(request.args, "removeAddon", default=False)
                mw.progress.single_shot(0, lambda: self.finish_revert(remove))
                return bridge.success({})
        except bridge.EXPECTED_ERRORS as error:
            return bridge.failure(error)
        # checkUpdate: answered when the feed has been read.
        self.updater.check(lambda status: self.reply(request.id, bridge.success(status)))
        return {"ok": True, "pending": True}

    def after_revert(self) -> None:
        """The collection is reverted: drop the add-on's own settings and downloads.

        Anki's own deck list comes back; Tools > Lecture Switch home turns this on again.
        """
        self.updater.forget()
        mw.addonManager.writeConfig(self.addon_name, {REPLACE_HOME: False})
        if self.toggle_action is not None:
            self.toggle_action.blockSignals(True)
            self.toggle_action.setChecked(False)
            self.toggle_action.blockSignals(False)

    def finish_revert(self, remove_addon: bool) -> None:
        """After the screen has cleared its own storage: show Anki's list, and remove the add-on."""
        if remove_addon:
            if Path(mw.addonManager.addonsFolder(self.addon_name)).is_symlink():
                tooltip("This is a development copy, so it stays. Everything else is reverted.")
            else:
                mw.addonManager.deleteAddon(self.addon_name)
                tooltip("Lecture Switch is reverted and removed. Restart Anki to finish.", 8000)
        if mw.state == "deckBrowser":
            mw.deckBrowser.refresh()

    def run_action(self, request: bridge.Request) -> dict[str, Any]:
        try:
            action = self.action_for(request)
        except bridge.EXPECTED_ERRORS as error:
            return bridge.failure(error)
        # After the reply: most actions replace this page or open a window.
        mw.progress.single_shot(0, action)
        return bridge.success({})

    def action_for(self, request: bridge.Request) -> Callable[[], None]:
        args = request.args
        if request.type == "study":
            deck_id = self.existing_deck(bridge.int_arg(args, "deckId", minimum=1))
            return lambda: self.study(deck_id)
        if request.type == "openBrowser":
            note_ids = bridge.int_list_arg(args, "noteIds", maximum=bridge.MAX_BROWSER_NOTES)
            search = (SearchNode(parsable_text="nid:" + ",".join(map(str, note_ids))),)
            return lambda: aqt.dialogs.open("Browser", mw, search=search)
        if request.type == "openDeckOptions":
            deck_id = self.existing_deck(bridge.int_arg(args, "deckId", minimum=1))
            return lambda: display_options_for_deck_id(deck_id)
        if request.type == "setClassicHome":
            classic = bridge.bool_arg(args, "classic")
            return lambda: self.set_replace_home(not classic)
        simple: dict[str, Callable[[], None]] = {
            "openPreferences": mw.onPrefs,
            "importDeck": mw.onImport,
            "openAnkiAdd": mw.onAddCard,
        }
        return simple[request.type]

    def existing_deck(self, deck_id: int) -> DeckId:
        if mw.col is None or mw.col.decks.name_if_exists(DeckId(deck_id)) is None:
            raise bridge.BridgeError(f"no deck with id {deck_id}")
        return DeckId(deck_id)

    def study(self, deck_id: DeckId) -> None:
        if mw.col is None:
            return
        mw.col.decks.select(deck_id)
        mw.col.startTimebox()
        mw.moveToState("review")

    def reply(self, request_id: int, payload: dict[str, Any]) -> None:
        if mw.state != "deckBrowser":
            return
        mw.web.eval(
            "window.lectureSwitch && window.lectureSwitch.reply("
            f"{json.dumps(request_id)}, {json.dumps(payload)});"
        )

    # Menu

    def add_tools_menu(self) -> None:
        toggle = QAction("Lecture Switch home", mw)
        toggle.setCheckable(True)
        toggle.setChecked(self.replace_home())
        toggle.toggled.connect(self.set_replace_home)
        self.toggle_action = toggle
        reload_screen = QAction("Reload Lecture Switch screen", mw)
        reload_screen.triggered.connect(self.reload_screen)
        mw.form.menuTools.addSeparator()
        mw.form.menuTools.addAction(toggle)
        mw.form.menuTools.addAction(reload_screen)

    def reload_screen(self) -> None:
        if mw.state == "deckBrowser":
            mw.deckBrowser.refresh()
        else:
            tooltip("Go to Decks to see the Lecture Switch screen.")

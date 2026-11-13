from __future__ import annotations

import random

from lecture_switch.topics import MIN_SHARED, SPLIT_OVER, topic_paths


def notes(*groups: tuple[str, int]) -> dict[int, str]:
    """Note texts: each (text, count) makes `count` notes, numbered so no two are the same."""
    texts: dict[int, str] = {}
    for text, count in groups:
        for _ in range(count):
            number = len(texts) + 1
            texts[number] = text.replace("#", f"item{_word(number)}")
    return texts


def _word(number: int) -> str:
    """A different letters-only word for each number, so it never repeats across notes."""
    return "".join(chr(ord("a") + int(digit)) for digit in str(number))


def folders(paths: dict[int, tuple[str, ...]]) -> dict[tuple[str, ...], int]:
    counted: dict[tuple[str, ...], int] = {}
    for path in paths.values():
        counted[path] = counted.get(path, 0) + 1
    return counted


def test_notes_sharing_a_phrase_become_a_folder_named_for_it() -> None:
    texts = notes(
        ("The brachial plexus: #", 6),
        ("The rotator cuff: #", 5),
        ("Unrelated #", 20),
    )
    assert folders(topic_paths(texts)) == {("Brachial plexus",): 6, ("Rotator cuff",): 5}


def test_a_phrase_wins_over_a_word_covering_the_same_notes() -> None:
    texts = notes(("femoral triangle: #", 8), ("something else #", 40))
    assert set(folders(topic_paths(texts))) == {("Femoral triangle",)}


def test_a_word_wins_when_it_covers_clearly_more() -> None:
    texts = notes(
        ("axillary nerve injury #", 5),
        ("radial nerve injury #", 5),
        ("ulnar nerve palsy #", 5),
        ("unrelated filler text #", 60),
    )
    assert folders(topic_paths(texts)) == {("Nerve",): 15}


def test_plurals_fold_into_one_word() -> None:
    texts = notes(("coronary arteries #", 3), ("the coronary artery #", 3), ("other #", 30))
    paths = topic_paths(texts)
    assert len(paths) == 6
    assert len(set(paths.values())) == 1


def test_filler_and_card_wording_never_name_a_folder() -> None:
    texts = notes(
        ("Name the structure indicated by the arrow: #", 10),
        ("Which of the following is superior to the #", 10),
    )
    assert topic_paths(texts) == {}


def test_a_phrase_does_not_reach_across_punctuation_or_a_filler_word() -> None:
    texts = notes(("Origin: scapula. Humerus is the #", 6), ("other #", 30))
    names = {path[0] for path in topic_paths(texts).values()}
    assert "Scapula humerus" not in names
    assert names <= {"Origin", "Scapula", "Humerus", "Origin scapula"}


def test_a_term_on_too_much_of_the_deck_is_not_a_folder() -> None:
    texts = notes(("anatomy of the kidney #", 6), ("anatomy of the liver #", 6), ("anatomy #", 28))
    assert folders(topic_paths(texts)) == {("Kidney",): 6, ("Liver",): 6}


def test_a_term_fewer_than_four_notes_share_is_not_a_folder() -> None:
    texts = notes(("pancreas #", MIN_SHARED - 1), ("other #", 30))
    assert topic_paths(texts) == {}


def test_too_few_notes_make_no_folders() -> None:
    assert topic_paths(notes(("brachial plexus #", MIN_SHARED))) == {}
    assert topic_paths({}) == {}


def test_a_long_folder_splits_once_by_phrase_then_by_word() -> None:
    texts = notes(
        ("sciatic nerve course #", 30),
        ("tibial nerve course #", 30),
        ("a nerve with a ganglion #", 10),
        ("a nerve #", 5),
        ("unrelated filler text #", 400),
    )
    assert SPLIT_OVER < 75
    assert folders(topic_paths(texts)) == {
        ("Nerve", "Sciatic nerve"): 30,
        ("Nerve", "Tibial nerve"): 30,
        ("Nerve", "Ganglion"): 10,
        # Sharing nothing more, these stay in the folder itself.
        ("Nerve",): 5,
    }


def test_the_same_notes_always_give_the_same_folders() -> None:
    texts = notes(
        ("brachial plexus roots #", 7),
        ("brachial plexus cords #", 7),
        ("lumbar plexus roots #", 7),
        ("sacral plexus cords #", 7),
        ("other things entirely #", 60),
    )
    first = topic_paths(texts)
    shuffled = list(texts.items())
    random.Random(3).shuffle(shuffled)  # noqa: S311 (a fixed shuffle, not a secret)
    assert topic_paths(dict(shuffled)) == first
    assert topic_paths(texts) == first


def test_every_note_gets_at_most_one_folder_and_its_text_holds_the_name() -> None:
    texts = notes(
        ("mitral valve stenosis #", 9),
        ("aortic valve stenosis #", 9),
        ("unrelated filler text #", 60),
    )
    for note, path in topic_paths(texts).items():
        assert path[-1].casefold().split()[0] in texts[note].casefold()

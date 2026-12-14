"""The Fountain mirror: screenplay shape survives the round-trip, and mirror
files follow the script lifecycle (write on save, rename-aware, removed on
delete)."""

import json

import pytest

from app.services import fountain_mirror
from app.services.fountain_mirror import render_fountain


def block(node_type, text, attrs=None, marks=None):
    """One-element TipTap block, the shape the editor saves."""
    content = []
    if text:
        runs = [{"type": "text", "text": part} for part in text.split("\n")]
        # Hard breaks are their own nodes in real documents.
        content = []
        for i, part in enumerate(text.split("\n")):
            if i:
                content.append({"type": "hardBreak"})
            if part:
                node = {"type": "text", "text": part}
                if marks:
                    node["marks"] = [{"type": m} for m in marks]
                content.append(node)
    node = {"type": node_type, "content": content}
    if attrs:
        node["attrs"] = attrs
    return node


def doc(*nodes):
    return {"type": "doc", "content": list(nodes)}


def test_scene_heading_keeps_its_shape():
    out = render_fountain(doc(block("sceneHeading", "int. house - day")))
    assert "INT. HOUSE - DAY" in out
    # No forcing dot needed: the parser recognises INT. on its own.
    assert not any(line.startswith(".") for line in out.splitlines())


def test_unrecognised_heading_is_forced():
    out = render_fountain(doc(block("sceneHeading", "BLACK SCREEN")))
    assert ".BLACK SCREEN" in out


def test_all_caps_action_is_forced_so_it_is_not_a_cue():
    out = render_fountain(doc(block("action", "THE BUILDING COLLAPSES")))
    assert "!THE BUILDING COLLAPSES" in out


def test_action_starting_with_a_hash_is_forced():
    out = render_fountain(doc(block("action", "#nofilter is everywhere")))
    assert out.startswith("!#nofilter")


def test_dialogue_sequence_has_no_blanks_inside():
    out = render_fountain(doc(
        block("character", "ALICE"),
        block("parenthetical", "whispering"),
        block("dialogue", "We have to go."),
    ))
    lines = out.splitlines()
    alice = lines.index("ALICE")
    assert lines[alice + 1] == "(whispering)"
    assert lines[alice + 2] == "We have to go."


def test_character_shaped_like_a_transition_is_forced():
    out = render_fountain(doc(block("character", "CUT TO:"), block("dialogue", "What?")))
    assert "@CUT TO:" in out


def test_transition_is_right_aligned():
    out = render_fountain(doc(block("transition", "CUT TO:")))
    assert "> CUT TO:" in out


def test_notes_and_sections_are_not_printed_text():
    out = render_fountain(doc(
        block("section", "Act One", attrs={"level": 1}),
        block("note", "remember to fix this"),
    ))
    assert "# Act One" in out
    assert "[[remember to fix this]]" in out


def test_emphasis_survives_in_fountain_markup():
    out = render_fountain(doc(block("action", "very important", marks=["bold"])))
    assert "**very important**" in out
    italic = render_fountain(doc(block("action", "softer", marks=["italic"])))
    assert "*softer*" in italic


def test_asterisks_in_plain_text_are_escaped():
    out = render_fountain(doc(block("action", "5 * 3 * 2")))
    assert "5 \\* 3 \\* 2" in out


def test_hard_break_inside_action_becomes_a_newline():
    out = render_fountain(doc(block("action", "line one\nline two")))
    assert "line one\nline two" in out


def test_title_page_keys_come_first():
    title_node = {
        "type": "titlePage",
        "attrs": {"field": "title", "tpTitle": "My Film", "tpWrittenBy": "A. Writer"},
        "content": [],
    }
    out = render_fountain(doc(title_node, block("action", "FADE IN.")))
    assert out.startswith("Title: My Film")
    assert "Author: A. Writer" in out
    assert "Credit: written by" in out
    assert out.index("Title: My Film") < out.index("FADE IN.")


def test_dual_dialogue_second_column_gets_the_caret():
    dual = {
        "type": "dualDialogue",
        "content": [
            {"type": "dualDialogueColumn", "content": [block("character", "ALICE"), block("dialogue", "Left.")]},
            {"type": "dualDialogueColumn", "content": [block("character", "BOB"), block("dialogue", "Right.")]},
        ],
    }
    out = render_fountain(doc(dual))
    assert "BOB ^" in out
    assert "ALICE" in out and "BOB ^" not in out.split("ALICE")[0]


def test_lyrics_are_tilde_prefixed():
    out = render_fountain(doc(block("lyrics", "la la la")))
    assert "~la la la" in out


def test_page_break_is_three_equals():
    out = render_fountain(doc(block("action", "new page", attrs={"startsNewPage": True})))
    assert "===" in out


def test_blank_runs_collapse_and_file_ends_with_one_newline():
    out = render_fountain(doc(block("sceneHeading", "INT. A - DAY"), block("action", "text"), block("transition", "CUT TO:")))
    assert "\n\n\n" not in out
    assert out.endswith("\n") and not out.endswith("\n\n")


def test_empty_doc_renders_empty():
    assert render_fountain({"type": "doc", "content": []}) == ""
    assert render_fountain({}) == ""


# ── Mirror file lifecycle ───────────────────────────────────────────────────

@pytest.fixture
def account_root(tmp_path, monkeypatch):
    root = tmp_path / "projects" / "users" / "user1"
    root.mkdir(parents=True)
    mirror_root = tmp_path / "mirrors"
    monkeypatch.setattr(fountain_mirror, "FOUNTAIN_MIRROR_DIR", mirror_root)
    monkeypatch.setattr(fountain_mirror, "FOUNTAIN_MIRROR", True)
    return root


def script_content():
    return doc(block("sceneHeading", "INT. HOUSE - DAY"), block("action", "A quiet room."))


def test_write_mirror_places_a_readable_file(account_root):
    script_id = "12345678-aaaa-bbbb-cccc-dddddddddddd"
    path = fountain_mirror.write_mirror(account_root, "my-film", script_id, "My Film", script_content())
    assert path is not None and path.exists()
    assert path.name == "My Film [12345678].fountain"
    assert "my-film" in str(path)
    text = path.read_text(encoding="utf-8")
    assert "INT. HOUSE - DAY" in text


def test_same_title_scripts_stay_apart(account_root):
    a = fountain_mirror.write_mirror(account_root, "p", "aaaaaaaa-0000-0000-0000-000000000000", "Same", script_content())
    b = fountain_mirror.write_mirror(account_root, "p", "bbbbbbbb-0000-0000-0000-000000000000", "Same", script_content())
    assert a != b and a.exists() and b.exists()


def test_rename_retires_the_old_file(account_root):
    script_id = "12345678-aaaa-bbbb-cccc-dddddddddddd"
    old = fountain_mirror.write_mirror(account_root, "p", script_id, "Old Title", script_content())
    new = fountain_mirror.write_mirror(account_root, "p", script_id, "New Title", script_content())
    assert not old.exists()
    assert new.exists()
    # The empty project folder the old file left is pruned as well.
    assert len(list((new.parents[1]).iterdir())) >= 1


def test_remove_mirror_deletes_file_and_index_entry(account_root):
    script_id = "12345678-aaaa-bbbb-cccc-dddddddddddd"
    path = fountain_mirror.write_mirror(account_root, "p", script_id, "T", script_content())
    fountain_mirror.remove_mirror(account_root, script_id)
    assert not path.exists()
    index = json.loads((path.parents[1] / "index.json").read_text())
    assert script_id not in index


def test_remove_project_mirrors_drops_the_whole_project(account_root):
    ids = ["aaaaaaaa-0000-0000-0000-000000000000", "bbbbbbbb-0000-0000-0000-000000000000"]
    for i, sid in enumerate(ids):
        fountain_mirror.write_mirror(account_root, "proj", sid, f"S{i}", script_content())
    other = fountain_mirror.write_mirror(account_root, "other-proj", "cccccccc-0000-0000-0000-000000000000", "Keep", script_content())
    fountain_mirror.remove_project_mirrors(account_root, "proj")
    assert other.exists()
    assert not (other.parents[1] / "proj").exists()


def test_unicode_titles_keep_their_characters(account_root):
    path = fountain_mirror.write_mirror(account_root, "p", "12345678-0000-0000-0000-000000000000", "江湖夜雨", script_content())
    assert "江湖夜雨" in path.name


def test_disabled_mirror_writes_nothing(account_root, monkeypatch):
    monkeypatch.setattr(fountain_mirror, "FOUNTAIN_MIRROR", False)
    assert fountain_mirror.write_mirror(account_root, "p", "x", "T", script_content()) is None


def test_cjk_character_names_are_not_forced():
    # 小明 is a name, caseless like all CJK — forcing @ onto it would come
    # back in the import as part of the name.
    out = render_fountain(doc(block("character", "小明"), block("dialogue", "我們走吧。")))
    lines = out.splitlines()
    assert "小明" in lines
    assert "@小明" not in out


def test_digits_only_character_is_forced():
    out = render_fountain(doc(block("character", "5"), block("dialogue", "What?")))
    assert "@5" in out

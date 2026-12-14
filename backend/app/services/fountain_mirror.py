"""Fountain mirrors — a plain-text copy of every script, written next to the
project data on each save.

The app's own document is the TipTap JSON the editor reads and writes. That
format is no use to a human browsing the data directory from the host, so
self-hosted servers also publish each script as a Fountain file — the one
screenplay interchange format that is readable as-is, in any editor. A
self-hoster who bind-mounts the data directory (the stock single-container
deployment does) can open, copy, grep and back up their screenplays straight
from the filesystem.

Mirrors are strictly derived artifacts:

- written on create/save/rename, removed on delete;
- never read back into the app — the JSON document stays the source of truth;
- lossless round-tripping is NOT the goal (the frontend's full exporter keeps
  that contract); these carry the screenplay's text with correct Fountain
  forcing so the file re-imports into the same shape.

Layout, inside the per-account data directory so ownership mirrors the app's:

    users/<id>/_mirrors/<project-slug>/<script-title> [<id8>].fountain
    users/<id>/_mirrors/index.json

The id8 suffix (first 8 of the script's UUID) keeps same-title scripts apart
without needing a scan. ``index.json`` maps script id → mirror path so a
rename can retire the file the old title produced, and empty project folders
left behind by renames and deletes are pruned.

The leading underscore keeps the directory out of the project list (a folder
without project.json is not one) and out of any project's git history.
"""

from __future__ import annotations

import json
import logging
import re
import unicodedata
from pathlib import Path

from app.config import FOUNTAIN_MIRROR, FOUNTAIN_MIRROR_DIR, project_dir, resolve_project_id

logger = logging.getLogger(__name__)

MIRRORS_DIRNAME = "_mirrors"
_INDEX_FILE = "index.json"

# Elements whose formatting template already renders them bold; see the
# frontend exporter — emitting their bold mark would force `.` onto every
# scene heading.
_TYPE_PROVIDED_BOLD = {"sceneHeading", "newAct", "endOfAct", "showEpisode", "shot"}

_SCENE_HEADING_RE = re.compile(r"^(INT\.|EXT\.|EST\.|INT\./EXT\.|I/E\.)", re.IGNORECASE)
_TRANSITION_RE = re.compile(r"^[A-Z\s]+TO:$")
_SIGIL_RE = re.compile(r"^[!~.>@=#]")
_NOTE_MARKER_RE = re.compile(r"\[\[")
_UNSAFE_FILENAME = re.compile(r"[<>:\"/\\|?*\x00-\x1f]")

_FOUNTAIN_KEYS = (
    ("tpTitle", "Title"),
    ("tpCredit", "Credit"),
    ("tpWrittenBy", "Author"),
    ("tpBasedOn", "Source"),
    ("tpDraft", "Draft"),
    ("tpDraftDate", "Draft date"),
    ("tpContact", "Contact"),
    ("tpCopyright", "Copyright"),
    ("tpNotes", "Notes"),
    ("tpWgaRegistration", "WGA registration"),
)


# ── Text extraction ─────────────────────────────────────────────────────────

def _escape(text: str) -> str:
    """Backslash the characters Fountain reads as emphasis markup."""
    return re.sub(r"([\\*_])", r"\\\1", text)


def _wrap_emphasis(text: str, delimiter: str) -> str:
    """Wrap the non-space core in delimiters, keeping edge whitespace outside."""
    match = re.match(r"^(\s*)([\s\S]*?)(\s*)$", text)
    if not match:
        return text
    lead, core, trail = match.groups()
    if core == "":
        return text
    return f"{lead}{delimiter}{core}{delimiter}{trail}"


def _marks_of(node: dict) -> set[str]:
    return {m.get("type", "") for m in node.get("marks", []) if isinstance(m, dict)}


def _runs(node: dict) -> list[tuple[str, set[str]]]:
    """Flatten inline content into (text, marks) runs; hardBreak → newline."""
    out: list[tuple[str, set[str]]] = []

    def walk(child: dict, inherited: set[str]) -> None:
        marks = inherited | _marks_of(child)
        if child.get("type") == "hardBreak":
            out.append(("\n", set()))
            return
        text = child.get("text")
        if isinstance(text, str):
            if out and out[-1][1] == marks and out[-1][0] != "\n":
                out[-1] = (out[-1][0] + text, marks)
            else:
                out.append((text, marks))
            return
        for grand in child.get("content") or []:
            if isinstance(grand, dict):
                walk(grand, marks)

    for child in node.get("content") or []:
        if isinstance(child, dict):
            walk(child, _marks_of(node))
    return out


def _text_content(node: dict, strip_bold: bool = False) -> str:
    """Marked-up text of a block node: hard breaks are newlines, emphasis is
    written in Fountain's delimiters."""
    parts: list[str] = []
    for text, marks in _runs(node):
        if text == "\n":
            parts.append("\n")
            continue
        piece = _escape(text)
        if "bold" in marks and not strip_bold:
            piece = _wrap_emphasis(piece, "**")
        if "italic" in marks:
            piece = _wrap_emphasis(piece, "*")
        if "underline" in marks:
            piece = _wrap_emphasis(piece, "_")
        parts.append(piece)
    return "".join(parts)


def _plain_text(node: dict) -> str:
    """Unmarked text, for element types that must occupy exactly one line."""
    return "".join(text for text, _ in _runs(node))


def _line_text(node: dict) -> str:
    """Single-line text: a newline inside a cue, heading or transition would
    change how Fountain parses the block, so collapse it to a space."""
    strip = (node.get("type") or "") in _TYPE_PROVIDED_BOLD
    return re.sub(r"\s+", " ", _text_content(node, strip_bold=strip)).strip()


def _dialogue_text(node: dict) -> str:
    """Dialogue-family text: an empty line would end the block, so intentional
    blank lines are written as two spaces (the spec's convention)."""
    return "\n".join(
        "  " if line.strip() == "" else line
        for line in _text_content(node).split("\n")
    )


# ── Forcing syntax (mirrors frontend/utils/fountainExporter.ts) ─────────────

def _parses_as_character(line: str) -> bool:
    cleaned = re.sub(r"\(.*\)", "", line).strip()
    if not cleaned or cleaned != cleaned.upper():
        return False
    # Letters of any script count — a CJK name (小明) is caseless and never
    # produces an uppercase letter, but it is still a name, and unlike an
    # all-caps English shout it cannot be confused with Action: caseless
    # scripts have no uppercase shape to collide with.
    return any(char.isalpha() for char in cleaned)


def _action_text(text: str) -> str:
    """Force `!` onto action lines Fountain would re-read as something else."""
    out = []
    for line in text.split("\n"):
        trimmed = line.strip()
        if trimmed == "":
            out.append(line)
            continue
        ambiguous = (
            _SIGIL_RE.match(trimmed)
            or _NOTE_MARKER_RE.search(trimmed)
            or _SCENE_HEADING_RE.match(trimmed.upper())
            or _TRANSITION_RE.match(trimmed)
            or _parses_as_character(trimmed)
        )
        out.append(f"!{line}" if ambiguous else line)
    return "\n".join(out)


def _scene_heading_line(node: dict) -> str:
    heading = _line_text(node).upper()
    scene_number = (node.get("attrs") or {}).get("sceneNumber")
    if isinstance(scene_number, str) and scene_number.strip():
        heading = f"{heading} #{scene_number.strip()}#"
    if not _SCENE_HEADING_RE.match(heading) and not heading.startswith("."):
        heading = f".{heading}"
    return heading


def _general_text(text: str) -> str:
    return "\n".join(
        line if line.strip() == "" else f"!{line}"
        for line in text.split("\n")
    )


def _character_line(node: dict, suffix: str = "") -> str:
    """A cue Fountain re-recognises: `@`-forced when the name is not a natural
    cue (no letters, or shaped like a transition)."""
    cue = _line_text(node).upper()
    if not cue:
        return cue
    needs_force = (
        not _parses_as_character(cue)
        or _TRANSITION_RE.match(cue) is not None
    )
    if needs_force and not cue.startswith("@"):
        cue = f"@{cue}"
    return f"{cue}{suffix}" if suffix else cue


def _continues_dialogue(next_node: dict | None) -> bool:
    return bool(next_node) and next_node.get("type") in ("parenthetical", "dialogue")


def _synopsis_lines(node: dict) -> list[str]:
    synopsis = (node.get("attrs") or {}).get("synopsis")
    if isinstance(synopsis, str) and synopsis.strip():
        return [f"={re.sub(chr(10), ' ', synopsis).strip()}"]
    return []


def _title_page_entries(blocks: list[dict]) -> dict[str, str]:
    """Fountain title-page key/value pairs from the first titlePage node that
    carries the standard tp* attributes."""
    attrs = None
    for node in blocks:
        if node.get("type") != "titlePage":
            continue
        node_attrs = node.get("attrs") or {}
        if node_attrs.get("tpTitle"):
            attrs = node_attrs
            break
        if attrs is None and any(node_attrs.get(k) for k, _ in _FOUNTAIN_KEYS):
            attrs = node_attrs
    if not attrs:
        return {}
    entries: dict[str, str] = {}
    for field, key in _FOUNTAIN_KEYS:
        value = attrs.get(field)
        if isinstance(value, str) and value.strip():
            entries[key] = value.strip()
    # The spec orders Title, Credit, Author — and Credit defaults to "written
    # by" when there is an author. Keep the order stable.
    if "Author" in entries and "Credit" not in entries:
        entries["Credit"] = "written by"
    ordered = {}
    for key in ("Title", "Credit", "Author", "Source", "Draft", "Draft date",
                "Contact", "Copyright", "Notes", "WGA registration"):
        if key in entries:
            ordered[key] = entries[key]
    return ordered


def _emit_dialogue_family(lines: list[str], node: dict) -> None:
    """One character/parenthetical/dialogue/lyrics sequence — shared by the
    top level and dual-dialogue columns."""
    node_type = node.get("type")
    if node_type == "character":
        lines.append("")
        lines.append(_character_line(node))
    elif node_type == "parenthetical":
        p = _line_text(node)
        lines.append(p if p.startswith("(") else f"({p})")
    elif node_type == "dialogue":
        lines.append(_dialogue_text(node))
    elif node_type == "lyrics":
        lines.append(f"~{_text_content(node)}")


def render_fountain(doc: dict) -> str:
    """Render a TipTap screenplay document as Fountain text.

    A pragmatic port of the frontend exporter's core: every screenplay element
    keeps its shape (forcing included), containers are flattened in order,
    non-printing elements keep their non-printing form. What it does not carry
    over: revision marks, bookmarks/alternate-version notes, locked scene
    numbers beyond attrs, AV column annotations and the plugin-data boneyard.
    """
    if not isinstance(doc, dict):
        return ""
    blocks = [n for n in (doc.get("content") or []) if isinstance(n, dict)]
    lines: list[str] = []

    for key, value in _title_page_entries(blocks).items():
        first, *rest = value.split("\n")
        lines.append(f"{key}: {first}")
        lines.extend(f"    {line}" for line in rest if line.strip())
    if lines:
        lines.append("")

    for index, node in enumerate(blocks):
        node_type = node.get("type") or ""
        text = _text_content(node)
        next_node = blocks[index + 1] if index + 1 < len(blocks) else None

        if (node.get("attrs") or {}).get("startsNewPage") and node_type != "titlePage":
            lines.extend(["", "===", ""])

        if node_type in ("titlePage", "screenplayImage"):
            continue
        if node_type == "sceneHeading":
            lines.extend(["", _scene_heading_line(node)])
            lines.extend(_synopsis_lines(node))
            lines.append("")
        elif node_type == "action":
            if (node.get("attrs") or {}).get("textAlign") == "center":
                lines.extend(["", f"> {_line_text(node)} <", ""])
            else:
                lines.append(_action_text(text))
                lines.append("")
        elif node_type == "section":
            level = (node.get("attrs") or {}).get("level")
            level = level if isinstance(level, int) and 1 <= level <= 6 else 1
            lines.extend(["", f"{'#' * level} {_line_text(node)}".rstrip()])
            lines.extend(_synopsis_lines(node))
            lines.append("")
        elif node_type == "note":
            lines.extend(["", f"[[{text.strip()}]]", ""])
        elif node_type == "general":
            lines.append(_general_text(text))
            lines.append("")
        elif node_type in ("character", "parenthetical", "dialogue", "lyrics"):
            _emit_dialogue_family(lines, node)
            if node_type == "dialogue" and not _continues_dialogue(next_node):
                lines.append("")
            if node_type == "lyrics":
                lines.append("")
        elif node_type == "transition":
            lines.extend(["", f"> {_line_text(node)}", ""])
        elif node_type in ("shot", "newAct", "endOfAct", "showEpisode"):
            lines.extend(["", _action_text(_line_text(node).upper()), ""])
        elif node_type == "castList":
            lines.extend(["", _action_text(text), ""])
        elif node_type == "dualDialogue":
            for col_index, col in enumerate(node.get("content") or []):
                if col.get("type") != "dualDialogueColumn":
                    continue
                col_blocks = [c for c in (col.get("content") or []) if isinstance(c, dict)]
                for child_index, child in enumerate(col_blocks):
                    if child.get("type") == "character":
                        lines.append("")
                        lines.append(_character_line(child, " ^" if col_index == 1 else ""))
                    else:
                        _emit_dialogue_family(lines, child)
                        if child.get("type") == "dialogue":
                            following = col_blocks[child_index + 1] if child_index + 1 < len(col_blocks) else None
                            if not _continues_dialogue(following):
                                lines.append("")
        elif node_type == "avBlock":
            # Flatten rows in order; screenplay elements inside a cell keep
            # their form, AV paragraphs degrade to forced Action.
            for row in node.get("content") or []:
                if row.get("type") != "avRow":
                    continue
                for cell in row.get("content") or []:
                    for para in cell.get("content") or []:
                        if not isinstance(para, dict):
                            continue
                        ptype = para.get("type") or ""
                        if ptype in ("character", "parenthetical", "dialogue", "lyrics", "transition"):
                            _emit_dialogue_family(lines, para)
                            if ptype == "transition":
                                pass
                            lines.append("")
                            continue
                        cell_text = _text_content(para)
                        if cell_text.strip():
                            lines.append(_action_text(cell_text))
                            lines.append("")
        else:
            # Unknown block: keep its text rather than dropping content silently.
            if text.strip():
                lines.append(_action_text(text))
                lines.append("")

    # Collapse runs of blank lines; end the file with one newline.
    out: list[str] = []
    previous_blank = True  # leading blanks are dropped
    for line in lines:
        blank = line.strip() == ""
        if blank and previous_blank:
            continue
        out.append("" if blank else line)
        previous_blank = blank
    while out and out[-1] == "":
        out.pop()
    return "\n".join(out) + "\n" if out else ""


# ── Mirror file management ──────────────────────────────────────────────────

def _safe_filename(title: str) -> str:
    """A filesystem-safe file stem for a script title, unicode preserved."""
    normalized = unicodedata.normalize("NFC", title).strip()
    cleaned = _UNSAFE_FILENAME.sub("_", normalized)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(". ")
    return cleaned[:120] or "Untitled"


def _mirrors_root(projects_root: Path) -> Path:
    """Where this account's mirrors live. Callers pass the per-account
    projects dir (…/users/<id>); mirrors sit beside the account dirs so a
    host browsing the data root sees them apart from the git-versioned
    project trees."""
    user_id = projects_root.name
    return FOUNTAIN_MIRROR_DIR / user_id


def _index_path(mirror_root: Path) -> Path:
    return mirror_root / _INDEX_FILE


def _read_index(mirror_root: Path) -> dict[str, str]:
    try:
        return json.loads(_index_path(mirror_root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _write_index(mirror_root: Path, index: dict[str, str]) -> None:
    mirror_root.mkdir(parents=True, exist_ok=True)
    _index_path(mirror_root).write_text(json.dumps(index, indent=2), encoding="utf-8")


def _prune_empty_dirs(path: Path, stop_at: Path) -> None:
    """Remove empty parent directories of a deleted mirror, never past the
    mirrors root itself."""
    current = path.parent
    while current != stop_at and stop_at in current.parents:
        try:
            current.rmdir()
        except OSError:
            return
        current = current.parent


def write_mirror(projects_root: Path, project_id: str, script_id: str, title: str, content: dict) -> Path | None:
    """Write or refresh the Fountain mirror of one script.

    ``projects_root`` is the per-account projects directory (the same value
    get_projects_dir() resolved when the script was written), so the mirror
    lands beside the data it derives from, whoever the owner is.

    Returns the mirror path, or None when mirroring is disabled. Never raises:
    a mirror is a convenience copy and must not fail the save that made it.
    """
    if not FOUNTAIN_MIRROR:
        return None
    try:
        mirror_root = _mirrors_root(projects_root)
        index = _read_index(mirror_root)

        # A rename produces a new filename; retire the old one first.
        previous = index.get(script_id)
        if previous:
            old_path = mirror_root / previous
            new_name = f"{_safe_filename(title)} [{script_id[:8]}].fountain"
            if Path(previous).name != new_name and old_path.exists():
                old_path.unlink()
                _prune_empty_dirs(old_path, mirror_root)

        project_slug = resolve_project_id(project_id)
        filename = f"{_safe_filename(title)} [{script_id[:8]}].fountain"
        relative = str(Path(project_slug) / filename)
        target = mirror_root / relative

        # Basic containment check — a hostile project id or title must never
        # write outside the mirrors root.
        target_resolved = target.resolve()
        root_resolved = mirror_root.resolve()
        if root_resolved not in target_resolved.parents and target_resolved != root_resolved:
            logger.warning("Refusing mirror path outside the mirrors root: %s", target)
            return None

        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(render_fountain(content), encoding="utf-8")

        if index.get(script_id) != relative:
            index[script_id] = relative
            _write_index(mirror_root, index)
        return target
    except Exception:
        logger.exception("Could not write the Fountain mirror of %s/%s", project_id, script_id)
        return None


def remove_mirror(projects_root: Path, script_id: str) -> None:
    """Delete a script's mirror (the script itself is gone or trashed)."""
    if not FOUNTAIN_MIRROR:
        return
    try:
        mirror_root = _mirrors_root(projects_root)
        index = _read_index(mirror_root)
        relative = index.pop(script_id, None)
        if relative is None:
            return
        target = mirror_root / relative
        target.unlink(missing_ok=True)
        _prune_empty_dirs(target, mirror_root)
        _write_index(mirror_root, index)
    except Exception:
        logger.exception("Could not remove the Fountain mirror of %s", script_id)


def remove_project_mirrors(projects_root: Path, project_id: str) -> None:
    """Drop every mirror of a project being deleted, by rewriting the index."""
    if not FOUNTAIN_MIRROR:
        return
    try:
        mirror_root = _mirrors_root(projects_root)
        index = _read_index(mirror_root)
        project_slug = resolve_project_id(project_id)
        prefix = f"{project_slug}/"
        removed = [sid for sid, rel in index.items() if rel.startswith(prefix)]
        for sid in removed:
            target = mirror_root / index.pop(sid)
            target.unlink(missing_ok=True)
            _prune_empty_dirs(target, mirror_root)
        if removed:
            _write_index(mirror_root, index)
        project_dir_mirror = mirror_root / project_slug
        try:
            project_dir_mirror.rmdir()
        except OSError:
            pass
    except Exception:
        logger.exception("Could not remove the Fountain mirrors of project %s", project_id)

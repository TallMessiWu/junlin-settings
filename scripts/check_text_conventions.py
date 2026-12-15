#!/usr/bin/env python3
"""Check the commit subject against the project's Gitmoji table."""
from __future__ import annotations

import argparse
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
GITMOJI_TABLE = REPO_ROOT / ".agents/skills/gitmoji-commit/references/gitmoji-table.md"
CUSTOM_GITMOJI_CODES = {":robot:"}
COMMIT_RE = re.compile(
    r"^(?P<emoji>:[a-z0-9_+-]+:) (?P<type>[a-z]+)(?:\((?P<scope>[A-Za-z0-9._/-]+)\))?: (?P<subject>.+)$"
)
RAW_EMOJI_RE = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002600-\U000027BF"
    "\U0001F1E6-\U0001F1FF"
    "]"
)
CJK_RE = re.compile(r"[\u4e00-\u9fff]")


def load_gitmoji_codes(table_path: Path = GITMOJI_TABLE) -> set[str]:
    codes = set(CUSTOM_GITMOJI_CODES)
    if table_path.is_file():
        codes.update(re.findall(r"`(:[a-z0-9_+-]+:)`", table_path.read_text(encoding="utf-8")))
    return codes


def check_commit_msg(
    subject: str, repo: str = "main", valid_codes: set[str] | None = None
) -> list[str]:
    if subject != subject.strip():
        return ["Commit subject must not have leading or trailing whitespace."]
    codes = valid_codes if valid_codes is not None else load_gitmoji_codes()
    errors: list[str] = []
    if RAW_EMOJI_RE.search(subject):
        errors.append("Commit message must use :gitmoji_code: text codes instead of raw Unicode emoji.")
    m = COMMIT_RE.match(subject)
    if not m:
        errors.append("Commit subject must match ':gitmoji_code: type(scope): subject'.")
        return errors
    emoji, body = m.group("emoji"), m.group("subject")
    if emoji not in codes:
        errors.append(f"Unknown gitmoji code '{emoji}'; pick an official code from .agents/skills/gitmoji-commit/references/gitmoji-table.md.")
    if not CJK_RE.search(body):
        errors.append("提交摘要应包含中文。")
    return errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["commit-msg"])
    parser.add_argument("--repo", choices=["main"], default="main")
    parser.add_argument("subject")
    args = parser.parse_args()
    errors = check_commit_msg(args.subject)
    if errors:
        raise SystemExit("\n".join(errors))

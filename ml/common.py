"""Shared by the ml/ scripts: paths, labels, the prompt and small text helpers."""
import json
import os
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
LABELS = ["paid_claim", "promise", "dispute", "needs_time", "angry", "other"]
# The app sends the model exactly this text (src/lib/collect/reply-model.ts).
TEMPLATE = json.loads((ROOT / "prompt.json").read_text(encoding="utf-8"))["template"]

for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding="utf-8")


def prompt_for(reply: str) -> str:
    return TEMPLATE.replace("{reply}", re.sub(r"\s+", " ", reply).strip()[:1000])


def setting(name: str) -> str | None:
    """An environment variable, else the same line in .env.local or .env. Never printed."""
    if os.environ.get(name):
        return os.environ[name]
    for file in (ROOT.parent / ".env.local", ROOT.parent / ".env"):
        if file.exists():
            for line in file.read_text(encoding="utf-8").splitlines():
                if line.startswith(f"{name}=") and line.split("=", 1)[1].strip():
                    return line.split("=", 1)[1].strip().strip("\"'")
    return None


def words(text: str) -> set[str]:
    return set(re.findall(r"\w+", unicodedata.normalize("NFKC", text).lower()))


def too_close(text: str, others: list[set[str]], limit: float = 0.8) -> bool:
    """True when almost the same words are already there."""
    mine = words(text)
    return any(len(mine & o) / max(1, len(mine | o)) >= limit for o in others)


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf-8")

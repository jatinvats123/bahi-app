"""Make about 600 customer replies with a low-cost model, then set 150 aside.

    python ml/generate.py            generate (needs GEMINI_API_KEY)
    python ml/generate.py --split    split again from ml/data/generated.jsonl

Writes ml/data/generated.jsonl, holdout.csv (150, for checking by hand, never trained on) and
train.jsonl. The split happens before any other processing, and training rows that are nearly the
same as a held-out one are dropped.
"""
import argparse
import csv
import json
import random
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from common import DATA, LABELS, read_jsonl, setting, too_close, words, write_jsonl

MODELS = ["gemini-3.5-flash-lite", "gemini-3-flash-preview", "gemini-3.6-flash"]
HOLDOUT = 150
MEANING = {
    "paid_claim": "says the money was already sent or paid",
    "promise": "says they will pay by some time (a day, a date, next week, after salary)",
    "dispute": "says the bill, the amount, the goods or the work is wrong, damaged or incomplete",
    "needs_time": "cannot pay now and asks for more time or parts, WITHOUT naming when",
    "angry": "upset with the messages or the business, or asks to stop messaging",
    "other": "anything else: greetings, a question, an address, thanks, a new order, an out-of-office note, a wrong number",
}
LANGUAGES = {
    "hinglish": ("Hinglish: Hindi in Roman letters mixed with English words", 48),
    "hindi": ("Hindi in Devanagari; about a third of them mix in English words in Roman letters", 28),
    "english": ("Indian English", 26),
}


def ask(key: str, prompt: str) -> list[str]:
    schema = {"type": "ARRAY", "items": {"type": "STRING"}}
    body = {"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"temperature": 1.1, "responseMimeType": "application/json", "responseSchema": schema}}
    last = None
    for attempt in range(6):
        model = MODELS[attempt % len(MODELS)]
        req = urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent", json.dumps(body).encode(), {"content-type": "application/json", "x-goog-api-key": key})
        try:
            with urllib.request.urlopen(req, timeout=90) as res:
                return json.loads(json.load(res)["candidates"][0]["content"]["parts"][0]["text"])
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, KeyError, ValueError) as e:
            last = e
            time.sleep(4 * (attempt + 1))
    raise RuntimeError(f"no model answered: {last}")


def generate(key: str) -> list[dict]:
    jobs = [(label, lang) for label in LABELS for lang in LANGUAGES]

    def one(job: tuple[str, str]) -> list[dict]:
        label, lang = job
        how, n = LANGUAGES[lang]
        texts = ask(key, f"""Write {n} different replies that customers of small Indian businesses (shops, wholesalers, agencies, workshops) send on WhatsApp or email after a payment reminder.
Every reply {MEANING[label]}. It must not fit any of these better: {'; '.join(f'{k} = {v}' for k, v in MEANING.items() if k != label)}.
Language: {how}.
Make them real: 2 to 40 words, mostly short. Vary who writes, the trade, the mood, the amount and how direct they are. About half have typos, missing spaces, SMS spelling, no punctuation or stray capitals. Some name an amount, a UTR number, a day or a person. About one in five should be hard: indirect, or using words that usually mean something else.
No numbering, no emoji in more than three of them, no two alike.""")
        print(f"{label:11} {lang:9} {len(texts)}")
        return [{"text": " ".join(t.split()), "label": label, "language": lang} for t in texts if isinstance(t, str) and t.strip()]

    with ThreadPoolExecutor(4) as pool:
        return [row for rows in pool.map(one, jobs) for row in rows]


def split(rows: list[dict]) -> None:
    rng = random.Random(20261227)
    seen: list[set[str]] = []
    unique = []
    for r in rows:
        if not too_close(r["text"], seen):
            seen.append(words(r["text"]))
            unique.append(r)
    held: list[dict] = []
    share = {"hinglish": 13, "hindi": 6, "english": 6}
    for label in LABELS:
        for lang, n in share.items():
            pool = [r for r in unique if r["label"] == label and r["language"] == lang]
            held += rng.sample(pool, min(n, len(pool)))
    rng.shuffle(held)
    held = held[:HOLDOUT]
    chosen = {id(r) for r in held}
    held_words = [words(r["text"]) for r in held]
    train = [r for r in unique if id(r) not in chosen and not too_close(r["text"], held_words, 0.6)]
    rng.shuffle(train)
    # The byte-order mark makes Excel show Hindi correctly.
    with open(DATA / "holdout.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "text", "language", "label", "checked_label"])
        w.writerows([f"h{i:03}", r["text"], r["language"], r["label"], ""] for i, r in enumerate(held, 1))
    write_jsonl(DATA / "train.jsonl", train)
    print(f"{len(rows)} generated, {len(unique)} different, {len(held)} held out, {len(train)} for training")


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--split", action="store_true")
    if not args.parse_args().split:
        api_key = setting("GEMINI_API_KEY")
        if not api_key:
            raise SystemExit("Set GEMINI_API_KEY first.")
        if (DATA / "holdout.csv").exists():
            raise SystemExit("ml/data/holdout.csv exists and may hold your checked labels. Move it away to generate again.")
        write_jsonl(DATA / "generated.jsonl", generate(api_key))
    split(read_jsonl(DATA / "generated.jsonl"))

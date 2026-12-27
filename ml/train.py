"""Improve the training data with Adaptive Data, then train a small model with AutoScientist.

    python ml/train.py estimate    what it would cost; starts nothing
    python ml/train.py adapt       improve and extend the data (uses credits)
    python ml/train.py train       train on the improved data (uses credits, takes hours)
    python ml/train.py status      where the run is
    python ml/train.py download    fetch the best checkpoint

Needs ADAPTION_API_KEY (Adaption > Settings > API keys). Progress is kept in ml/data/run.json, so
every step can be repeated. ml/data/holdout.csv is never uploaded.
"""
import argparse
import csv
import json

from adaption import Adaption

from common import DATA, LABELS, TEMPLATE, prompt_for, read_jsonl, setting, too_close, words, write_jsonl

MODEL = "Qwen/Qwen3.5-9B"
MIN_ROWS = 1000  # AutoScientist's minimum for this model
STATE = DATA / "run.json"
COLUMNS = {"prompt": "prompt", "completion": "completion"}
BLUEPRINT = f"The task is classification. Every completion is exactly one of these labels and nothing else: {', '.join(LABELS)}. Keep typos, slang and mixed Hindi and English in the prompts; never correct or translate them."


def state() -> dict:
    return json.loads(STATE.read_text()) if STATE.exists() else {}


def remember(**values) -> None:
    STATE.write_text(json.dumps({**state(), **values}, indent=2))


def base_rows() -> list[dict]:
    """The generated replies plus owner corrections (with consent, already anonymised)."""
    rows = read_jsonl(DATA / "train.jsonl")
    fixes = DATA / "corrections.jsonl"
    if fixes.exists():
        rows += read_jsonl(fixes)
    return rows


def held_out() -> list[set[str]]:
    with open(DATA / "holdout.csv", encoding="utf-8-sig", newline="") as f:
        return [words(r["text"]) for r in csv.DictReader(f)]


def adapt_options() -> dict:
    # Prompts stay as written: rephrasing would clean away the typos the model has to handle.
    return dict(
        column_mapping=COLUMNS,
        recipe_specification={"recipes": {"prompt_rephrase": False, "deduplication": True, "reasoning_traces": False}},
        brand_controls={"length": "minimal", "blueprint": BLUEPRINT},
        expand={"similar_rows": 700},
    )


def upload(client: Adaption) -> str:
    if state().get("source_dataset"):
        return state()["source_dataset"]
    file = DATA / "upload.jsonl"
    write_jsonl(file, [{"prompt": prompt_for(r["text"]), "completion": r["label"]} for r in base_rows()])
    dataset = client.datasets.upload_file(file, name="bahi-replies").dataset_id
    remember(source_dataset=dataset)
    return dataset


def estimate(client: Adaption) -> None:
    dataset = upload(client)
    e = client.datasets.adapt(dataset, estimate=True, **adapt_options())
    print(f"Adaptive Data: about {e.estimated_credits_consumed} credits. Training is priced by AutoScientist when it starts.")


def adapt(client: Adaption) -> None:
    dataset = upload(client)
    if not state().get("adapted"):
        client.datasets.adapt(dataset, **adapt_options())
        done = client.datasets.wait_for_completion(dataset)
        if done.status != "succeeded":
            raise SystemExit(f"Adaptive Data ended with {done.status}: {done.error_data}")
        remember(adapted=True)
    raw = DATA / "adapted.jsonl"
    client.datasets.download(dataset, file_format="jsonl").write_to_file(raw)
    clean(raw)


def clean(raw) -> None:
    """Keep only rows that are usable: our own keep their label, new ones need a real one, none may resemble the holdout."""
    known = {prompt_for(r["text"]): r["label"] for r in base_rows()}
    before, after = TEMPLATE.split("{reply}")
    held = held_out()
    rows, dropped = {}, {"label": 0, "holdout": 0, "shape": 0}
    for r in read_jsonl(raw):
        prompt = str(r.get("enhanced_prompt") or r.get("prompt") or "")
        label = str(r.get("enhanced_completion") or r.get("completion") or "").strip().strip(".").lower()
        if prompt in known:
            rows[prompt] = known[prompt]
        elif not (prompt.startswith(before) and prompt.endswith(after)):
            dropped["shape"] += 1
        elif label not in LABELS:
            dropped["label"] += 1
        elif too_close(prompt[len(before) : -len(after)], held, 0.6):
            dropped["holdout"] += 1
        else:
            rows[prompt] = label
    write_jsonl(DATA / "ready.jsonl", [{"prompt": p, "completion": c} for p, c in rows.items()])
    print(f"{len(rows)} rows ready in ml/data/ready.jsonl. Dropped: {dropped}. Look through a few before training.")


def train(client: Adaption) -> None:
    if not state().get("training"):
        ready = DATA / "ready.jsonl"
        if not ready.exists():
            raise SystemExit("Run adapt first.")
        n = len(read_jsonl(ready))
        dataset = client.datasets.upload_file(ready, name="bahi-replies-ready", processing_mode="raw", column_mapping=COLUMNS).dataset_id
        client.datasets.wait_for_completion(dataset)
        extra = {"augmentation_domain_rows": MIN_ROWS - n} if n < MIN_ROWS else {}
        run = client.autoscientist.create(dataset_id=dataset, model=MODEL, training_method="instruction", max_iterations=2, idempotency_key=f"bahi-{dataset}", **extra)
        remember(training=run.id)
    print(f"Run {state()['training']} started. Check with: python ml/train.py status")


def status(client: Adaption) -> None:
    run = client.autoscientist.get(state()["training"])
    print(run.status, f"iterations {run.iterations_completed}/{run.max_iterations}", f"win rate {run.best_win_rate}", run.error or "")


def download(client: Adaption) -> None:
    run = client.autoscientist.get(state()["training"])
    if not run.download_available:
        raise SystemExit(f"No checkpoint yet ({run.status}).")
    with client.autoscientist.with_streaming_response.download(run.id) as response:
        response.stream_to_file(DATA / "checkpoint.tgz")
    print("Saved ml/data/checkpoint.tgz. ml/README.md says how to serve it.")


if __name__ == "__main__":
    steps = {f.__name__: f for f in (estimate, adapt, train, status, download)}
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("step", choices=steps)
    step = args.parse_args().step
    key = setting("ADAPTION_API_KEY")
    if not key:
        raise SystemExit("Set ADAPTION_API_KEY first (Adaption > Settings > API keys).")
    steps[step](Adaption(api_key=key))

# Reply model

A small open model that labels a customer's reply: `paid_claim`, `promise`, `dispute`, `needs_time`, `angry` or `other`. Bahi works
without it. With it, replies are cheaper to read and stay on your own server.

Results: [`RESULTS.md`](RESULTS.md).

## The built-in model (`npm run retrain`)

`retrain.ts` trains a small model that runs inside Bahi: no GPU, no key, about 10 seconds. It learns from `train.jsonl` and the owners'
corrections (kept only with consent, already anonymised) and is tested on the same 150 held-out replies. Two places are decided
separately: `first`, asked before the language model, and `backup`, used when no language model answers. It takes a place only if it is
right more often **and** finds no fewer disputes. Settings > "Go back to the last one" undoes a switch. `-- --dry` changes nothing.

First run, 27 Dec 2026, no corrections yet: 78.7% right and 88% of disputes found. The fixed rules have 48.7% and 44%, so it became the
backup. The language model has 93.3% and 100%, so it stays first.

The rest of this file is about a larger model trained with Adaption.

## Files

| File | What |
| --- | --- |
| `data/generated.jsonl` | 612 replies written by Gemini Flash-Lite |
| `data/holdout.csv` | 150 of them, set aside before anything else. Never uploaded, never trained on |
| `data/train.jsonl` | the rest, without near copies of the held-out ones |
| `data/corrections.jsonl` | owner corrections, anonymised, only from shops that agreed. Not in git |

## 1. Check the 150 labels

Open `data/holdout.csv` in Excel. Fill `checked_label` in every row, also where the label is right. Save as CSV UTF-8. Until all 150
are filled, `RESULTS.md` says the scores are provisional.

## 2. Train

```
python -m venv ml/.venv
ml/.venv/Scripts/python -m pip install -r ml/requirements.txt
npm run export:corrections
ml/.venv/Scripts/python ml/train.py estimate
ml/.venv/Scripts/python ml/train.py adapt
ml/.venv/Scripts/python ml/train.py check
ml/.venv/Scripts/python ml/train.py train
ml/.venv/Scripts/python ml/train.py status
ml/.venv/Scripts/python ml/train.py download
```

Needs `ADAPTION_API_KEY` (Adaption > Settings > API keys) in `.env.local`. `estimate` starts nothing. `adapt` and `train` use credits,
and training takes hours. `check` keeps only
added replies whose label a second model (on Groq) agrees with. Read a few lines of `data/ready.jsonl` before `train`.

The base model is `Qwen/Qwen3.5-9B`: small, trainable by AutoScientist, and hosted elsewhere for the untrained comparison.

In the dashboard instead: upload `data/upload.jsonl` (made by `estimate`), map `prompt` and `completion`, turn prompt rephrasing off,
paste the blueprint from `train.py`, add 700 similar rows and run. Then open AutoScientist, pick the result and that model.

## 3. Serve and compare

Any OpenAI-compatible server that returns `logprobs` works, for example vLLM on a machine with a GPU:

```
vllm serve Qwen/Qwen3.5-9B --enable-lora --lora-modules bahi-reply=./checkpoint
```

```
npm run eval:replies -- --small http://HOST:8000/v1 Qwen/Qwen3.5-9B "small, untrained"
npm run eval:replies -- --small http://HOST:8000/v1 bahi-reply "small, trained"
```

`--price <in> <out>` adds the cost (US$ per million tokens). `EVAL_MODEL_KEY` is the server's key, if it has one.

## 4. Switch it on

```
REPLY_MODEL_URL=http://HOST:8000/v1
REPLY_MODEL_NAME=bahi-reply
REPLY_MODEL_MIN=0.75
```

The confidence is the probability the model gave its answer. An error, no answer in 4 seconds, an unknown label or a confidence below
`REPLY_MODEL_MIN` goes to the model Bahi used before.

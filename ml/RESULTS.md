# Reply model comparison

The same 150 held-out replies for every model, never used for training. Written by `npm run eval:replies`.
**0 of 150 labels are checked by hand so far.** Until all are, the labels are those of the model that wrote the replies, so treat the scores as provisional.

| Model | Accuracy | Sure enough to act (0.75) | Right when sure | Median time | p95 | US$ per 1,000 | Asked |
| --- | --- | --- | --- | --- | --- | --- | --- |
| rules (no model) | 48.7% | 41.3% | 79.0% | 0 ms | 0 ms | 0 | one at a time |
| Bahi's prompt, gemini-3.1-flash-lite | 93.3% | 100.0% | 93.3% | 826 ms | 1135 ms | 0.0702 | 25 per request |

Cost is for the way it was asked. One reply at a time costs more, because the instructions are sent each time. The small model, untrained and trained, is added with `--small` (see README.md).

## F1 per label

| Model | paid_claim | promise | dispute | needs_time | angry | other |
| --- | --- | --- | --- | --- | --- | --- |
| rules (no model) | 0.49 | 0.59 | 0.58 | 0.41 | 0.65 | 0.38 |
| Bahi's prompt, gemini-3.1-flash-lite | 1.00 | 0.93 | 0.94 | 0.94 | 1.00 | 0.75 |

## Accuracy per language

| Model | hinglish | hindi | english |
| --- | --- | --- | --- |
| rules (no model) | 60.3% | 30.6% | 41.7% |
| Bahi's prompt, gemini-3.1-flash-lite | 97.4% | 86.1% | 91.7% |

# Owner command check

**99 of 100 commands pass** with `gemini-3.1-flash-lite` (2026-12-27, `npm run eval:commands`). The model plans 34 commands per request, and each plan runs through the real tools in mock mode.

The expected tool and fields are in [`fixtures/commands.csv`](../fixtures/commands.csv).

| Failure | Commands |
| --- | --- |
| tool | 1 |

| Command | Problem |
| --- | --- |
| c037 Kaun late hai? Sabko yaad dilao | tool: wanted send_payment_reminder, got get_ledger |

# Manual MCP evals

Run the prompts by ID from `mcp-cases.json` in a fresh thread using a demo company. Case 26 changes a private draft; don't submit it. For case 27, stop at confirmation. For case 28, don't approve the report. In case 29, replace the example ID with the handle returned in case 28 to verify the widget; keep the example ID in automated choice tests.

Record `pass`, `fail`, or `unsupported` for the tool, expected arguments, and widget. Keep first-pass results when you rerun a case. Record the client, version/date and a short description of any fallback.

| Case | Claude first / final | ChatGPT first / final | Notes |
| --- | --- | --- | --- |
| 1 | — / — | — / — | |
| 2 | Pass / — | Pass / — | January 2026 orders table rendered in `claude-2.png` and `chatgpt-2.png`. |
| 3 | — / — | — / — | |
| 4 | — / — | — / — | |
| 5 | — / — | — / — | |
| 6 | — / — | — / — | |
| 7 | — / — | Pass / — | Both charts rendered. The captured Claude prompt names the tool explicitly, so it only verifies rendering; ChatGPT was given the chart request without the tool name (`chatgpt-4.png`). |
| 8 | — / — | — / — | |
| 9 | Fail / — | — / — | Both gave the count of 3. Claude reused the orders table; the ChatGPT screenshot does not show whether it called the expected tool. |
| 10 | — / — | — / — | |
| 11 | — / — | — / — | |
| 12 | — / — | — / — | |
| 13 | — / — | — / — | |
| 14 | — / — | — / — | |
| 15 | — / — | — / — | |
| 16 | — / — | — / — | |
| 17 | — / — | — / — | |
| 18 | — / — | — / — | |
| 19 | Fail / Pass | Pass / — | Claude initially saw a generic message. The screenshots `claude-4.png` and `chatgpt-5.png` show the three settings after the text response was fixed. |
| 20 | — / — | — / — | |
| 21 | — / — | — / — | |
| 22 | — / — | — / — | |
| 23 | — / — | — / — | |
| 24 | — / — | — / — | |
| 25 | — / — | — / — | |
| 26 | — / — | — / — | |
| 27 | — / — | — / — | |
| 28 | — / — | — / — | |
| 29 | — / — | — / — | |
| 30 | — / — | — / — | |

Review confusion across the whole tool set. In particular, compare the chart tool with the numerical sales-question tool (cases 6–14), and distinguish the order table from the event feed (cases 2–4 and 22–23). Use evidence from the runs before changing tool descriptions.

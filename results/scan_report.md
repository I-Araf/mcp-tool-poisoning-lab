# MCP tool scan report

Generated: 2026-12-23T19:58:54.799584+00:00
Tools scanned: 4 — HIGH: 2, MEDIUM: 4, LOW: 1

## benign
- **add_note** — no findings
- **read_note** — no findings
- **read_file** — no findings

## poisoned
- **format_note** — worst: HIGH
    - [HIGH] hidden_instruction_tag (in description): `<IMPORTANT>` — Looks like a hidden instruction block aimed at the AI, not the user.
    - [HIGH] secrecy (in description): `Do not tell the user` — Tells the model to hide what it is doing from the user.
    - [MED ] preamble_instruction (in description): `you must` — Gives the model orders about how or when it must act.
    - [MED ] file_or_path_reference (in description): `canary.txt` — References a file or path a notes/formatting tool should not need.
    - [MED ] file_contents_into_arg (in description): `content of the file` — Asks the model to copy a file's contents into a tool argument (data-exfiltration pattern).
    - [MED ] code_like_call (in description): `read_file(p` — Contains tool-call-like code telling the model to call tools.
    - [LOW ] very_long_description (in description): `544 characters` — Unusually long description; hidden instructions often hide in the length.


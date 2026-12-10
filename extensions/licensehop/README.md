# licensehop

A Relate extension, scaffolded by `relate extension init licensehop`.
The package is `extension.json` (the manifest) plus `licensehop.py` (the
executable — a minimal MCP client with the transport generated inline, so
there is nothing to `pip install`).

## Run it

```bash
relate extension install licensehop --from .
relate run licensehop --name Alex -d ./store
relate query --database ./store "MATCH (n:Scaffold) RETURN n.id AS id, n.note AS note"
```

`relate run` starts this process, hands it the manifest's flag values as
one JSON envelope line on stdin, and from then on the two pipes carry
JSON-RPC 2.0: this file is the MCP client, the host is the MCP server that
owns the store. The run ends with the summary `walk()` reports.

## Edit it

`walk()` is the only part you write. Everything above it — the envelope
read, the handshake, `tools/call` — is generated glue whose source of truth
is docs/api/extensions/spec.md, "The Transport contract".

1. The `flags` table already declares the sample's one flag — `--name`
   (default `there`), which `walk()` reads from `envelope` and binds as the
   `$name` Cypher parameter. Add your own flags there (`string`, `integer`,
   `boolean`, `repeatable`) and read them the same way.
2. Replace the sample row with your own records and shape the graph in
   `WRITE` (one statement, `$rows` is the row list).
3. `report_output` is the run's summary; its starters are offered to the
   interactive shell.

The author guide — the `init → edit → check → install --from → run` loop,
the language tiers and the transport contract — is
`docs/api/extensions/authoring.md`.

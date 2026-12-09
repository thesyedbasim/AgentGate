# Using AgentGate with Claude Desktop (macOS)

**M1 is pass-through only.** Nothing is blocked yet, so use it with the fake servers, not with real
tools. Not yet tested inside Claude Desktop itself.

1. Build the gateway: `npm run build`
2. Open `~/Library/Application Support/Claude/claude_desktop_config.json` and add this entry under
   `mcpServers`, keeping whatever is already there. Replace `/ABSOLUTE/PATH` and `NODE_BIN`
   (the folder printed by `dirname "$(which node)"`).

```json
{
  "mcpServers": {
    "agentgate": {
      "command": "NODE_BIN/node",
      "args": [
        "/ABSOLUTE/PATH/AgentGate/dist/cli/main.js",
        "start",
        "--config",
        "/ABSOLUTE/PATH/AgentGate/config.example"
      ],
      "env": {
        "PATH": "NODE_BIN:/usr/bin:/bin",
        "FAKE_OUTBOX": "/ABSOLUTE/PATH/AgentGate/data-outbox.jsonl"
      }
    }
  }
}
```

3. Quit Claude Desktop fully and reopen it.

`PATH` matters when Node comes from a version manager such as nvm: desktop apps do not read your
shell profile, so the upstream servers would not find `node`.

## What to check

- The tools `tickets__read_ticket` and `email__send_email` appear.
- Claude Desktop's MCP log for `agentgate` has a `host listing tools` line. Note its `protocol`.

## Bypass warning

Register only AgentGate. Any server listed beside it, and Claude Desktop's own connectors and web
search, do not pass through the gateway.

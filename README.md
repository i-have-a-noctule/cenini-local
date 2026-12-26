# Cenini Local

[![PyPI](https://img.shields.io/pypi/v/cenini-local)](https://pypi.org/project/cenini-local/)
[![Python](https://img.shields.io/pypi/pyversions/cenini-local)](https://pypi.org/project/cenini-local/)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue)](https://github.com/i-have-a-noctule/cenini-local/blob/main/LICENSE)

Image generation for your AI agent, running on your computer with your own API keys. It is an
[MCP](https://modelcontextprotocol.io) server for Claude, Cursor, Codex and other MCP clients.
No account and no payments to us: your provider bills you, and images are saved to your disk.

![Four generated images in the Cenini card](https://raw.githubusercontent.com/i-have-a-noctule/cenini-local/main/packages/local/assets/card.png)

## Install

**1. Install [uv](https://docs.astral.sh/uv/getting-started/installation/).** Cenini Local needs Python 3.12 or newer.

**2. Get a key** from at least one provider:

| Provider | Variable | Default model |
|---|---|---|
| [OpenAI](https://platform.openai.com/api-keys) | `OPENAI_API_KEY` | `gpt-image-2.5-flare` |
| [OpenRouter](https://openrouter.ai/keys) | `OPENROUTER_API_KEY` | `openai/gpt-image-2.5-flare` |
| [Google Gemini](https://aistudio.google.com/apikey) | `GEMINI_API_KEY` | `gemini-nano-banana-2.1` |
| [fal.ai](https://fal.ai/dashboard/keys) | `FAL_KEY` | `fal-ai/flux/dev` |
| [Replicate](https://replicate.com/account/api-tokens) | `REPLICATE_API_TOKEN` | `luma/photon-flash` |

**3. Add the server to your client**, with your own key in place of `your-key`.

Claude Code:

```bash
claude mcp add cenini --env OPENAI_API_KEY=your-key -- uvx cenini-local
```

Codex:

```bash
codex mcp add cenini --env OPENAI_API_KEY=your-key -- uvx cenini-local
```

Claude Desktop (Settings > Developer > Edit Config), Cursor (`~/.cursor/mcp.json`) and other clients:

```json
{
  "mcpServers": {
    "cenini": {
      "command": "uvx",
      "args": ["cenini-local"],
      "env": {
        "OPENAI_API_KEY": "your-key",
        "CENINI_OUTPUT_DIR": "~/Pictures/cenini"
      }
    }
  }
}
```

**4. Restart the client and ask for an image:**

> Make four flat vector stickers for a treasure hunt game: a potion, a map, a chest and a shield.

![Potion, treasure map, chest and shield stickers](https://raw.githubusercontent.com/i-have-a-noctule/cenini-local/main/packages/local/assets/examples.jpg)

Clients that support MCP Apps show the card above. In the others, the agent gives you the file paths.

## Settings

| Variable | What it does |
|---|---|
| `CENINI_OUTPUT_DIR` | Where images are saved. Default: `cenini-images` in the folder where the client starts the server. Set it for desktop apps. |
| `CENINI_DEFAULT_PROVIDER` | `openai`, `openrouter`, `google`, `fal` or `replicate`: the provider to use when the agent names none |

The server never writes a key to disk.

To serve streamable HTTP in place of stdio, run `uvx cenini-local --http` (`http://127.0.0.1:8765/mcp`).
It has no authentication and listens only on your computer.

## Tools

| Tool | What it does |
|---|---|
| `check_status` | Lists the providers with a key, their models and the output folder |
| `generate_image` | Makes up to 15 images in one call, also from reference images |
| `check_generation` | Waits for the images and returns their file paths |

## Contributing

Open an [issue](https://github.com/i-have-a-noctule/cenini-local/issues) for a bug or an idea. See
[CONTRIBUTING.md](https://github.com/i-have-a-noctule/cenini-local/blob/main/CONTRIBUTING.md).

## License

[AGPL-3.0-only](https://github.com/i-have-a-noctule/cenini-local/blob/main/LICENSE)

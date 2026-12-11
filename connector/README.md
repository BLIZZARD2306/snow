# Local RAG connection

Run `node connector/local-rag.mjs` from the SNOW app directory, then paste the displayed session key into Connections. Keep the terminal running. Restarting rotates the key; refreshing the browser requires pairing again.

The hosted private application uses the authenticated browser as the connection to the user's computer. The connector listens on `127.0.0.1:43821`, checks an exact origin allowlist and random 256-bit session token, and exposes only search and domain listing. It does not expose filesystem operations, arbitrary MCP calls, or database mutation. Allow the browser's local-network permission when prompted. Other computers cannot use this connection; run a connector on the computer containing the RAG store.

To use your own RAG, copy `connector/.env.example` to `connector/.env` and set `MNOTES_REPO`, `MNOTES_HOME`, `SNOW_MCP_SERVER`, `SNOW_PYTHON` or comma-separated `SNOW_ALLOWED_ORIGINS` (defaults: `~/master-notes`, `~/.master-notes`, `python`, `http://localhost:5173`). `connector/.env` is never committed. No notes are bundled in the hosted source. Selected excerpts are sent to the configured model only when a project block executes with RAG connected.

The model adapter currently generates textual artifacts using an OpenAI-compatible API. It does not execute generated code. QA must report unavailable runtime validation rather than claiming it ran tests. Add a separately sandboxed execution worker before enabling autonomous build/deploy operations.

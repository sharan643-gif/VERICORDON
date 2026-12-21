# VeriCordon examples

## `filesystem-agent/index.ts`

A complete agent flow against the real API and gateway:

1. Registers an agent and issues an agent token.
2. Registers the bundled mock MCP server (STDIO) and discovers tools.
3. Issues a Task Capsule that allows only `read_file` under `docs/`.
4. Calls `read_file` on `docs/README.md` — allowed, signed receipt created.
5. Calls `read_file` on `.env` — blocked (outside capsule scope).
6. Calls `delete_repo` — blocked (not permitted by the capsule).
7. Verifies the signed receipt through the API.

### Prepare

Start the local stack (`npm run dev` or `docker compose up --build`). Log in to the
dashboard, open **API keys** and create a key with **write** scope. The full key is
shown once at creation.

You can store the key for CLI use with:

```bash
vericordon login --api-key vc_live_...
```

### Run

```bash
export VERICORDON_API_KEY=vc_live_...
npx tsx examples/filesystem-agent/index.ts
```

The script exits with code 1 if an allowed operation is blocked or a forbidden
operation is allowed.

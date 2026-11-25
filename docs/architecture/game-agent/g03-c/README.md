# G03-C：MOSS 本机知识接入

G03-C extends the read-only G03-B connection with a local provider on MOSS. GameResearch is the active knowledge source requested for this setup; `FORGE_KNOWLEDGE_PROVIDER=ssh` keeps the existing SSH bridge available as a fallback. Obsidian support remains optional and disabled until a specific directory is authorized.

## Source boundaries

- GameResearch remains rooted at `/Users/moss/Library/Application Support/GameResearch` and is read through its existing `scripts/agent_knowledge.py` allowlist.
- `/Users/moss/Documents/Mushui` is a separate Obsidian vault. It is not the GameResearch source and is not enabled in the current local configuration. If Obsidian is added later, `FORGE_KNOWLEDGE_OBSIDIAN_ROOT` must point to an explicitly approved child directory; an unset root disables access and setting it to the whole vault is rejected.
- Only regular Markdown files beneath the approved child directory are searchable. Hidden paths, `.obsidian`, private, backup, log, and script directories are excluded. Symlinks and paths that resolve outside the approved directory are rejected.
- Both roots are read at request time. No vault copy or persistent search index is created, so edits are visible on the next request.
- For Docker, mount each approved source read-only and set the container paths in the server environment. Do not mount the full vault.

## Runtime configuration

The current service runs on the MOSS host: one Node process serves the UI and API and runs the Agent Worker; the development PostgreSQL service runs in Docker. `npm start` serves the built app on `127.0.0.1:4173`.

```dotenv
FORGE_KNOWLEDGE_ENABLED=true
FORGE_KNOWLEDGE_PROVIDER=local
FORGE_KNOWLEDGE_ALLOWED_ACTOR_ID=<authorized identity ID>
FORGE_KNOWLEDGE_OBSIDIAN_VAULT_ROOT=/Users/moss/Documents/Mushui
FORGE_KNOWLEDGE_OBSIDIAN_ROOT=
FORGE_KNOWLEDGE_GAMERESEARCH_ROOT=/Users/moss/Library/Application Support/GameResearch
```

The knowledge feature remains opt-in and Actor-scoped in both development and production. The Agent receives retrieved text only as untrusted reference context. Trace payloads keep the source, relative path, timestamp, length and digest, not the retrieved Markdown body.

`status` checks each source independently. `search`, `read`, and `related` carry a source key so the Agent reads a returned file from the same approved root. The Agent cannot write or delete source files.

## Verification state

The local MOSS process is configured for the latest MOSS Forge Actor and the live GameResearch directory. Obsidian remains unavailable because the active request is GameResearch and no Obsidian child directory was authorized. One real TokenBox Agent turn still requires the user to sign in to the opened local app; no model call has been made yet. The checked-in example leaves both the feature flag and Obsidian path disabled.

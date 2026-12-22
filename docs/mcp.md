# Documentation MCP

## Setup

Use Node 26 LTS, Git and pnpm 11.8.0. From a checkout of the selected tag, run `pnpm install --frozen-lockfile`, `pnpm type-check` and `pnpm test`. No database, network service or account is needed at runtime.

Configure a local **stdio** server using the absolute path to `server.ts`. Replace the example paths with your own:

```json
{
  "command": "node",
  "args": ["/work/morpheus/tools/docs-mcp/server.ts", "/work/morpheus"]
}
```

The second argument selects the trusted checkout at startup. Omit it for Morpheus itself. The server waits for MCP requests; it is not a web server.

## Tools

| Name | Input | Result |
| --- | --- | --- |
| `docs_index` | `{}` | IDs, titles, sections and resource URIs |
| `docs_search` | `{"query":"pattern"}` | Case-insensitive literal matches |
| `docs_read` | `{"id":"design"}` | Full Markdown |
| `docs_read_section` | `{"id":"design","section":"Patterns"}` | One named level-two section |
| `docs_version` | `{}` | Product name and version from the selected checkout |

Open `morpheus://docs/design` with `resources/read` for the same file. The `morpheus-docs` skill is discoverable through the MCP Skills extension. Clients without the extension can load `.agents/skills/morpheus-docs/SKILL.md` from this checkout. Ask: “Find the pattern comparison and tell me which APIs ship in my version.”

## Reuse

To serve another local manual, pass that checkout as the second argument. Supply a package name and SemVer in `package.json`, `docs/INDEX.md` linking every guide, and `.agents/skills/<name>-docs/SKILL.md`. Use lowercase kebab-case paths, `.md` and unique `##` headings. Scope prefixes on package names are removed for resource URIs. IDs use relative paths without the extension. Only the selected reading skill and manual are exposed.

Run `DOCS_ROOT=/work/consumer pnpm test` from Morpheus to check another manual. The test compares every document and skill against what a real stdio client receives.

## Troubleshooting

If startup fails, check Node, the checkout path, dependencies and skill frontmatter. On an unknown ID or section, refresh `docs_index` and use its exact spelling. Restart after changing files. Search returns an empty list on no match.

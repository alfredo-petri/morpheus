# Morpheus

Morpheus is an open-source design system project for changing visual patterns without losing brand identity, content or accessibility constraints.

**v0.9.0** ships a framework-independent design core that resolves patterns reversibly with WCAG-checked palettes, compares configurations, applies presets and plans migrations; host-scoped CSS with `toCssText` and surface attributes; Tailwind, React and Astro rendering adapters; design publication with host ports for drafts, immutable revisions and events, with a PostgreSQL reference repository; the headless editor session with applicable options, layered preferences, the canonical command catalog, confirmations, migrations and typed errors; the design MCP tools with discovery filtering and the embedded `morpheus-design` skill; the isolated preview with its server, window protocol and editor host; the visual React editor (`./react/editor`) with its reference browser proxy; and a local, read-only MCP documentation server with a reading skill.

Start with the [consumer manual](docs/INDEX.md), the [design core guide](docs/core.md), [rendering adapters](docs/rendering.md), [design publication](docs/publication.md), [PostgreSQL](docs/postgres.md), [headless editor](docs/editor.md), [design MCP](docs/design-mcp.md), [MCP setup](docs/mcp.md) and [release notes](CHANGELOG.md). Maintainers start at the [context index](aicontext/INDEX.md).

```sh
pnpm add 'git+https://github.com/alfredo-petri/morpheus.git#v0.9.0'
```

To run the documentation server or the tests, clone the tag instead:

```sh
git clone --branch v0.9.0 https://github.com/alfredo-petri/morpheus.git
cd morpheus
pnpm install --frozen-lockfile
pnpm test
```

Use Node 26 LTS and pnpm 11.8.0. Distributed via GitHub tags under [MIT](LICENSE).

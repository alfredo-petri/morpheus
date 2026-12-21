# Morphic

Morphic is an open-source design system project for changing visual patterns without losing brand identity, content or accessibility constraints.

**v0.2.0** ships a framework-independent design core that resolves patterns reversibly with WCAG-checked palettes, a CSS variable adapter, and a local, read-only MCP documentation server with a reading skill. The visual editor, renderers and design tools over MCP are planned.

Start with the [consumer manual](docs/INDEX.md), the [design core guide](docs/core.md), [MCP setup](docs/mcp.md) and [release notes](CHANGELOG.md). Maintainers start at the [context index](aicontext/INDEX.md).

```sh
pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.2.0'
```

To run the documentation server or the tests, clone the tag instead:

```sh
git clone --branch v0.2.0 https://github.com/alfredo-petri/morphic.git
cd morphic
pnpm install --frozen-lockfile
pnpm test
```

Use Node 26 LTS and pnpm 11.8.0. Distributed via GitHub tags under [MIT](LICENSE).

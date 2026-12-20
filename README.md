# Morphic

Morphic is an open-source design system project for changing visual patterns without losing brand identity, content or accessibility constraints.

**v0.1.0 is a documentation release.** It ships a local, read-only MCP documentation server and a reading skill. The design resolver, visual editor and write tools are planned. There is no runtime UI package to import yet.

Start with the [consumer manual](docs/INDEX.md), [MCP setup](docs/mcp.md) and [release notes](CHANGELOG.md). Maintainers start at the [context index](aicontext/INDEX.md).

```sh
git clone --branch v0.1.0 https://github.com/alfredo-petri/morphic.git
cd morphic
pnpm install --frozen-lockfile
pnpm test
```

Use Node 26 LTS and pnpm 11.8.0. Distributed via GitHub tags under [MIT](LICENSE).

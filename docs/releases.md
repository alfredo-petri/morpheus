# Versions and migration

## 0.2.0

Adds the [design core and CSS adapter](core.md) as typed ES modules: `@alfredo-petri/morphic/core` and `@alfredo-petri/morphic/css`. Adopting them is optional; the documentation server, its tools, URIs and skill are unchanged. There is no stored visual configuration from 0.1.0 to migrate.

Install the tag as a dependency with `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.2.0'`. The installed package also brings the documentation server's dependencies. Configurations start at `schemaVersion` 1 with pattern versions `1.0.0`; future versions will document conversions here and keep the original until you confirm an irreversible change.

Four version numbers are independent: `schemaVersion` (configuration), each pattern version (rules), your host's revision per organization and surface, and the package SemVer. Rolling back the package by pinning the previous tag does not roll back host revisions.

## 0.1.0

First release: read-only MCP and skill. No previous configuration to migrate. Pin the Git tag rather than tracking a branch.

## Upgrade

Use a clean checkout of the selected release, install the frozen dependencies and run the coverage test. Restart the stdio process and check `docs_version`. Keep previous checkouts to roll back. The manual follows the host package version, not the version of an unrelated client.

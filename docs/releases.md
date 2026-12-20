# Versions and migration

## 0.1.0

First release: read-only MCP and skill. No previous configuration to migrate. The design examples describe future behavior. Pin the Git tag rather than tracking a branch.

## Upgrade

Use a clean checkout of the selected release, install the frozen dependencies and run the coverage test. Restart the stdio process and check `docs_version`. Keep previous checkouts to roll back. The manual follows the host package version, not the version of an unrelated client.

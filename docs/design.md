# Design integration contract

## Scope

Since v0.2.0 the [design core](core.md) resolves patterns, identity tokens and variants, and emits CSS variables. Since v0.3.0 [design publication](publication.md) keeps drafts and immutable revisions through your ports (since v0.4.0 also in [PostgreSQL](postgres.md)), and the core compares configurations, applies presets and plans migrations. Since v0.7.0 the host-scoped CSS, Tailwind theme, React runtime and Astro helpers are available ([rendering guide](rendering.md)). Since v0.8.0 the headless editor session, canonical commands, layered preferences, confirmation tokens, migrations and design MCP tools with the `morpheus-design` skill are available ([editor guide](editor.md), [design MCP](design-mcp.md)); since v0.9.0 the visual React editor, isolated preview and reference renderers are available ([visual editor guide](editor-ui.md), [preview guide](preview.md)). A host supplies identity, organization, authorization, storage and the sections it can render. Keep a separate configuration per organization and surface. Never share an admin draft with a public page.

## Patterns

| Pattern | Hero | Projects | Reading and motion |
| --- | --- | --- | --- |
| Technical Editorial | Typographic | List | Reading width, subtle motion |
| Product Engineering | Showcase or text | Grid or bento | Preview effects, responsive density |
| Hybrid | Selected per section | Selected per section | Shared typography and rhythm |

## Example

Choose Hybrid for the public site. Set the hero to Product Engineering, articles to Technical Editorial and a cyan brand color. The core derives two palettes, lists only applicable controls and reports conflicts by code. Switching the page to Editorial suspends the bento layout. Switching back restores it without losing the project list. The [runnable example](core.md#example) shows the same round trip in code.

## Integration sequence

1. Register named section renderers, allowed variants, font pairs and constraints. Restrict input to schema values; do not accept CSS or scripts as configuration.
2. Resolve the active pattern, identity tokens and permitted overrides with `resolveDesign`. Apply the maps from `toCssVariables` at the surface boundary or generate a host-scoped stylesheet with `toCssText`; use the Tailwind theme, React `MorpheusSurface` and Astro helpers described in the [rendering guide](rendering.md).
3. Preview the actual page at mobile, tablet and desktop widths, both themes and all supported locales. Check keyboard order, focus, reduced motion, text contrast (4.5:1 normal, 3:1 large) and essential indicators (3:1).
4. Save the draft and publish it against the expected head with `createDesignPublication`; the service validates everything with your current capabilities. On conflict, reread the draft and the head and compare them. Restoring an old revision creates a new draft. Deliver `DesignRevisionPublished` events with your sink and relay pending ones from your infrastructure.

## Editor and MCP operations

The headless editor and MCP share `DESIGN_COMMANDS` and `EditorSession`: discover options with reasons, customize identity, controls and sections, compare revisions, save with conflict detection, reload, apply presets, restore drafts, migrate pattern versions, undo/redo locally and publish or apply other sensitive actions only after explicit confirmation. The host supplies trusted context, policy authorization, time, persistence and preference persistence, and enforces the same permissions and validations in both surfaces. Design tools are available in `./mcp` ([design MCP guide](design-mcp.md)); the separate [documentation tools](mcp.md) still serve this manual. The visual editor and isolated preview are available since v0.9.0 ([visual editor guide](editor-ui.md), [preview guide](preview.md)).

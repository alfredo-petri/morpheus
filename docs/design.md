# Design integration contract

## Scope

Planned interface, not executable in v0.1.0. A host supplies identity, organization, authorization, storage and the sections it can render. Keep a separate configuration per organization and surface. Never share an admin draft with a public page.

## Patterns

| Pattern | Hero | Projects | Reading and motion |
| --- | --- | --- | --- |
| Technical Editorial | Typographic | List | Reading width, subtle motion |
| Product Engineering | Showcase or text | Grid or bento | Preview effects, responsive density |
| Hybrid | Selected per section | Selected per section | Shared typography and rhythm |

## Example

Choose Hybrid for the public site. Set the hero to Product Engineering, articles to Technical Editorial and a cyan brand color. The editor should derive two palettes, show only allowed controls and explain conflicts. Switching the page to Editorial suspends the bento layout. Switching back restores it without losing the project list. This is a configuration example, not a JS function.

## Integration sequence

1. Register named section renderers, allowed variants, font pairs and constraints. Restrict input to schema values; do not accept CSS or scripts as configuration.
2. Resolve the active pattern, identity tokens and permitted overrides. Apply CSS custom properties at the surface boundary. Use static Tailwind variants in React or Astro.
3. Preview the actual page at mobile, tablet and desktop widths, both themes and all supported locales. Check keyboard order, focus, reduced motion, text contrast (4.5:1 normal, 3:1 large) and essential indicators (3:1).
4. Validate on the host before publishing against the expected revision. On conflict, compare the draft with the current revision. Restoring an old revision creates a new draft.

## Planned MCP operations

Discover patterns and capabilities, customize tokens and sections, preview, validate, manage presets, compare revisions, restore drafts and publish. The host enforces the same permissions and validations as the editor. Only [documentation tools](mcp.md) are currently shipped.

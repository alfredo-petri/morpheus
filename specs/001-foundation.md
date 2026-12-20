# 001 — Fundação do Morphic

**Escopo aprovado:** documentação, contrato de integração, leitor MCP local e primeira skill. O motor visual é a entrega seguinte, com spec própria.

## Objetivo e contratos

Um terceiro deve conseguir descobrir o que esta versão oferece sem instalar um framework. A fonte de uso é [docs](../docs/INDEX.md). O [contrato MCP](../docs/mcp.md) expõe exclusivamente o catálogo de consumo e a skill de leitura. O host fornece nome, versão, raiz e política de acesso.

O [contrato de design](../docs/design.md) separa alterações declarativas de extensões programadas. A biblioteca não conhece as tabelas, a autenticação nem os endpoints de quem a consome.

## Plano e tarefas

1. Estabelecer governança, vocabulário, índice e guia de consumo.
2. Especificar o comportamento com testes do cliente MCP, incluindo erros.
3. Implementar o leitor isolado em `tools/docs-mcp`, independente do futuro `core`.
4. Comparar o catálogo com os arquivos da própria versão e publicar via tag Git.

## Aceite

- [x] Um cliente stdio descobre e lê cada Markdown de `docs/` por ID e URI, sem acesso aos guias internos.
- [x] Busca por palavra localiza o guia; seção desconhecida e documento fora do catálogo falham explicitamente.
- [x] Versão, skill, links e catálogo correspondem ao checkout, e a CI detecta omissões.
- [x] O consumidor sabe distinguir o leitor disponível de APIs de design planejadas.

## Próxima fatia

Validar com Vitest o ciclo Editorial → Product → Editorial: restaurar as preferências inativas, preservar a identidade e recusar combinações incompatíveis. Só então implementar o resolvedor e o primeiro adapter CSS.

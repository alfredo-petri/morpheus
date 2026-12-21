# 004 — Seguimentos da 0.4.0 e decisões da issue #4

**Estado: emenda à [spec 003](003-design-publication.md), em implementação na branch `fix/design-follow-ups`, sem merge nem tag. As decisões vêm de Alfredo, registradas na [issue #4](https://github.com/alfredo-petri/morphic/issues/4#issuecomment-7909667806) e reunidas na [issue #6](https://github.com/alfredo-petri/morphic/issues/6). E2 aguarda consulta (ver [Dúvidas](#dúvidas)).** Os itens 2, 3 e 4 dos seguimentos da #6 e os itens 6 e 8 da #4 seguem abertos.

## Objetivo e limites

Aplicar as três decisões da #4 sobre comparação, `effective` e `restoredFrom`, a guarda de `before` e `limit` na porta e as correções de documentação da #6. `diffDesign`, `resolveDesign`, as portas e os códigos mantêm as assinaturas. Fora: `previous` em chamadas diretas, colunas de 32 bits, cadeias malformadas, verificação de `dist/` por commit e amostras inválidas da 0.2.0.

## Emendas

| ID | Antes (003) | Depois |
| --- | --- | --- |
| E1 | `compare` aplica V1 só entre os dois lados; dois snapshots com a mesma versão de padrão, mais nova que a biblioteca, são comparados | `compare` confere cada lado contra o manifesto do host: `schemaVersion` ou versão de padrão **mais nova** → `schema.unsupported-version`, com `reason.side` (`from`/`to`) em cada erro. Versão mais antiga em ambos os lados continua comparável. `diffDesign` não muda |
| E2 | `effective` vale só para o perfil do padrão ativo | Com Hybrid ativo, também os perfis das origens usadas nas seções do Hybrid; controle com o mesmo ID no Hybrid e na origem: prevalece o do Hybrid; a identidade comum mantém a prioridade. **Aguarda consulta** |
| E3 | `restoredFrom` sobrevive a edições, sem regra escrita | Aponta para a restauração mais recente: nova restauração o substitui; edições, presets e migrações num rascunho aberto preservam o valor, que segue para a revisão e o evento. Depois de publicar, a próxima edição abre um rascunho novo com `restoredFrom: null` |
| E4 | `revisions` e `pendingEvents` da porta sem guarda: no PostgreSQL `before` não inteiro lança `22P02`; `limit` fracionário dá página vazia, e na memória uma fatia truncada | Na porta, `before` que não seja inteiro seguro positivo e `limit` que não seja inteiro seguro não negativo dão página vazia, nos dois adapters. O serviço continua recusando antes com `publication.invalid` ou `RangeError` |

## Critérios de aceite

Cada critério com mudança de comportamento tem um commit `test(...)` vermelho antes da correção.

- [x] **F1 · Versões mais novas em `compare` (E1).** Revisões gravadas direto na porta com a mesma versão de padrão `1.1.0` nos dois lados, ou só num deles, dão `schema.unsupported-version` com os erros de cada lado. Versão mais antiga igual nos dois lados continua comparável. `diffDesign` dos mesmos snapshots continua devolvendo as mudanças.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [ ] **F2 · `effective` com Hybrid (E2).** Aguarda consulta.
- [x] **F3 · `restoredFrom` (E3).** Restaurar `k1`, editar, aplicar preset, restaurar `k2` com `replace` e publicar: o rascunho mantém `k1` até a segunda restauração; revisão e evento trazem `k2`. A edição seguinte à publicação traz `null`. Sem vermelho esperado: o comportamento já existe e o teste o fixa.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **F4 · Guarda de página na porta (E4).** Caso novo na suíte de conformidade com `before` `1.5`, `NaN`, `Infinity`, `1e19`, `0` e `-1`, e `limit` `1.5`, `NaN` e `Infinity`, em `revisions` e `pendingEvents`; memória e PostgreSQL passam.
  - Evidência: [conformance](../src/publication/conformance.ts), [memória](../test/conformance.test.ts) e [PostgreSQL](../test/postgres/conformance.test.ts).
- [x] **F5 · Documentação.** Comando de promoção com banco no [desenvolvimento](../aicontext/desenvolvimento.md); linha da 0.4.0 na [arquitetura](../aicontext/arquitetura.md#publicação-presets-e-migração-2026-12-21); `before` não inteiro no `CHANGELOG.md` (o `releases.md` já estava certo); cabeçalho da spec 003; manual com E1, E3 e E4.
  - Evidência: [publication.md](../docs/publication.md), [desenvolvimento](../aicontext/desenvolvimento.md), [arquitetura](../aicontext/arquitetura.md) e [CHANGELOG](../CHANGELOG.md).
- [ ] **F6 · Versão.** Changeset `minor` (0.5.0) e `dist/` igual ao build limpo. A data entra no `CHANGELOG.md` só na promoção.

## Versão

`minor`: E1 troca uma lista de mudanças por `schema.unsupported-version` em `compare`, e E2 muda `effective` em `diffDesign`; são mudanças de comportamento observável de API pública. Na série 0.x o projeto trata quebras como `minor` (Q01 e Q19 da 003). E3 e E4 sozinhos seriam `patch`.

## Dúvidas

- **E2.** O [manual](../docs/core.md#constraints) e `resolveDesign` dizem que, com Hybrid ativo, os perfis das origens ficam suspensos: só os controles do Hybrid se aplicam, e a resolução lista as escolhas das origens em `suspended`. Marcar essas mudanças como `effective` contradiz esse contrato. Além disso, `diffDesign(before, after)` não recebe manifesto nem capacidades, então não sabe se o padrão ativo é Hybrid, quais origens os defaults das seções usam nem que controles o Hybrid define. Ver o relatório da implementação para as opções.
- **E3, depois de publicar.** Lido como: o rascunho encerrado espelha a revisão publicada, e a edição seguinte começa outro ciclo, sem restauração (`null`), como hoje. Preservar `k` ali faria a próxima revisão se dizer restaurada sem ter sido.

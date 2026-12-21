# 004 — Seguimentos da 0.4.0 e decisões da issue #4

**Estado: emenda à [spec 003](003-design-publication.md), implementada na branch `fix/design-follow-ups` para a 0.5.0, sem merge nem tag. As decisões vêm de Alfredo, registradas na [issue #4](https://github.com/alfredo-petri/morphic/issues/4#issuecomment-7909667806), reunidas na [issue #6](https://github.com/alfredo-petri/morphic/issues/6) e completadas pela decisão de Alfredo sobre `effective` com Hybrid: o manifesto entra como argumento opcional de `diffDesign`, e o `compare` do serviço sempre o passa.** Os itens 2, 3 e 4 dos seguimentos da #6 e os itens 6 e 8 da #4 seguem abertos.

## Objetivo e limites

Aplicar as três decisões da #4 sobre comparação, `effective` e `restoredFrom`, a guarda de `before` e `limit` na porta e as correções de documentação da #6. `resolveDesign`, `suspended`, as portas e os códigos não mudam; `diffDesign` ganha um terceiro argumento opcional. Fora: `previous` em chamadas diretas, colunas de 32 bits, cadeias malformadas, verificação de `dist/` por commit e amostras inválidas da 0.2.0.

## Emendas

| ID | Antes (003) | Depois |
| --- | --- | --- |
| E1 | `compare` aplica V1 só entre os dois lados; dois snapshots com a mesma versão de padrão, mais nova que a biblioteca, são comparados | `compare` confere cada lado contra o manifesto do host: `schemaVersion` ou versão de padrão **mais nova** → `schema.unsupported-version`, com `reason.side` (`from`/`to`) em cada erro. Versão mais antiga em ambos os lados continua comparável. `diffDesign` não muda |
| E2 | `effective` vale só para o perfil do padrão ativo; `diffDesign(before, after)` não recebe o manifesto | `diffDesign(before, after, { manifest }?)`: com o manifesto e Hybrid ativo, também contam os perfis das origens usadas nas seções do Hybrid — os padrões das seções do Hybrid no manifesto e os padrões escolhidos nas seções do perfil Hybrid. Um controle com o mesmo ID no Hybrid e na origem não conta pela origem; um objeto `controls` inteiro adicionado ou removido só conta se ao menos um ID não estiver sombreado (misto); a identidade comum mantém a prioridade. Perfis inteiros e `sections` de origem usada contam. Sem manifesto, ou com padrão ativo concreto, vale a regra anterior. O `compare` do serviço sempre passa o manifesto. `resolveDesign` e `suspended` não mudam: a resolução continua aplicando só os controles do Hybrid |
| E3 | `restoredFrom` sobrevive a edições, sem regra escrita | Aponta para a restauração mais recente: nova restauração o substitui; edições, presets e migrações num rascunho aberto preservam o valor, que segue para a revisão e o evento. Depois de publicar, a próxima edição abre um rascunho novo com `restoredFrom: null` |
| E4 | `revisions` e `pendingEvents` da porta sem guarda: no PostgreSQL `before` não inteiro lança `22P02`; `limit` fracionário dá página vazia, e na memória uma fatia truncada | Na porta, `before` que não seja inteiro seguro positivo e `limit` que não seja inteiro seguro não negativo dão página vazia, nos dois adapters. O serviço continua recusando antes com `publication.invalid` ou `RangeError` |

## Critérios de aceite

Cada critério com mudança de comportamento tem um commit `test(...)` vermelho antes da correção.

- [x] **F1 · Versões mais novas em `compare` (E1).** Revisões gravadas direto na porta com a mesma versão de padrão `1.1.0` nos dois lados, ou só num deles, dão `schema.unsupported-version` com os erros de cada lado. Versão mais antiga igual nos dois lados continua comparável. `diffDesign` dos mesmos snapshots continua devolvendo as mudanças.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **F2 · `effective` com Hybrid (E2).** `diffDesign` com manifesto e Hybrid ativo: perfis das origens usadas (pelas seções do manifesto e pelas escolhas do perfil Hybrid) contam; origem só declarada e não usada não conta; controle de origem com o mesmo ID de um controle do Hybrid não conta; objeto `controls` inteiro só é efetivo se algum ID não estiver sombreado (misto), e não quando todos estão; perfis inteiros e `sections` de origem usada contam; identidade e `activePattern` continuam contando; perfil Hybrid conta. Sem manifesto, o comportamento atual permanece. `resolveDesign` e `suspended` iguais aos de antes. O `compare` do serviço passa o manifesto e marca `effective` nos relatórios.
  - Evidência: [diff](../test/diff.test.ts), [publication-service](../test/publication-service.test.ts) e [hybrid](../test/hybrid.test.ts).
- [x] **F3 · `restoredFrom` (E3).** Restaurar `k1`, editar, aplicar preset, restaurar `k2` com `replace` e publicar: o rascunho mantém `k1` até a segunda restauração; revisão e evento trazem `k2`. A edição seguinte à publicação traz `null`. Sem vermelho esperado: o comportamento já existe e o teste o fixa.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **F4 · Guarda de página na porta (E4).** Caso novo na suíte de conformidade com `before` `1.5`, `NaN`, `Infinity`, `1e19`, `0` e `-1`, e `limit` `1.5`, `NaN` e `Infinity`, em `revisions` e `pendingEvents`; memória e PostgreSQL passam.
  - Evidência: [conformance](../src/publication/conformance.ts), [memória](../test/conformance.test.ts) e [PostgreSQL](../test/postgres/conformance.test.ts).
- [x] **F5 · Documentação.** Comando de promoção com banco no [desenvolvimento](../aicontext/desenvolvimento.md); linha da 0.4.0 na [arquitetura](../aicontext/arquitetura.md#publicação-presets-e-migração-2026-12-21); `before` não inteiro no `CHANGELOG.md` (o `releases.md` já estava certo); cabeçalho da spec 003; manual com E1, E3 e E4.
  - Evidência: [publication.md](../docs/publication.md), [desenvolvimento](../aicontext/desenvolvimento.md), [arquitetura](../aicontext/arquitetura.md) e [CHANGELOG](../CHANGELOG.md).
- [x] **F6 · Versão.** Changeset `minor` (0.5.0), `pnpm changeset version`, seção 0.5.0 no `docs/releases.md` e data real no `CHANGELOG.md`, com `dist/` igual ao build limpo.
  - Evidência: [CHANGELOG](../CHANGELOG.md), [releases](../docs/releases.md) e `pnpm release:check`.

## Versão

`minor`: E1 troca uma lista de mudanças por `schema.unsupported-version` em `compare`, e E2 muda `effective` em `diffDesign`; são mudanças de comportamento observável de API pública, e o argumento novo de `diffDesign` é aditivo. Na série 0.x o projeto trata quebras como `minor` (Q01 e Q19 da 003). E3 e E4 sozinhos seriam `patch`.

## Decisão registrada

Alfredo decidiu, em 2026-12-21, a forma de E2, depois da consulta: `diffDesign` ganha um terceiro argumento opcional `{ manifest }`, e o `compare` do serviço sempre passa o manifesto. Com Hybrid ativo, mudanças nos perfis das origens usadas pelas seções contam como `effective`; um controle com o mesmo ID no Hybrid e na origem vale pelo Hybrid; a identidade comum continua com prioridade. `resolveDesign` e `suspended` não mudam. A mudança aditiva entra na `minor` 0.5.0.

Alfredo também confirmou E3: depois de publicar, a edição seguinte abre o rascunho com `restoredFrom: null`.

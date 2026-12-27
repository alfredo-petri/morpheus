# Testes e CI

Consulte quando for classificar testes, rodar localmente, alterar projetos, shards, jobs, caches ou o gate final da CI.

## Orientação

A suíte completa roda só no GitHub e a CI é a validação que decide, também para as revisoras. Localmente roda apenas o que a etapa tocou: um projeto (`pnpm test:core`, `pnpm test:dom`, `pnpm test:docs-mcp`, `pnpm test:postgres`, `pnpm --dir fixtures/rendering test`, `pnpm test:colors`) ou as relações de `origin/main` (`pnpm test:changed`). `pnpm test` continua rodando os 64 arquivos Vitest fora do PostgreSQL, sem banco; `pnpm test:postgres` continua falhando sem `MORPHEUS_TEST_DATABASE_URL` e `pnpm test:postgres:docker` continua subindo o PostgreSQL descartável.

A GitHub Free aceita 20 jobs simultâneos por conta ([limite oficial](https://docs.github.com/en/actions/reference/limits)), compartilhados entre Portfolio, Morpheus e Scriptum. A CI atual chega a 35 jobs ativos no mesmo PR (package, browser, manual e 32 jobs de cor); a nova CI tem 10 jobs definidos; no PR são 13 execuções ativas (12 em paralelo + `ci` serial) e `browser-promotion` pulado fora de tag/dispatch, com pico de 12 simultâneos, dentro do limite compartilhado de 20. Os 32 shards de cor continuam existindo, reagrupados em 2 jobs de 16, sem perder faixa nem relatório.

## Plano antes da implementação

Medições de 2026-12-24 (run 51538694646 e jobs de cor do mesmo PR, Node 26, GitHub-hosted):

| Medida | Antes | Depois (medido no PR #17, run 52042527232) |
| --- | --- | --- |
| Jobs ativos por PR | 35 (package 1, browser 1, docs 1, colors 32) | 13 ativos: 12 simultâneos + gate `ci` serial |
| Tempo de parede do PR | ~3,4 min (fila dos 32 colors) | job mais longo 1m56s (package); browser 1m38s/1m24s; cores 57s/51s; núcleo 51s/26s; baseline 36s; ci 17s; parede 5m35s com fila compartilhada |
| Jobs de cor simultâneos | 32 de ~20 s | 2 de 16 shards (57 s e 51 s), 32 relatórios preservados; 30,1 s somados de shard |
| Vitest | 63 arquivos/1132 testes fora do PG; 8/21 no PG | 72 arquivos/1172 testes (71 existentes preservados + guarda; 4 projetos, shards 2/1/1/2) |
| Navegador | 3 specs/69 passam + 1 skip condicional em 1 job (1,7 min) | 2 shards `{preview}` (36) e `{editor, rendering}` (33+1 skip), 1m38s/1m24s |
| Timeout | package/browser/docs sem timeout; colors 10 min | timeout explícito em todos os jobs; colors mantém 10 min |

Dependência real e duração (testes/ms por arquivo; ms = duração informada pelo Vitest no run de referência; navegador medido pelo Playwright):

### Projetos e shards

| Projeto | Dependência real | Shards | Conteúdo e motivo da divisão |
| --- | --- | --- | --- |
| `core` | Node puro, sem DOM, banco ou stdio MCP; alguns testes usam tag `v0.8.0`/`dist/` e `tools/release` | 2 | 46 arquivos/765 testes após retirar `preview-coordinator` (que importa React indiretamente) e somar guarda/workflow/regressões; shard 0 isola `test/editor-interruptions.test.ts` (45 testes/26,6 s), piso indivisível `max(maior arquivo, total/n)`; shard 1 recebe os demais. |
| `dom` | Happy DOM, React 19/18 e SSR React; `preview-connect`/`preview-host` usam Happy DOM e `preview-coordinator` importa React indiretamente | 1 | 11 arquivos/318 testes; um shard (o tempo somado de testes é ~9 s e o job continua abaixo de package/browser, sem aumentar a parede). |
| `docs-mcp` | Documentação, catálogos, skill, stdio MCP e identidade do repositório; sem DOM/banco | 1 | 7 arquivos/68 testes; um shard (~2,6 s de testes; job abaixo de package/browser, sem aumentar a parede). |
| `postgres` | PostgreSQL 18 real pela URL `MORPHEUS_TEST_DATABASE_URL`; falha sem banco | 2 | 8 arquivos/21 testes/1,7 s: shard 0 `{concurrency, example, roles}` (13/0,81 s) e shard 1 `{conformance, numbers, pagination, schema-rename, schema}` (8/0,85 s). |
| `browser` | Playwright Chromium com fixture Astro/React/Tailwind independente | 2 | 3 specs/69 testes/98,1 s: shard 0 `{tests/preview.spec.ts}` (36/55,2 s) e shard 1 `{tests/editor.spec.ts, tests/rendering.spec.ts}` (33/42,9 s); `preview` é o piso indivisível e os dois lados ficam perto do mínimo `max(55,2; 49,0)`. |
| `colors` | Node puro, 16.777.216 valores em 32 shards determinísticos; fora do Vitest | 2 grupos × 16 | Shards 0–15 e 16–31 rodam sequencialmente por job com o mesmo `--shard=s/32` e `colors-report-s.json`; todos os 32 relatórios são artefatos e o gate final confere a união exata 0–`0x1000000`. |

### Inventário

Estado e CI: os 32 shards são determinísticos; a CI os reagrupa em 2 jobs de 16 sem perder faixa nem relatório, e a decisão final é o job único `ci` ([Testes e CI](testes.md)).

Legenda: `arquivo (testes/ms)`; `#N` é o shard. As contagens abaixo são a medição de referência anterior à mudança; os arquivos existentes mantêm os mesmos testes, e a guarda e as novas verificações de workflow entram em `core`/shard 1.

**core · shard 0 — 1 arquivo, 45 testes, 26.589 ms**

`test/editor-interruptions.test.ts` (45/26589 ms)

**core · shard 1 — 45 arquivos, 720 testes (701 de referência sem `preview-coordinator` + 3 verificações de workflow + 9 da guarda + 7 regressões)**

`test/astro.test.ts` (4/27)<br>`test/bundle.test.ts` (1/183)<br>`test/colors-shard.test.ts` (6/117)<br>`test/colors.test.ts` (20/327)<br>`test/compat-080.test.ts` (9/546)<br>`test/compat-availability.test.ts` (3/7)<br>`test/compat/compat.test.ts` (2/38)<br>`test/conformance.test.ts` (4/14)<br>`test/constraints.test.ts` (27/42)<br>`test/contrast.test.ts` (10/20)<br>`test/coverage-config.test.ts` (2/4)<br>`test/css.test.ts` (11/26)<br>`test/diff.test.ts` (10/17)<br>`test/editor-commands.test.ts` (8/141)<br>`test/editor-confirmations.test.ts` (16/177)<br>`test/editor-effects.test.ts` (36/214)<br>`test/editor-json.test.ts` (3/81)<br>`test/editor-lifecycle.test.ts` (11/114)<br>`test/editor-neutral.test.ts` (4/36)<br>`test/editor-options.test.ts` (7/32)<br>`test/editor-persistence.test.ts` (16/200)<br>`test/editor-preferences.test.ts` (12/64)<br>`test/editor-round1.test.ts` (12/197)<br>`test/editor-round2.test.ts` (11/186)<br>`test/editor-session.test.ts` (13/94)<br>`test/editor-types.test.ts` (2/4)<br>`test/hybrid.test.ts` (6/22)<br>`test/isolation.test.ts` (3/32)<br>`test/kept.test.ts` (4/23)<br>`test/migration.test.ts` (5/24)<br>`test/palettes.test.ts` (13/25)<br>`test/preset.test.ts` (7/38)<br>`test/preview-authorize.test.ts` (161/83)<br>`test/preview-compare.test.ts` (16/17)<br>`test/preview-entries.test.ts` (7/308)<br>`test/preview-load.test.ts` (29/79)<br>`test/publication-service.test.ts` (27/70)<br>`test/publication.test.ts` (1/22)<br>`test/reference-types.test.ts` (2/4)<br>`test/rendering-css.test.ts` (144/75)<br>`test/switching.test.ts` (2/23)<br>`test/tailwind.test.ts` (4/4)<br>`tools/release/lib.test.ts` (6/30)<br>`tools/release/workflows.test.ts` (8 após novas verificações)<br>`tools/ci/projects.test.ts` (15, guarda)

**dom · shard 0 único — 11 arquivos, 318 testes**

`test/compat-react.test.ts` (2/835)<br>`test/preview-connect.test.ts` (50/29)<br>`test/preview-coordinator.test.ts` (30/24, moveu de core por import indireto de React)<br>`test/preview-host.test.ts` (114/269)<br>`test/react-activity.test.ts` (2/36)<br>`test/react-editor-hydration.test.tsx` (1/125)<br>`test/react-editor-ssr.test.ts` (3/42)<br>`test/react-editor.test.tsx` (88/6686)<br>`test/react-hydration.test.ts` (4/53)<br>`test/react-ssr.test.ts` (2/26)<br>`test/react.test.ts` (22/142)

**docs-mcp · shard 0 único — 7 arquivos, 68 testes**

`test/editor-mcp.test.ts` (17/303)<br>`test/identity.test.ts` (6/28)<br>`test/manual.test.ts` (35/651)<br>`test/mcp-assets.test.ts` (1/4)<br>`test/react-editor-internal.test.ts` (4/17)<br>`tools/docs-mcp/links.test.ts` (1/210)<br>`tools/docs-mcp/server.test.ts` (4/401)

**postgres · shard 0 — 3 arquivos, 13 testes, 809 ms**

`test/postgres/concurrency.test.ts` (11/562)<br>`test/postgres/example.test.ts` (1/134)<br>`test/postgres/roles.test.ts` (1/113)

**postgres · shard 1 — 5 arquivos, 8 testes, 851 ms**

`test/postgres/conformance.test.ts` (1/247)<br>`test/postgres/numbers.test.ts` (1/137)<br>`test/postgres/pagination.test.ts` (1/93)<br>`test/postgres/schema-rename.test.ts` (4/314)<br>`test/postgres/schema.test.ts` (1/60)

**browser**

- shard 0: `fixtures/rendering/tests/preview.spec.ts` (36 testes/55,2 s)
- shard 1: `fixtures/rendering/tests/editor.spec.ts` (20/39,2 s) e `fixtures/rendering/tests/rendering.spec.ts` (13/3,7 s)

### Plano de CI

- Um workflow em [.github/workflows/package.yml](../.github/workflows/package.yml), disparado por `pull_request`, `workflow_dispatch`, push em `main` e push de tag (push de branch de PR não duplica a execução), com `concurrency` por PR e `cancel-in-progress` só em `pull_request`. Todos os jobs têm `timeout-minutes`; todos os passos usam Node fixado por `.node-version`, pnpm fixado por SHA e cache de pnpm (`package-manager-cache: true`); o Chromium e os três navegadores da promoção usam `actions/cache` em `~/.cache/ms-playwright`.
- Matrizes `core`, `dom`, `docs-mcp`, `postgres`, `browser` e `colors` com `fail-fast: false`, shards explícitos derivados de [tools/ci/projects.ts](../tools/ci/projects.ts); `dom` e `docs-mcp` ficam com um shard cada. O job `baseline` usa o SHA fixado pelo evento, nunca `origin/main`: `pull_request.base.sha` no PR, `github.event.before` válido no push da main, input `base` opcional no `workflow_dispatch` (input explícito inválido ou indisponível reprova; o próprio candidato só entra quando omitido/vazio), e o próprio candidato nos demais casos (primeiro push/force sem `before`, promoção por tag), documentado na mensagem do script e no guia. Descobre nos dois formatos (`vitest.config.ts` antigo sem PG e o novo com projeto PG, mais `vitest.postgres.config.ts`), com URL fictícia sem banco real, mescla arquivos de PG uma vez cada e ainda reprova duplicatas reais dentro de cada relatório. O mesmo job ensaia a coleta contra o próprio candidato (`--base=github.sha`, `baseline-candidate-tests.json`) além da base do evento (`baseline-tests.json`), ambos publicados como artefato. O job `postgres` usa o mesmo serviço `postgres:18-alpine@sha256:8b91ad9f…` do runner local; o job `package` mantém serviço, `pnpm type-check`, `test:bundle`, `test:react`, `release:check origin/main` e `release:rehearse`. O `browser-promotion` mantém exatamente o `if` atual (tag `vX.Y.Z` ou `workflow_dispatch`).
- Cada shard executa seus arquivos pelo runner (`tools/ci/run-shard.ts` para Vitest e `tools/ci/run-browser-shard.ts` para Playwright), grava JSON normalizado com todos os casos (`cases`) e publica resumo em `GITHUB_STEP_SUMMARY` com projeto, shard, testes, falhas, pulados, duração, nome do teste que falhou e o comando local que repete o arquivo. Skip novo reprova: só os `EXPECTED_SKIPS` declarados com motivo passam; o skip condicional de screenshots (`MORPHEUS_CAPTURE_DIR`) está declarado em [tools/ci/projects.ts](../tools/ci/projects.ts). Falha publica o artefato com `if: always()`; artefato ausente reprova o gate.
- Job final único `ci` (`if: always()`, `needs` de todos os jobs) roda `tools/ci/final.ts`: percorre qualquer job presente em `needs` e reprova se não for sucesso, salvo o condicional declarado `browser-promotion` fora de tag/dispatch; reprova também cancelamento, job esperado ausente, relatório/artefato de shard ausente, falha, skip não declarado, arquivo esperado ausente, cor fora das 32 faixas e teste removido sem autorização contra a `baseline-tests.json`. O próprio resumo publicado começa com `Verdict: **PASSED**` ou `Verdict: **FAILED**` e lista `## Gate failures` com todas as causas (inclusive falta de artefato e cancelamento); a contagem de casos novos em relação à base é independente de faltar algum caso na base. Acréscimos legítimos não exigem edição; remoção intencional usa `tools/ci/removed-tests.json` com motivo: passa no PR, no push da main e no PR seguinte sem limpeza imediata. A diferença entre declaração nova e histórica decide o ciclo: entrada histórica idêntica fica inerte quando o caso está presente (inclusive no PR seguinte e em promoção com base própria), uma segunda retirada do caso reintroduzido com a mesma declaração reprova, outra autorização justificada passa, e declaração nova ou alterada para caso que continua rodando reprova. Entradas mortas não concedem exceção permanente.
- Guarda em `tools/ci/projects.test.ts`: descobre todo arquivo de teste por `git ls-files` (nomes/extensões `.test.*`, `.spec.*`, `__tests__/`, `fixtures/rendering/tests/` e arquivos que importam `vitest`/`@playwright/test` e declaram testes), exigindo dono único em projeto/shard; arquivo sem dono, arquivo ausente, shard/projeto vazio, cor fora dos grupos ou matriz divergente reprovam. A classificação também é validada pelo grafo real de imports (TypeScript AST, incluindo helpers, imports dinâmicos e `import type` ignorado): `core` não pode alcançar React/DOM, `pg` ou MCP; `dom` precisa alcançar React/DOM ou usar ambiente `happy-dom`; `docs-mcp` não pode alcançar `pg`/ambiente `happy-dom`; `postgres` precisa alcançar `pg`. Por isso `preview-coordinator` está em `dom`. Na main a referência é 1.153 Vitest + 70 navegador (69 passam + 1 skip) = 1.223; nesta entrega são 1.172 Vitest + 70 = 1.242 descobertos (+9 guarda, +3 workflow, +7 regressões, preview-coordinator movido sem mudança de contagem), sem remover nenhum. Localmente, `pnpm test:changed` lê `git diff` contra `origin/main` (mais arquivos não rastreados) e roda apenas os arquivos de teste alterados; mudança isolada de configuração/manifesto (`vitest*.config.ts`, `playwright.config.ts`, `projects.ts`, `removed-tests.json`, workflow, `package.json` e scripts `tools/ci`) seleciona um recorte mínimo de regressão (por exemplo `test/coverage-config.test.ts` e `tools/ci/projects.test.ts`; ou só `tests/rendering.spec.ts` para Playwright) e nunca a suíte inteira; filtro de projeto sem recorte aplicável imprime o comando direcionado e sai não zero. A classificação de imports segue `.ts/.tsx/.mts/.cts/.js/.jsx/.mjs/.cjs` (inclusive helper `.mjs`/`.cjs`); a identidade Playwright é arquivo + hierarquia de describes + título (a suite raiz de arquivo não entra como describe; sem describe o ID continua `arquivo > título`), usada igualmente na descoberta, execução, skip e resumo, então dois describes com título final igual não colidem e troca de grupo acusa remoção; a configuração efetiva de coverage fica também na raiz de `vitest.config.ts` com o mesmo escopo, exclusões e relatórios, sem rodar cobertura completa localmente. `vitest.postgres.config.ts` isolado seleciona o recorte PG `test/postgres/schema.test.ts` (comando direcionado `pnpm test:postgres:docker ...` quando filtrado), nunca `core`. `concurrency` agrupa só PR pelo número (`pr-<n>`) e demais execuções por `run-<run_id>`, então um push pendente na main não é substituído; `cancel-in-progress` continua só em `pull_request`.

## Como verificar

```sh
pnpm type-check
pnpm test:core            # projeto Node puro
pnpm test:dom             # Happy DOM/React
pnpm test:docs-mcp        # documentação/MCP
pnpm test:postgres        # com MORPHEUS_TEST_DATABASE_URL
pnpm test:postgres:docker # PostgreSQL descartável
pnpm test:changed         # só os arquivos de teste alterados em relação a origin/main
pnpm test:postgres:changed
pnpm test:browser:changed
pnpm test:colors --shard=0/32
pnpm --dir fixtures/rendering test
```

A CI completa só é provada no PR: `package`, `baseline`, os shards dos 4 projetos Vitest, os 2 shards de navegador, os 2 grupos de cor e o gate `ci` precisam ficar verdes; `cancel-in-progress` fica só em `pull_request`, nunca na `main` nem em tag. Um PR sem mudança de versão usa `pnpm changeset --empty`; a regra de release e o conteúdo de `dist/` não mudam.

## Referências

- [Desenvolvimento](desenvolvimento.md)
- [Manifesto de projetos e shards](../tools/ci/projects.ts)
- [Configuração Vitest](../vitest.config.ts) e [configuração PostgreSQL](../vitest.postgres.config.ts)
- [CI do pacote](../.github/workflows/package.yml)
- [Scripts de CI](../tools/ci/)

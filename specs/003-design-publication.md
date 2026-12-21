# 003 — Publicação de design, presets e compatibilidade de esquema

**Estado: aprovada por Alfredo em 2026-12-21, com todas as recomendações (Q01–Q21) e a regra de versões abaixo. M2a publicada na 0.3.0 (tag `v0.3.0`); M2b publicada na 0.4.0 (tag `v0.4.0`, [PR #5](https://github.com/alfredo-petri/morphic/pull/5)); pendências da revisão da 0.3.0 na [issue #4](https://github.com/alfredo-petri/morphic/issues/4), das quais 1, 5 e 7 entraram na M2b; decisões sobre 2, 3 e 4 e seguimentos da 0.4.0 na [spec 004](004-design-follow-ups.md).** Mudanças de contrato posteriores exigem nova decisão registrada aqui e na [arquitetura](../aicontext/arquitetura.md#decisões).

## Objetivo e limites

Um host deve poder preparar o rascunho de cada organização e superfície, aplicar presets, migrar configurações antigas de forma explícita, comparar rascunho e revisões e publicar um snapshot imutável contra a revisão-base esperada. Duas sessões não podem se sobrescrever, e não pode haver vazamento entre admin e site nem entre organizações. Restaurar uma revisão cria um rascunho.

- **Vigente:**
  - [Constituição](../constitution.md): DDD, portas e adapters, confirmação de mudanças irreversíveis.
  - [Arquitetura](../aicontext/arquitetura.md#invariantes): na publicação, comparação com a revisão-base, validação integral, autorização atual, snapshot imutável e restauração em rascunho.
  - [D-002](002-design-core.md#decisões-aprovadas-d-002): configuração autocontida (D01), versões exatas e migração explícita (D03), contraste insuficiente rejeitado (D04), pacote único por tag (D06) e manifesto de referência (D07).
  - Decisões posteriores registradas na arquitetura: o texto sobre a marca é branco ou preto puro; no Hybrid prevalece a identidade comum.
  - Promoção: o [desenvolvimento](../aicontext/desenvolvimento.md) exige CI verde e autorização. O processo de promoção do projeto acrescenta uma revisão independente sem bloqueantes antes do merge, da tag e da Release.
- **M2a (0.3.0):**
  - Parte 0, com as pendências da [issue #2](https://github.com/alfredo-petri/morphic/issues/2).
  - Presets.
  - Compatibilidade e migração de versões.
  - Comparação.
  - Serviço de publicação com portas e adapter em memória.
  - Suíte de conformidade exportada.
  - Eventos com outbox, isolamento, manual e distribuição.
- **M2b (0.4.0):** adapter PostgreSQL de referência, concorrência real e CI com banco.
- **O núcleo continua sem persistência e sem autenticação.** O host fornece, pelas portas:
  - contexto confiável e ator;
  - autorização;
  - armazenamento;
  - relógio;
  - entrega de eventos.
- **Fora:**
  - editor visual, prévia e renderers;
  - adapters React, Astro e Tailwind;
  - operações MCP de design (M3);
  - mescla automática, três vias e rebase;
  - cópia entre superfícies;
  - presets de referência;
  - intercâmbio DTCG;
  - expurgo de dados.

## Parte 0 — Pendências da 0.2.0

Fonte: [issue #2](https://github.com/alfredo-petri/morphic/issues/2). Em cada correção, a verificação que falha vai num commit próprio, antes da correção; isso responde também ao item 2.

| # | Pendência | Classificação e decisão | Proposta e regressão (o “vermelho”) |
| --- | --- | --- | --- |
| 1 | O ensaio com `--source` usa o exemplo do checkout local | Correção (ferramenta) | Copiar cada `examples/*.ts` da árvore da tag (`git show <tag>:examples/…`). Cada exemplo tem um marcador próprio, verificado na saída, e faz as próprias asserções. Vermelho: leitura do exemplo de uma tag de teste cujo conteúdo difere do checkout. |
| 2 | O histórico não mostra os testes falhando antes | Correção (processo) | Commits `test(...)` vermelhos separados dos `fix`/`feat` em toda a M2. O histórico publicado não é reescrito. |
| 3 | Origem citada só no perfil Hybrid inativo dispensa `patterns` | Requisito (manual e D03). Quebra tratada como release `minor` com nota de migração | Incluir em `used` as origens das seções Hybrid. Vermelho: perfil Hybrid inativo com seção `product` sem `patterns.product` deve dar `pattern.version-mismatch` com `issue: "missing"`. |
| 4 | “Five production packages” não é conferido | Correção (ferramenta) | O ensaio compara a contagem medida com o número do manual. Vermelho: comparação com contagem divergente. |
| 5 | Actions fixadas por tag | Correção (CI) | Fixar cada `uses:` por SHA de 40 caracteres, com a tag em comentário. Vermelho: teste que recusa `uses:` sem SHA. |
| 6 | `## 0.2.0` sem data | Correção | Datar como `## 0.2.0 — 2026-12-20`, data da tag anotada `v0.2.0` (2026-12-20T23:03:03−03:00, sobre o commit de 23:01:31−03:00) e do título da Release. Em modo promoção, o ensaio exige a seção datada da própria versão na tag. Vermelho: versão anterior à do pacote sem data, e verificação de data do ensaio. |
| 7 | Caminho de `contrast.insufficient` | Mantido (Q02); documentar que `reason` identifica tema e par | Teste fixa o caminho e o `reason`. |
| 8 | Cobertura de seções por todo padrão do manifesto | Mantida (Q03); documentar | Teste fixa a recusa de manifesto parcial. |
| 9 | `toCssVariables` tolera campos extras | Mantida (Q04); documentar | Teste fixa a tolerância. |
| 10 | Validação interrompida por erros do host | Mantida (Q05); documentar | Teste fixa que não há erros de configuração junto com erros de manifesto. |
| 11 | `resolveDesign(null)` lança exceção | Correção (documentação; comportamento mantido) | Documentar que a entrada vem do host e que forma inválida lança `TypeError`. Vermelho: verificação do manual, que exige a frase na seção Inputs. O teste de comportamento apenas fixa o estado atual. |
| 12 | `--source=…#v0.2.0` duplica o fragmento | Correção (ferramenta) | Recusar `--source` com fragmento, com mensagem que indica a tag. Vermelho: teste do parser. |

## Linguagem e invariantes do contexto de publicação

Contexto delimitado **Publicação**, separado de Identidade e Composição (002). A chave de isolamento é organização e superfície (`public` ou `admin`), sempre tirada do contexto confiável do host.

| Termo | Definição |
| --- | --- |
| Rascunho | A configuração em edição do contexto, uma por contexto, com `draftVersion`, revisão-base (`base`), estado (`open` ou `closed`), origem (`edit`, `preset`, `restore`, `migration`) e `restoredFrom`. Nunca é servida ao site. |
| `draftVersion` | Contador otimista contínuo: cresce a cada gravação, publicação, restauração e preset, e nunca reinicia. |
| Encerrado | Estado depois de publicar: conteúdo igual à revisão publicada e `base` apontando para ela. A próxima gravação reabre o rascunho. |
| Revisão | Snapshot imutável: contexto, número sequencial (1, 2, …), anterior, configuração validada, `publishedAt`, ator opaco e `restoredFrom`. |
| Cabeça | Revisão mais recente do contexto, ou nenhuma. |
| Conflito | A cabeça ou o `draftVersion` mudou desde a leitura. É explícito e traz os números atuais e, se a política permitir a leitura, as mudanças. |
| Restaurar | Copiar a configuração de uma revisão para o rascunho, com base na cabeça atual. |
| Preset | Conjunto declarativo e versionado de escolhas para uma versão exata de um padrão, sem identidade. |
| Migração | Conversão explícita de versão, com plano e perdas declaradas. |

Invariantes:

1. **Imutabilidade.** Revisões só são anexadas; os valores devolvidos são cópias congeladas.
2. **Sequência.** Por contexto, os números não têm lacunas nem repetição.
3. **Sem sobreposição.** Gravar o rascunho e publicar são comparar-e-gravar atômicos na porta, inclusive na primeira escrita (`null`). A verificação prévia no serviço não substitui a da porta.
4. **Validação integral.** Só publica configuração aceita por `resolveDesign` com o contexto confiável, as capacidades atuais e o manifesto.
5. **Autorização atual.** Cada operação consulta a política com a sua ação antes de ler dados.
6. **Isolamento.** Toda leitura e escrita é chaveada pelo contexto confiável. Dado da porta com outro contexto é recusado. A leitura publicada nunca devolve rascunho.
7. **Versões independentes.** `schemaVersion`, versão de padrão, versão de preset, número de revisão e SemVer do pacote não se confundem.
8. **Migração explícita.** Versão antiga bloqueada até migrar; perdas exigem confirmação; o original é preservado.
9. **Reversibilidade.** Preset e migração alteram só o perfil do padrão alvo; os demais ficam intactos.

## Decisões aprovadas

Alfredo aprovou em 2026-12-21 todas as recomendações. Motivo geral: contrato mínimo, compatível com a 0.2.0 e com D01/D03, e prova de concorrência real separada em uma entrega com banco.

| ID | Decisão | Motivo |
| --- | --- | --- |
| Q01 | O item 3 sai na 0.3.0 (`minor`, série 0.x), com nota de migração: acrescentar a versão da origem em `patterns` | A correção vem do manual e de D03; só o tratamento da quebra estava aberto |
| Q02–Q05 | Manter e documentar: caminho do contraste, cobertura de seções, tolerância do adapter e parada após erros do host | Evita mudar contratos publicados sem demanda |
| Q06 | M2a: contratos, memória e suíte; M2b: PostgreSQL via `SqlClient` | Entrega antes e isola o risco do banco |
| Q07 | Presets materializados no perfil, sem `schemaVersion` 2 | Configuração autocontida (D01) |
| Q08 | Presets só do registro do host | Sem conteúdo de referência a definir agora |
| Q09 | Um rascunho por contexto; sem três vias e sem rebase | Conflito resolvido relendo e gravando de novo; Q11 não se aplica |
| Q10 | Outbox gravada no commit, tentativa imediata e `relayEvents` do host; pelo menos uma vez, com deduplicação por (organização, superfície, revisão) | Não perde eventos em queda entre commit e entrega |
| Q12 | Conteúdo igual ao da cabeça → `publication.unchanged` | Evita revisões e eventos vazios |
| Q13 | Cabeça com versão antiga fica bloqueada; o manual traz o procedimento de atualização | D03 |
| Q14 | Sem cópia entre superfícies | Sem novo caminho de vazamento |
| Q15 | A revisão guarda o ator opaco; o evento não | Auditoria sem dado pessoal no evento |
| Q16 | Gravar valida esquema e contexto; publicar valida tudo | Permite estados intermediários |
| Q17 | Novos códigos em uniões próprias; `ErrorCode` e `ERROR_CODES` inalterados | R8 |
| Q18 | Migrações de padrão em registro separado do manifesto | O esquema do manifesto da 0.2.0 não muda |
| Q19 | M2a → 0.3.0 com a Parte 0; M2b → 0.4.0 | O item 3 é quebra e não cabe em patch |
| Q20 | `postgres:18`, fixado por digest, confirmando a versão dos hosts (M2b) | Reprodutível |
| Q21 | Exportar `./publication/conformance`, sem framework de teste | Adapters do host ganham verificação executável |
| V1 | Regra de versões para dados guardados: `schemaVersion` ou versão de padrão **mais antiga** que a suportada → `migration.required`; **mais nova** que a da biblioteca → `schema.unsupported-version`. Versão ausente continua `pattern.version-mismatch` (`issue: "missing"`), dentro de `publication.invalid`. Vale para `planMigration`, `diffDesign` (que compara os dois lados) e as operações do serviço; `resolveDesign` não muda | Separa o que se resolve migrando do que exige atualizar a biblioteca |

## Requisitos

- **R1 Presets.** Aplicar um preset do registro do host, validando dados, versão do preset, versão do padrão, identidade e capacidades, sem alterar identidade nem outros perfis.
- **R2 Compatibilidade.** Classificar versões pela regra V1, planejar uma cadeia de migrações, aplicar sem perdas ou com perdas confirmadas e nunca mutar o original.
- **R3 Comparação.** Diferença estrutural determinística, marcando o que afeta o padrão ativo; relatórios de conflito de duas vias.
- **R4 Publicação.** Serviço com portas para ler, gravar, aplicar preset, publicar, restaurar, comparar e retransmitir eventos, com resultados tipados.
- **R5 Concorrência.** Nenhuma escrita perdida, inclusive na primeira escrita.
- **R6 Isolamento.** Entre organizações e superfícies, em dados, erros e eventos.
- **R7 Eventos.** `DesignRevisionPublished` sem configuração nem dados pessoais. Publicação não confirmada não gera evento. Sem falhas, cada publicação é entregue exatamente uma vez. Com falha entre a confirmação e a entrega, a entrega é pelo menos uma vez, com a mesma chave.
- **R8 Compatibilidade com 0.2.0.** `./core` e `./css` mantêm assinaturas, esquema 1, manifesto 1.0.0, nomes CSS e `ERROR_CODES`. A única exceção é o item 3.
- **R9 Manual e distribuição.** Manual em inglês, lido integralmente pelo MCP da versão, com exemplos executados e consumo por tag.

## Contratos

### Funções puras em `./core`

```ts
diffDesign(before: unknown, after: unknown, options?: { manifest: DesignManifest }): DiffResult
applyPreset(input: DesignInput & { presets: PresetRegistry; preset: { id: string; version: string }; mode: "merge" | "replace" }): PresetResult
planMigration(input: { config: unknown; manifest: DesignManifest; migrations: MigrationRegistry }): MigrationPlanResult
applyMigration(plan: MigrationPlan, confirmation?: { losses: readonly MigrationLoss[] }): MigrationResult
```

- **Comparação.**
  - Os dois lados passam pela regra V1 entre si: `schemaVersion` diferente ou a mesma origem em versões diferentes → `migration.required`; `schemaVersion` mais novo que o suportado → `schema.unsupported-version`.
  - Em seguida vêm o esquema e o contexto (`context.mismatch`).
  - `DesignChange` é `{ path, kind: "added" | "removed" | "changed", before?, after?, effective }`. O caminho para no primeiro nível ausente de um dos lados. A ordem é estável.
  - `effective` vale para identidade, `activePattern`, versões e o perfil do padrão ativo resultante. A partir da [spec 004](004-design-follow-ups.md#emendas) (E2), com `{ manifest }` e Hybrid ativo, vale também para os perfis das origens usadas pelas seções; controle com o mesmo ID no Hybrid prevalece.
- **Presets.**
  - `Preset` é `{ id, version, pattern, patternVersion, activate, controls?, sections? }`, em esquema estrito.
  - Modos: `merge` preserva o que o preset não cobre; `replace` substitui o perfil.
  - O preset acrescenta as versões registradas que faltarem para o padrão e para as origens das seções Hybrid.
  - O resultado passa por `resolveDesign` e devolve `{ config, changes }`.
- **Migrações.**
  - O registro é `{ patterns: [{ pattern, from, to, steps }] }`, com os passos `renameControl`, `mapControlValue`, `mapVariant`, `dropControl` e `dropVariant`.
  - Os passos `drop*` e os mapeamentos muitos-para-um de um mesmo passo geram perdas.
  - Cadeia linear de versões exatas; nenhum caminho → `migration.unavailable`; mais de um → `migration.ambiguous`.
  - O plano é congelado e traz `config` resultante e `losses`. `applyMigration` exige a lista exata de perdas; sem ela, `migration.loss-unconfirmed`.
  - Não há migrações de esquema, porque só existe o 1.
- **Códigos.**
  - `PRESET_ERROR_CODES`: `preset.unknown`, `preset.version-mismatch`, `preset.pattern-version-mismatch`, `preset.invalid`.
  - `MIGRATION_ERROR_CODES`: `migration.required`, `migration.unavailable`, `migration.ambiguous`, `migration.loss-unconfirmed`.
  - Os erros de configuração reaproveitam `DesignError`.

### Entrada `./publication`

```ts
interface DesignRepository {
  head(context): Promise<DesignRevision | null>
  revision(context, number): Promise<DesignRevision | null>
  revisions(context, page: { before?: number; limit: number }): Promise<readonly RevisionSummary[]>
  draft(context): Promise<DesignDraft | null>
  saveDraft(context, draft: DraftData, expected: { draftVersion: number | null }): Promise<WriteResult<DesignDraft>>
  commitPublication(context, commit: { expectedHead; expectedDraftVersion; revision: NewRevision; event }): Promise<WriteResult<DesignRevision>>
  pendingEvents(page: { limit: number }): Promise<readonly DesignRevisionPublished[]>
  markDelivered(key: EventKey): Promise<void>
}
interface PublicationPolicy { authorize(request: { action; context; actor }): Promise<{ allowed: boolean }> }
interface Clock { now(): Date }
interface DesignEventSink { deliver(event: DesignRevisionPublished): Promise<void> }
createDesignPublication(ports: { repository; policy; clock; events; manifest; presets?; migrations? })
createInMemoryDesignRepository()
// ./publication/conformance
runDesignRepositoryConformance(create: () => DesignRepository | Promise<DesignRepository>): Promise<ConformanceReport>
```

- **Atomicidade exigida da porta.**
  - `saveDraft` grava só se o `draftVersion` atual for o esperado (`null` = sem registro).
  - `commitPublication` confere cabeça e `draftVersion`, exige número = cabeça + 1, anexa a revisão, encerra o rascunho (`draftVersion + 1`, base = nova revisão, mesmo conteúdo) e grava o evento pendente, tudo de uma vez.
  - `markDelivered` é idempotente. `pendingEvents` devolve, em ordem de publicação, eventos de todos os contextos.
- **Operações do serviço e ações de política.** Cada operação devolve `{ ok: true, value } | { ok: false, error: { code, reason, errors? } }`.

  | Operação | Ação |
  | --- | --- |
  | `published` | `published.read` |
  | `revision` | `revision.read` |
  | `revisions` | `revision.list` |
  | `draft` | `draft.read` |
  | `saveDraft` (`config`, `expectedDraftVersion`, `origin?: "edit" \| "migration"`) | `draft.write` |
  | `applyPreset` | `preset.apply` |
  | `publish` | `publish` |
  | `restore` | `restore` |
  | `compare` | `compare` |

  `relayEvents({ limit })` é **só para a infraestrutura do host** (worker, agendamento, inicialização): não recebe ator, não consulta política e atravessa contextos. Nunca deve ser exposto a sessões de usuário.
- **Relatórios de conflito.**
  - `publication.conflict` traz `{ head, draftVersion }` e, se o ator tiver `revision.read`, `published = diff(revisão esperada → cabeça)`. Fica vazio se a cabeça não mudou e é omitido se `expectedHead` era `null`.
  - `draft.conflict` traz `{ draftVersion }` e, se o ator tiver `draft.read`, `changes = diff(rascunho atual → configuração proposta)`. Em `applyPreset`, a proposta é o preset aplicado ao estado atual (rascunho aberto ou cabeça); em `restore`, a revisão restaurada.
  - Sem a permissão de leitura, o relatório traz só os números.
- **Publicar.** Ordem dos erros:
  1. `publication.unauthorized`;
  2. `publication.conflict` (cabeça ou `draftVersion` diferente; rascunho inexistente conta como `null`);
  3. `draft.not-found` (encerrado);
  4. `publication.unchanged`;
  5. `migration.required` ou `schema.unsupported-version`;
  6. `publication.invalid`;
  7. `publication.conflict` vindo da comparação atômica na porta.

  Depois do commit, a entrega: `deliver` seguido de `markDelivered` → `delivery: "delivered"`; qualquer falha → `"pending"`. A revisão nunca é desfeita.
- **Restaurar.** Ordem dos erros:
  1. `publication.unauthorized`;
  2. `revision.not-found`;
  3. `draft.conflict` (`expectedDraftVersion` diferente do atual);
  4. `draft.exists` (rascunho aberto sem `replace: true`);
  5. `migration.required` ou `schema.unsupported-version`;
  6. `draft.conflict` vindo da porta.

  O conflito vem antes de `draft.exists`, porque uma sessão com dados velhos precisa reler antes de confirmar o descarte. O resultado é um rascunho aberto com o conteúdo de `k`, base na cabeça, origem `restore` e `restoredFrom: k`.
- **Aplicar preset.** Ordem dos erros:
  1. `publication.unauthorized`;
  2. `draft.conflict`;
  3. `draft.not-found` (sem rascunho aberto nem cabeça);
  4. `migration.required` ou `schema.unsupported-version`;
  5. `publication.invalid` (com os erros de preset ou de configuração).

  Parte do rascunho aberto ou, se não houver, da cabeça.
- **Gravar.** Ordem dos erros:
  1. `publication.unauthorized`;
  2. `migration.required` ou `schema.unsupported-version`;
  3. `publication.invalid` (esquema ou contexto);
  4. `draft.conflict`.
- **Comparar.** `from` e `to` aceitam `"draft"`, `"head"` ou um número. Os erros possíveis são `draft.not-found`, `revision.not-found`, `migration.required`, `schema.unsupported-version` e `publication.invalid`. Desde a [spec 004](004-design-follow-ups.md#emendas) (E1), cada lado é conferido contra o manifesto antes de `diffDesign`.
- **Códigos.** `PUBLICATION_ERROR_CODES`:
  - `publication.unauthorized`, `publication.conflict`, `publication.invalid`, `publication.unchanged` e `publication.context-mismatch`;
  - `draft.conflict`, `draft.not-found` e `draft.exists`;
  - `revision.not-found`;
  - `migration.required` e `schema.unsupported-version`.

  Falhas de infraestrutura propagam como exceção, sem resultado parcial nem evento. Mensagens e motivos nunca trazem configuração, organização nem ator.
- **Evento.** `DesignRevisionPublished` é `{ type, organization, surface, revision, previous, restoredFrom, publishedAt }`; `EventKey` é `{ organization, surface, revision }`. O sink deve deduplicar pela chave.

## Compatibilidade com 0.2.0

- **Aditivo.** `./core` ganha `diffDesign`, `applyPreset`, `planMigration`, `applyMigration` e os novos códigos; nascem as entradas `./publication` e `./publication/conformance`.
- **Quebra.** Só o item 3, com nota de migração.
- **Testes.** Amostras da 0.2.0 resolvem igual. O grafo de imports das entradas tem só módulos relativos e `zod`.

## Critérios de aceite

Parte 0:

- [x] **P1** Itens 1, 3, 4, 5, 6, 11 e 12, cada um com o vermelho num commit anterior à correção.
  - Evidência: [lib.test](../tools/release/lib.test.ts), [workflows](../tools/release/workflows.test.ts), [hybrid](../test/hybrid.test.ts) e [manual](../test/manual.test.ts).
- [x] **P2** Itens 7–10 documentados, com testes que fixam o comportamento mantido.
  - Evidência: [kept](../test/kept.test.ts) e [core.md](../docs/core.md).

M2a:

- [x] **C1 · Conflito de publicação (primeiro teste).** Adapter em memória envolvido por uma barreira de promessas, para que as duas chamadas concorrentes leiam o estado antes de qualquer `commitPublication`.
  - **Preparação.** `saveDraft(expected null)` → v1. `publish(null, 1)` → revisão 1; rascunho encerrado, v2, base 1.
  - **Passos:**
    1. A: `saveDraft(2, X)` → v3.
    2. B: `saveDraft(2, Y)` → `draft.conflict` com `draftVersion: 3` e `changes = diff(X → Y)`.
    3. A e B chamam ao mesmo tempo `publish(1, 3)`. Exatamente uma chamada → revisão 2 com X, rascunho encerrado v4 base 2. A outra → `publication.conflict` com `head: 2`, `draftVersion: 4` e `published = diff(rev 1 → rev 2)`.
    4. B: `publish(1, 2)` → `publication.conflict`.
    5. B: `saveDraft(4, Y)` → v5, base 2.
  - **Resultado.** Revisões 1 e 2; exatamente um evento por revisão com `delivery: "delivered"`; nada pendente.
  - Evidência: [publication](../test/publication.test.ts).
- [x] **C2 · Imutabilidade e sequência.** Revisões congeladas; mutar a entrada não altera o snapshot; números sem lacunas; a porta recusa número existente.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C3 · Validação e autorização.**
  - Contraste reprovado ou renderer removido → `publication.invalid` sem escrita nem evento.
  - Cada operação consulta a sua ação. Negar → `unauthorized` sem nenhuma leitura da porta.
  - Revogar a permissão entre gravar e publicar bloqueia a publicação.
  - Sem permissão de leitura, o relatório de conflito traz só os números.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C4 · Rascunho concorrente.** Com a barreira, primeira gravação e gravações com o mesmo `draftVersion`: uma vence, a outra recebe `draft.conflict`. O `draftVersion` é contínuo.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C5 · Restauração.**
  - Conteúdo de `k`, base na cabeça, `restoredFrom`; nenhum evento.
  - Publicar gera `n+1` com `restoredFrom: k`.
  - Rascunho aberto sem `replace` → `draft.exists`; versão velha → `draft.conflict` antes de `draft.exists`.
  - Revisão antiga → `migration.required`.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C6 · Comparação e V1.**
  - Iguais → `[]`; `effective` correto.
  - Contexto diferente → `context.mismatch`.
  - Versões antigas → `migration.required`; mais novas → `schema.unsupported-version`; versão ausente → `pattern.version-mismatch`.
  - `revision`/`revisions` respeitam as suas ações.
  - Evidência: [diff](../test/diff.test.ts) e [publication-service](../test/publication-service.test.ts).
- [x] **C7 · Presets.**
  - Ida e volta preserva perfis e identidade.
  - `preset.invalid` (identidade, código, chave desconhecida), `preset.unknown`, `preset.version-mismatch` e `preset.pattern-version-mismatch`.
  - Identidade incompatível → `identity.incompatible`.
  - O serviço exige `preset.apply`.
  - Evidência: [preset](../test/preset.test.ts).
- [x] **C8 · Migração.**
  - Cadeia fictícia 1.0.0 → 1.1.0 → 2.0.0.
  - Perda sem confirmação → `migration.loss-unconfirmed`; confirmada → sucesso.
  - Original intacto; resultado aceito por `resolveDesign`.
  - Sem caminho → `unavailable`; caminho duplo → `ambiguous`; versão mais nova → `schema.unsupported-version`.
  - Evidência: [migration](../test/migration.test.ts).
- [x] **C9 · Isolamento.** Duas organizações × duas superfícies, com os mesmos IDs, intercaladas: nada se cruza. `published` nunca devolve rascunho. Porta que devolve outro contexto → `publication.context-mismatch`.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C10 · Eventos.** Uma entrega por publicação; nenhuma em falha. Carga sem configuração nem ator. Sink que rejeita → sucesso com `delivery: "pending"`.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C10a · Queda entre confirmação e entrega.**
  - Sink que nunca conclui; a instância é descartada e nasce outra sobre o mesmo repositório.
  - O evento está pendente. `relayEvents` o entrega uma vez e o marca; um segundo relay não entrega nada.
  - Queda entre `deliver` e `markDelivered` → uma única reentrega, com a mesma chave.
  - Pendentes de dois contextos saem cada um com sua chave.
  - Evidência: [publication-service](../test/publication-service.test.ts).
- [x] **C11 · Compatibilidade.** Amostras e exemplo da 0.2.0 inalterados; grafo de imports verificado nas fontes e em `dist/`; o adapter em memória passa a suíte exportada.
  - Evidência: [compat](../test/compat/compat.test.ts) e [conformance](../test/conformance.test.ts).
- [x] **C12 · Manual e MCP.**
  - `docs/publication.md`: portas e atomicidade, ações, ordem dos erros, eventos, aviso de `relayEvents` só para infraestrutura, isolamento, procedimento de atualização e limites.
  - `core.md` com comparação, presets, migração e as Parte 0 documentadas; `design.md` e `releases.md` atualizados.
  - Exemplo `examples/publication.ts` idêntico ao manual e executado.
  - Tabelas de códigos iguais às constantes.
  - 100% dos documentos lidos pelo stdio; links válidos.
  - Evidência: [manual](../test/manual.test.ts), [stdio](../tools/docs-mcp/server.test.ts) e [links](../tools/docs-mcp/links.test.ts).
- [x] **C13 · Distribuição.**
  - Build limpo igual a `dist/` em todo commit que muda `src/`.
  - Changeset `minor` e versão 0.3.0.
  - O ensaio instala por tag, verifica tipos, executa cada exemplo da tag com o seu marcador e confere a contagem de dependências.
  - Evidência: [lib.test](../tools/release/lib.test.ts), [verificação](../tools/release/check.ts), [ensaio](../tools/release/rehearse.ts) e [CI](../.github/workflows/package.yml).

M2b (0.4.0, depois do merge da 0.3.0):

- [x] **C14 · Conformidade.** O adapter PostgreSQL passa a suíte exportada.
  - Evidência: [conformance](../test/postgres/conformance.test.ts).
- [x] **C15 · Concorrência real** (conexões distintas, sem skip).
  - Primeiras publicações e primeiras gravações paralelas.
  - N publicações e gravações contra o mesmo estado.
  - Isolamento sob concorrência.
  - `UPDATE`/`DELETE` em revisão recusado.
  - Rollback sem evento; C10a com a conexão encerrada após o commit; relays concorrentes.
  - Evidência: [concurrency](../test/postgres/concurrency.test.ts).
- [x] **C16 · CI.**
  - Job obrigatório com `postgres:18` por digest; teste de regressão do digest na CI e no script local.
  - `pnpm test:postgres` falha sem banco.
  - O ensaio cobre `./postgres` sem dependência de produção nova.
  - Evidência: [workflows](../tools/release/workflows.test.ts), [CI](../.github/workflows/package.yml), [exemplo](../test/postgres/example.test.ts) e [ensaio](../tools/release/rehearse.ts).

## Contrato implementado

Escolhas feitas dentro das decisões aprovadas durante a implementação:

- O resultado do serviço é `{ ok: true, value }` ou `{ ok: false, error: { code, reason, errors? } }`. `errors` traz os erros de validação, de preset ou de versão.
- Na publicação, se o sink entrega mas `markDelivered` falha, o resultado é `delivery: "pending"`: o evento continua na outbox e será reentregue com a mesma chave. `relayEvents` lê uma página de até `limit` eventos; `pending` conta os eventos dessa página não entregues, não o total. O relay para no primeiro evento que falha, para manter a ordem, e um evento sempre rejeitado trava a fila; o manual recomenda que o sink rejeite só falhas transitórias, com fila de descarte própria, backoff e alerta.
- `publication.context-mismatch` em `publish` pode chegar depois do commit, quando o adapter devolve outro contexto: a revisão fica gravada e o evento pendente, sem entrega. O manual trata isso como defeito do adapter.
- A igualdade de `publication.unchanged`, de `diffDesign` e da suíte de conformidade ignora a ordem das chaves.
- `createDesignPublication` não recebe registro de migrações. O host migra com `planMigration`/`applyMigration` e grava com `saveDraft({ origin: "migration" })`, sem nova porta.
- Em `planMigration`, versão de padrão antiga gera um plano. `schemaVersion` antigo dá `migration.unavailable`, porque não existe conversão de esquema (só há o 1). Os motivos trazem `stored`/`registered`; em `diffDesign`, `before`/`after`.
- `applyPreset` acrescenta as versões registradas que faltam do padrão e das origens Hybrid citadas, para cumprir a correção do item 3.
- As resoluções e os mapas CSS de amostras da 0.2.0 foram gravados a partir da árvore da tag `v0.2.0` ([gravação](../test/compat/record.ts)) e são comparados a cada execução.
- No commit da suíte de conformidade, o teste vermelho foi ajustado: o adapter descuidado do teste herda a comparação atômica do adapter em memória na primeira escrita, então só os casos de versão velha e de isolamento acusam a falha.

### M2b (0.4.0)

- `SqlClient` tem `query(text, values)` e `transaction(run)`; o adapter não importa driver. `postgresSchemaSql(schema?)` devolve DDL idempotente; o nome do esquema é validado como identificador minúsculo.
- Rascunho: primeira escrita com `INSERT … ON CONFLICT DO NOTHING`, as seguintes com `UPDATE … WHERE draft_version = $esperado`. Publicação: uma transação `READ COMMITTED` que trava a linha do rascunho (`FOR UPDATE`), confere cabeça e versão, insere revisão, encerra o rascunho e grava a outbox; violação de chave única vira conflito.
- Revisões imutáveis por gatilho (`UPDATE`, `DELETE`, `TRUNCATE`); outbox com chave estrangeira para a revisão e `delivered_at` gravado uma vez.
- `pnpm test` exclui `test/postgres/**` por configuração; `pnpm test:postgres` usa projeto próprio e falha sem `MORPHIC_TEST_DATABASE_URL`. A imagem é `postgres:18-alpine@sha256:8b91ad9f…`, a mesma dos hosts, na CI e em `tools/postgres/run.ts`.
- O ensaio exige banco e executa o exemplo PostgreSQL da tag com `pg` como dependência de desenvolvimento do consumidor, fora da contagem de dependências de produção.
- Pendências da [issue #4](https://github.com/alfredo-petri/morphic/issues/4) incluídas: perdas comparadas estruturalmente em `applyMigration` (item 1); `limit` inteiro de 1 a 1000 e `before` inteiro positivo em `revisions` (`publication.invalid`) e `relayEvents` (`RangeError`) (item 5); adapter não atômico do teste da suíte com intercalação determinística, sem temporizador (item 7). Itens 2, 3, 4, 6 e 8 seguem abertos.
- Revisão da 0.4.0 (rodada 1): `sameData` exige entrada própria em cada posição de array, porque `every` pulava buracos e uma confirmação esparsa de perdas passava; cursores de `revision`/`revisions` são comparados como `bigint`, porque `integer` recusava inteiros seguros acima de 2147483647 (paridade com a memória testada). Um papel de execução separado precisa de `USAGE` no esquema, verificado por teste. Testes novos: escrita do rascunho e publicação da mesma versão em disputa, nas duas ordens, e ordem da outbox (por contexto segue a revisão; entre contextos, a alocação da sequência, não o commit).
- Revisão da 0.4.0 (rodada 2): número de revisão ou versão de rascunho que não seja inteiro seguro positivo (`1.5`, `NaN`, `1e19`, `0`) nunca casa, com resultado de contrato e sem exceção: `revision`, `restore` e `compare` dão `revision.not-found`, `publish` dá `publication.conflict` e `saveDraft` dá `draft.conflict`, com paridade memória × PostgreSQL testada e caso novo na suíte de conformidade. A restrição de `previous` exige o predecessor a partir da revisão 2; como a 0.4.0 não foi publicada, não há tabela existente a migrar (a DDL usa `CREATE TABLE IF NOT EXISTS` e não altera tabelas já criadas). A espera da corrida mista em `pg_stat_activity` filtra pelo esquema do teste.
- Revisão da 0.4.0 (rodada 3): toda comparação SQL com número vindo do serviço (`revision`, cursor `before`, `draft_version` esperado, revisão de `markDelivered`, `LIMIT`) converte o parâmetro para `bigint`, porque inteiros seguros acima de 2147483647 lançavam `22003` nas colunas `integer`. As gravações de `number`, `previous`, `base` e `restored_from` usam números já validados contra a cabeça ou revisões existentes. Paridade memória × PostgreSQL testada para 2147483648 e `Number.MAX_SAFE_INTEGER`, com caso novo na suíte de conformidade.
- C15 não teve vermelho: o adapter de C14 já cumpria os cenários. Um primeiro desenho do teste gerava rodadas sem mudança (`publication.unchanged`) e foi corrigido com configurações distintas por escritor.

## Plano e tarefas

1. Parte 0: vermelho → correção, item a item.
2. C1 vermelho, pela ausência do serviço.
3. `diffDesign` (C6, parte pura), porque os relatórios de C1 dependem dele.
4. Portas, adapter em memória e serviço mínimo sem comparação atômica: C1 falha na asserção do conflito.
5. Comparação atômica: C1 verde. Primeiro marco: push e PR em rascunho.
6. C2–C5, C9, C10 e C10a; suíte de conformidade.
7. C7 e C8 (presets e migração, regra V1).
8. C11–C13: manual, exemplos, ensaio, Changeset e versão. PR pronto para revisão com CI verde.

## CI, Changesets e versão

- **CI.** Workflows atuais com Actions fixadas por SHA; `release:check` e `release:rehearse` com as novas entradas, exemplos da tag e contagem de dependências.
- **Versão.** Changeset `minor` → 0.3.0. A data entra no `CHANGELOG.md` antes da tag, na promoção.

## Manual (inglês)

- **Novos e atualizados:**
  - `docs/publication.md`, novo, no índice;
  - `core.md`;
  - `design.md`;
  - `releases.md`, com a 0.3.0, a quebra do item 3 e o procedimento de atualização de versões;
  - skill `morphic-docs`.
- **Inalterado:** `mcp.md`, com as mesmas ferramentas.
- **Instalação:** `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.3.0'`.

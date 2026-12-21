# 003 — Publicação de design, presets e compatibilidade de esquema

**Estado: proposta para aprovação de Alfredo (2026-12-20), revisada após a governança. Nada implementado.** Base: `main` em `19dc2dd`, tag `v0.2.0`. As [dúvidas abertas](#dúvidas) precisam de decisão registrada (ID próprio, como D-002) antes do plano e da implementação. Onde um critério depende de uma dúvida, ele aparece por opção. Sem código, instalação, push ou PR até a aprovação.

## Objetivo e limites

Um host deve poder preparar rascunhos por organização e superfície, aplicar presets, migrar configurações antigas de forma explícita, comparar rascunho e revisões e publicar um snapshot imutável contra a revisão-base esperada, sem que duas sessões se sobrescrevam e sem vazamento entre admin e site nem entre organizações. Restaurar uma revisão cria um rascunho.

- **Vigente:**
  - [Constituição](../constitution.md): DDD, portas e adapters, confirmação de mudanças irreversíveis.
  - [Arquitetura](../aicontext/arquitetura.md#invariantes): na publicação, comparação com a revisão-base, validação integral, autorização atual, snapshot imutável e restauração em rascunho.
  - [D-002](002-design-core.md#decisões-aprovadas-d-002):
    - D01: configuração autocontida.
    - D03: versões exatas e migração explícita.
    - D04: contraste insuficiente é rejeitado.
    - D06: pacote único por tag.
    - D07: manifesto de referência.
  - Decisões posteriores registradas na arquitetura: o texto sobre a marca é branco ou preto puro; no Hybrid prevalece a identidade comum.
  - Promoção, conforme o [desenvolvimento](../aicontext/desenvolvimento.md): merge, tag e Release só com autorização do mantenedor, depois de revisão sem bloqueantes e CI verde.
- **Nesta entrega:**
  - Parte 0, com as pendências da [issue #2](https://github.com/alfredo-petri/morphic/issues/2).
  - Presets.
  - Compatibilidade e migração de `schemaVersion` e versões de padrão.
  - Comparação de revisões.
  - Serviço de publicação com portas do host e adapter em memória.
  - Eventos, isolamento, manual e distribuição.
  - Adapter de referência com banco, conforme [Q06](#dúvidas).
- **O núcleo continua sem persistência e sem autenticação.** O host fornece, pelas portas abaixo:
  - contexto confiável e ator;
  - autorização;
  - armazenamento;
  - relógio;
  - entrega de eventos.
- **Fora:**
  - editor visual, prévia e renderers;
  - adapters React, Astro e Tailwind;
  - operações MCP de design (M3);
  - mescla automática (salvo [Q11](#dúvidas) B);
  - cópia entre superfícies ([Q14](#dúvidas));
  - intercâmbio de arquivos DTCG;
  - expurgo de dados.

## Parte 0 — Pendências da 0.2.0

Fonte: [issue #2](https://github.com/alfredo-petri/morphic/issues/2). Em cada correção, a verificação que falha no estado atual vai num commit próprio, antes da correção; isso responde também ao item 2. Mudanças de contrato só entram com decisão.

| # | Pendência | Classificação | Proposta e regressão (o “vermelho”) |
| --- | --- | --- | --- |
| 1 | O ensaio com `--source` usa o exemplo do checkout local | Correção (ferramenta) | Copiar cada `examples/*.ts` da árvore da tag clonada (`git show <tag>:examples/…`). Cada exemplo tem uma verificação própria no ensaio: uma tabela exemplo → marcador esperado na saída, e o exemplo faz as próprias asserções. Vermelho: ensaio contra uma tag de teste cujo exemplo difere do checkout. |
| 2 | O histórico não mostra os testes falhando antes | Correção (processo) | Em toda a M2, commits `test(...)` vermelhos separados dos `fix`/`feat`; a revisão confere a ordem. O histórico publicado não é reescrito. |
| 3 | Origem citada só no perfil Hybrid inativo dispensa `patterns` | **Requisito**: correção já determinada pelo manual (“every pattern used by … a stored profile”) e por D03 (escolhas guardadas também são validadas) | Incluir em `used` as origens referenciadas pelas seções Hybrid. Vermelho: perfil Hybrid inativo com seção `product` e `patterns` sem `product` deve dar `pattern.version-mismatch` com `issue: "missing"`. Configurações aceitas pela 0.2.0 passam a falhar; o tratamento da quebra (versão e nota de migração) está em [Q01](#dúvidas). |
| 4 | “Five production packages” não é conferido | Correção (ferramenta) | O ensaio compara a contagem medida com o número do manual. Vermelho: função de comparação com contagem divergente. |
| 5 | Actions fixadas por tag | Correção (segurança da CI) | Fixar cada `uses:` por SHA de 40 caracteres, com a tag em comentário. Vermelho: teste que recusa `uses:` sem SHA nos workflows. |
| 6 | `## 0.2.0` sem data no `CHANGELOG.md` | Correção (documentação e ferramenta) | Datar como `## 0.2.0 — 2026-12-20`, data da tag anotada `v0.2.0` (2026-12-20T23:03:03−03:00, sobre o commit de 23:01:31−03:00) e do título da Release (publicada às 02:03 UTC de 21/12). A tag não muda. `release:check` aceita o título datado. Em modo promoção (`--source`), `release:rehearse` exige que a tag tenha a seção da própria versão datada (`## X.Y.Z — AAAA-MM-DD`). Vermelho: teste em que toda versão anterior à do `package.json` tem data, mais o teste do ensaio contra uma tag de teste sem data. |
| 7 | `contrast.insufficient` sempre com caminho `["identity","brand"]` | Mudança de contrato | [Q02](#dúvidas). |
| 8 | Todo padrão do manifesto precisa cobrir todos os tipos de seção | Mudança de contrato | [Q03](#dúvidas). |
| 9 | `toCssVariables` ignora campos extras | Mudança de contrato | [Q04](#dúvidas). |
| 10 | Erros de contexto, manifesto e capacidades interrompem a validação da configuração | Mudança de contrato | [Q05](#dúvidas). |
| 11 | `resolveDesign(null)` lança exceção | Correção (documentação, comportamento mantido) | Conforme a 002, só `config` é dado desserializado. Documentar em `core.md` que a entrada vem do host e que forma inválida lança `TypeError`. Vermelho: verificação do manual em `test/manual.test.ts`, que exige essa frase na seção Inputs. O teste de comportamento (`TypeError`) apenas fixa o estado atual e já passa. Devolver erro tipado seria mudança de contrato, não proposta. |
| 12 | `--source=…#v0.2.0` duplica o fragmento | Correção (ferramenta) | Recusar `--source` com fragmento, com mensagem que indica a tag usada (`v<versão>`). Vermelho: teste do parser de argumentos. |

## Linguagem e invariantes do contexto de publicação

Contexto delimitado **Publicação**, separado de Identidade e Composição (002). A chave de isolamento é organização e superfície (`public` ou `admin`), sempre tirada do contexto confiável do host.

| Termo | Definição |
| --- | --- |
| Rascunho | Configuração em edição, com `draftVersion`, revisão-base (`base`), estado (`open` ou `closed`) e origem (`edit`, `preset`, `restore`, `migration`). Quantidade por contexto conforme [Q09](#dúvidas). Nunca é servido ao site. |
| `draftVersion` | Contador otimista contínuo do registro do rascunho: cresce a cada gravação, publicação, restauração e rebase, e nunca reinicia. Encerrar o rascunho na publicação também o incrementa. |
| Encerrado | Estado do rascunho depois de publicado: conteúdo igual à revisão publicada, `base` apontando para ela. A próxima gravação reabre o rascunho com o `draftVersion` atual como esperado. |
| Revisão | Snapshot imutável publicado: contexto, número sequencial (1, 2, …), anterior, configuração validada, `publishedAt`, ator opaco e `restoredFrom` opcional. |
| Cabeça | Revisão publicada mais recente do contexto, ou nenhuma. |
| Publicar | Anexar uma revisão se a cabeça e o `draftVersion` forem os esperados, após autorização atual e validação integral. |
| Conflito | A cabeça ou o rascunho mudou desde a leitura. É sempre explícito, com os números atuais e um relatório de mudanças cuja forma depende de Q09; nunca é resolvido em silêncio. |
| Restaurar | Copiar a configuração de uma revisão para o rascunho, com base na cabeça atual. Não altera revisões. |
| Preset | Conjunto declarativo e versionado de escolhas de composição para uma versão exata de um padrão. Nunca contém identidade. |
| Migração | Conversão explícita de `schemaVersion` ou de versão de padrão, com plano e perdas declaradas. |

Invariantes:

1. **Imutabilidade.** Revisões só são anexadas; nenhuma operação altera ou remove uma revisão. Os valores devolvidos são cópias congeladas.
2. **Sequência.** Por contexto, os números não têm lacunas nem repetição; `previous` é a cabeça anterior.
3. **Sem sobreposição.** As escritas de rascunho e de publicação são comparar-e-gravar atômicos na porta: `draftVersion` esperado e, na publicação, também a cabeça esperada. Uma verificação prévia no serviço não substitui a da porta.
4. **Validação integral.** Só publica configuração aceita por `resolveDesign` com o contexto confiável, as capacidades atuais e o manifesto do host. Contraste reprovado nunca é publicado.
5. **Autorização atual.** Cada operação consulta a política no momento da chamada, com a ação correspondente, antes de ler qualquer dado. Assim, não revela existência a quem não tem permissão.
6. **Isolamento.** Toda leitura e escrita é chaveada pelo contexto confiável. Dado devolvido pela porta com outro contexto é recusado. A leitura publicada nunca devolve rascunho. Eventos levam a chave.
7. **Versões independentes.** `schemaVersion`, versão de padrão, versão de preset, número de revisão e SemVer do pacote nunca se confundem. Publicar tema não gera release.
8. **Migração explícita.** Configuração guardada com versão obsoleta é bloqueada com `migration.required` até uma migração pedida. Perdas exigem confirmação; o original é preservado.
9. **Reversibilidade.** Preset e migração alteram só o perfil do padrão alvo e o rascunho; os demais perfis ficam intactos (D01, D02).

## Restrições resolvidas pelas fontes

Antes eram dúvidas. As alternativas excluídas exigiriam emendar D01, D03 ou R8 e não são propostas.

- **Presets materializados** (antes Q07). O preset vira preferência do perfil, validada como qualquer outra; a configuração continua em `schemaVersion` 1. Referenciar o preset na configuração exigiria emendar D01 e criar `schemaVersion` 2.
- **Cabeça obsoleta após atualizar o manifesto** (antes Q13). Fica bloqueada (`migration.required`). O manual documenta o procedimento: planejar a migração, salvar em rascunho e publicar ao atualizar o manifesto. Registrar várias versões de um padrão exigiria emendar D03.
- **Novos códigos em uniões próprias** (antes Q17). `ErrorCode` e `ERROR_CODES` ficam iguais. Ampliá-los quebraria R8.
- **Migrações de padrão em registro separado do manifesto** (antes Q18). Um campo no manifesto alteraria o esquema validado pela 0.2.0 e quebraria R8.
- **`pattern.version-mismatch` vira `migration.required` para dados guardados.** Em publicar, restaurar, comparar e aplicar preset, uma versão presente e diferente da registrada (ou um `schemaVersion` não suportado) responde `migration.required` com `{ schemaVersion?, patterns: [{ id, stored, registered }] }`. Versão ausente não é migração: continua `pattern.version-mismatch` (`issue: "missing"`) dentro de `publication.invalid`. `resolveDesign` não muda.

## Requisitos

- **R1 Presets.** Aplicar um preset registrado pelo host a uma configuração. Valida os dados do preset (esquema estrito, sem código nem CSS), a versão do preset, a versão exata do padrão, a identidade e as capacidades. Devolve a nova configuração e as mudanças, sem alterar identidade nem outros perfis.
- **R2 Compatibilidade.** Detectar `schemaVersion` e versões de padrão divergentes; planejar uma cadeia de migrações; aplicar sem perdas, ou com perdas confirmadas; validar o resultado; nunca mutar o original.
- **R3 Comparação.** Diferença estrutural determinística entre duas configurações do mesmo contexto e esquema, marcando o que afeta o padrão ativo. Relatório de conflito na forma da opção de Q09.
- **R4 Publicação.** Serviço com portas que lê, salva, aplica preset, publica, restaura e compara, e também rebaseia na opção B de Q09. Resultados tipados e erros estáveis.
- **R5 Concorrência.** Nenhuma escrita perdida em rascunho ou publicação, inclusive na primeira escrita de um contexto. Prova em banco real se houver adapter ([Q06](#dúvidas)).
- **R6 Isolamento.** Entre organizações e entre `admin` e `public`, em dados, erros e eventos.
- **R7 Eventos.** `DesignRevisionPublished` por organização e superfície, sem configuração nem dados pessoais. Publicação não confirmada não gera evento. Sem falhas, cada publicação confirmada é entregue exatamente uma vez. Com falha entre a confirmação e a entrega, vale a garantia da opção escolhida em [Q10](#dúvidas):
  - **A:** pelo menos uma vez, com deduplicação pela chave (organização, superfície, revisão);
  - **B:** no máximo uma vez, com perda possível.
- **R8 Compatibilidade com 0.2.0.** `./core` e `./css` mantêm assinaturas, esquema 1, manifesto 1.0.0, nomes CSS e `ERROR_CODES`. Exceções: a correção do item 3 e o que for decidido em Q02–Q05.
- **R9 Manual e distribuição.** Manual em inglês, lido integralmente pelo MCP da mesma versão, com exemplos executados e consumo por tag Git.

## Contratos propostos

Nomes de código em inglês. A forma abaixo segue a opção A de Q09 (um rascunho por contexto); as diferenças da opção B vêm em seguida.

### Funções puras em `./core` (aditivas)

```ts
applyPreset(input: PresetInput): PresetResult
// PresetInput: DesignInput & { presets: PresetRegistry; preset: { id: string; version: string }; mode: "merge" | "replace" }
// Preset: { id, version, pattern, patternVersion, activate: boolean, controls?, sections? }  (sem identity)
planMigration(input: { config: unknown; manifest: DesignManifest; migrations: MigrationRegistry }): MigrationPlanResult
applyMigration(plan: MigrationPlan, confirmation?: { losses: readonly MigrationLoss[] }): MigrationResult
diffDesign(before: unknown, after: unknown): DiffResult
// DesignChange: { path, kind: "added" | "removed" | "changed", before?, after?, effective: boolean }
```

- **Presets.**
  - Modos: `merge` preserva as escolhas que o preset não cobre; `replace` substitui o perfil.
  - `activate` define `activePattern`.
  - `patternVersion` deve ser igual à versão registrada do padrão; senão, `preset.pattern-version-mismatch`. A versão pedida do preset deve ser a registrada; senão, `preset.version-mismatch`.
  - O resultado passa por `resolveDesign`, que mantém a ordem da arquitetura: defaults → identidade → escolhas do preset → variantes.
  - A origem dos presets está em [Q08](#dúvidas).
- **Migrações.**
  - Esquema: conversões da própria biblioteca.
  - Padrões: registro declarativo fornecido pelo host, com os passos `renameControl`, `mapControlValue`, `mapVariant`, `dropControl` e `dropSection`. Os dois últimos e os mapeamentos muitos-para-um geram perdas.
  - Versões exatas, cadeia linear; ambiguidade ou ausência de caminho é erro.
  - Hoje só existem `schemaVersion` 1 e padrões 1.0.0: a M2 entrega o mecanismo, testado com registros fictícios.
- **Comparação.**
  - Os dois lados são validados pelo esquema.
  - Contexto diferente → `context.mismatch`; esquema ou versões diferentes → `migration.required`.
  - Ordem estável por caminho.
  - `effective` é verdadeiro para identidade, `activePattern`, versões e o perfil do padrão ativo.

Códigos novos, fora de `ErrorCode`:

- `PresetErrorCode`: `preset.unknown`, `preset.version-mismatch`, `preset.pattern-version-mismatch`, `preset.invalid`.
- `MigrationErrorCode`: `migration.required`, `migration.unavailable`, `migration.ambiguous`, `migration.loss-unconfirmed`.

A validação de configuração reaproveita `DesignError`.

### Entrada `./publication` (opção A de Q09)

```ts
interface DesignRepository {
  head(context: DesignContext): Promise<DesignRevision | null>
  revision(context: DesignContext, number: number): Promise<DesignRevision | null>
  revisions(context: DesignContext, page: { before?: number; limit: number }): Promise<readonly RevisionSummary[]>
  draft(context: DesignContext): Promise<DesignDraft | null>
  // Comparar-e-gravar atômico: grava só se o draftVersion atual for o esperado (null = não existe registro).
  saveDraft(context: DesignContext, draft: DraftData, expected: { draftVersion: number | null }): Promise<WriteResult<DesignDraft>>
  // Atômico: confere cabeça e draftVersion, anexa a revisão, encerra o rascunho (draftVersion + 1, base = nova revisão)
  // e, na opção A de Q10, grava o evento pendente na mesma transação.
  commitPublication(context: DesignContext, commit: {
    expectedHead: number | null
    expectedDraftVersion: number
    revision: NewRevision
    event: DesignRevisionPublished
  }): Promise<WriteResult<DesignRevision>>
  // Só na opção A de Q10. Infraestrutura do host, sem sessão: devolve eventos de todos os contextos, cada um com sua chave.
  pendingEvents(page: { limit: number }): Promise<readonly DesignRevisionPublished[]>
  markDelivered(key: EventKey): Promise<void> // idempotente
}
type EventKey = { readonly organization: string; readonly surface: Surface; readonly revision: number }
type WriteResult<T> = { ok: true; value: T } | { ok: false; conflict: { head: number | null; draftVersion: number | null } }
interface DesignDraft {
  context; config; base: number | null; draftVersion: number; state: "open" | "closed"
  origin: "edit" | "preset" | "restore" | "migration"; restoredFrom: number | null
}

interface PublicationPolicy {
  authorize(request: { action: PublicationAction; context: DesignContext; actor: string }): Promise<{ allowed: boolean }>
}
type PublicationAction =
  | "published.read" | "revision.read" | "revision.list" | "draft.read" | "draft.write"
  | "preset.apply" | "publish" | "restore" | "compare" | "draft.rebase" // draft.rebase só na opção B de Q09
interface Clock { now(): Date }
// Resolver significa entregue; rejeitar deixa o evento pendente (Q10 A) ou o perde (Q10 B).
// Na opção A o sink deve tolerar duplicatas pela EventKey.
interface DesignEventSink { deliver(event: DesignRevisionPublished): Promise<void> }

interface DesignRevisionPublished {
  readonly type: "DesignRevisionPublished"
  readonly organization: string
  readonly surface: Surface
  readonly revision: number
  readonly previous: number | null
  readonly restoredFrom: number | null
  readonly publishedAt: string // ISO 8601 UTC
}

createDesignPublication(ports: { repository; policy; clock; events; manifest; migrations?; presets? }): {
  published(request: { context; actor }): Promise<Result<DesignRevision | null>>             // published.read
  revision(request: { context; actor; number }): Promise<Result<DesignRevision>>              // revision.read
  revisions(request: { context; actor; before?; limit }): Promise<Result<readonly RevisionSummary[]>> // revision.list
  draft(request: { context; actor }): Promise<Result<DesignDraft | null>>                     // draft.read
  saveDraft(request: { context; actor; capabilities; config: unknown; expectedDraftVersion: number | null }): Promise<Result<DesignDraft>> // draft.write
  applyPreset(request: { context; actor; capabilities; preset; mode; expectedDraftVersion: number | null }): Promise<Result<DesignDraft>> // preset.apply
  publish(request: { context; actor; capabilities; expectedHead: number | null; expectedDraftVersion: number }):
    Promise<Result<{ revision: DesignRevision; delivery: "delivered" | "pending" | "failed" }>> // publish
  restore(request: { context; actor; revision: number; expectedDraftVersion: number | null; replace?: true }): Promise<Result<DesignDraft>> // restore
  compare(request: { context; actor; from: "draft" | "head" | number; to: "draft" | "head" | number }): Promise<Result<readonly DesignChange[]>> // compare
  relayEvents(request: { limit: number }): Promise<{ delivered: number; pending: number }>   // só Q10 A; sem ator nem política
}
createInMemoryDesignRepository(): DesignRepository
```

- **Ator.** `actor` é um identificador opaco da sessão do host; só a política o interpreta. A revisão guarda o ator; o evento não ([Q15](#dúvidas)).
- **Atomicidade exigida.** O manual define como contrato: `saveDraft` e `commitPublication` comparam e gravam de forma atômica e linearizável por contexto, inclusive quando ainda não há registro (`null`). Um adapter do host que não garanta isso quebra o invariante 3. A suíte que verifica isso é interna ou exportada conforme [Q21](#dúvidas).
- **Publicar.** Ordem fixa das verificações, e portanto dos erros:
  1. `publication.unauthorized`.
  2. `publication.conflict`, se a cabeça ou o `draftVersion` diferirem dos esperados. Rascunho inexistente conta como `draftVersion: null`.
  3. `draft.not-found`, se o rascunho estiver encerrado.
  4. `publication.unchanged`, se o conteúdo for igual ao da cabeça ([Q12](#dúvidas)).
  5. `migration.required`.
  6. `publication.invalid`, com a lista `DesignError`.
  7. `commitPublication`, cuja comparação atômica ainda pode devolver `publication.conflict`.
  8. Entrega do evento.

  Falha na entrega não desfaz nem invalida a publicação: o resultado é sucesso com `delivery` diferente de `delivered`.
- **Relatório de conflito na opção A de Q09:**
  - `publication.conflict` traz `{ head, draftVersion, published }`, em que `published = diffDesign(revisão esperada → cabeça)` mostra o que foi publicado desde a leitura. Fica vazio se a cabeça não mudou e omitido se `expectedHead` era `null`.
  - `draft.conflict` traz `{ draftVersion, changes }`, em que `changes = diffDesign(rascunho atual → configuração enviada)` mostra o que a gravação sobrescreveria.
  - Não há três vias nem rebase: a base de um rascunho único sempre é a cabeça quando ele é gravado, e a cabeça só avança ao publicar esse rascunho. Para resolver, a sessão relê o rascunho e grava com o `draftVersion` atual.
- **Restaurar.** A revisão `k` vai para o rascunho com base na cabeça atual, origem `restore` e `restoredFrom: k`, comparando com `expectedDraftVersion`. Se o rascunho estiver aberto, exige também `replace: true`, a confirmação de descarte; sem ela, `draft.exists`. Revisão obsoleta → `migration.required`; o host migra e salva explicitamente.
- **Aplicar preset.** Parte do rascunho aberto ou, se encerrado ou ausente, da cabeça. Sem nenhum dos dois → `draft.not-found`.
- **Gravar rascunho.** Valida esquema e contexto; publicar valida tudo ([Q16](#dúvidas)).
- **Erros** (`PublicationErrorCode`):
  - `publication.unauthorized` e `publication.conflict`;
  - `draft.conflict`, `draft.not-found` e `draft.exists`;
  - `revision.not-found`;
  - `publication.invalid` e `publication.unchanged`;
  - `publication.context-mismatch`, quando a porta devolve outro contexto;
  - os códigos de migração e de preset.

  Falhas de infraestrutura das portas propagam como exceção, sem resultado parcial nem evento.
- **Instrumentação.** Resultados e códigos são o ponto de medição do host. Não há coletor no núcleo, e as mensagens de erro não trazem configuração, organização nem ator.

### Diferenças na opção B de Q09 (vários rascunhos)

- Cada rascunho tem `draftId`, dono opaco, base e `draftVersion` próprios. A porta ganha `drafts(context)` e `discardDraft`, e `draft`, `saveDraft` e `commitPublication` recebem `draftId`. Publicar encerra só aquele rascunho.
- A cabeça avança quando qualquer rascunho é publicado; os outros mantêm a base antiga. O relatório de `publication.conflict` passa a ter três vias: `theirs = diff(base → cabeça)`, `ours = diff(base → rascunho)` e os caminhos sobrepostos.
- `rebase({ context, actor, draftId, expectedHead, expectedDraftVersion })` (ação `draft.rebase`) move a base para a cabeça vista no relatório e mantém o conteúdo (Q11 A); na opção B de Q11, mescla quando não há caminhos sobrepostos.

### Entrega de eventos (opções de Q10)

- **A (outbox).**
  - `commitPublication` grava o evento como pendente na mesma transação.
  - Depois da confirmação, `publish` tenta `deliver`. Se resolver, chama `markDelivered` (`delivery: "delivered"`); se rejeitar, o evento fica pendente (`"pending"`).
  - Quem drena a outbox é o host, ao chamar `relayEvents` (worker, agendamento ou inicialização). O relay lê `pendingEvents` em ordem de publicação, entrega cada evento e o marca.
  - Uma queda entre `deliver` e `markDelivered` reentrega o mesmo evento; o sink deduplica pela `EventKey`.
  - O relay é infraestrutura, não atende sessões, e por isso não passa por política nem ator. A chave de cada evento mantém o isolamento.
- **B (entrega direta).**
  - Sem outbox: `pendingEvents`, `markDelivered`, `relayEvents` e o campo `event` de `commitPublication` saem do contrato.
  - `publish` tenta `deliver` uma vez. Rejeição ou queda antes da entrega perde o evento (`delivery: "failed"` quando o processo sobrevive).
  - Para recuperar, o host compara a cabeça com o último evento recebido.

### Adapter de banco (se aprovado em [Q06](#dúvidas))

- **Entrada e cliente.** `./postgres` com `createPostgresDesignRepository(client: SqlClient)`. `SqlClient` é uma interface mínima (`query` e `transaction`) que o host implementa com o próprio driver, sem dependência de produção nova.
- **Esquema.** SQL versionado no pacote e aplicado pelo host:
  - revisões com chave primária (organização, superfície, número) e gatilho que recusa `UPDATE` e `DELETE`;
  - cabeça e rascunho por contexto, com comparar-e-gravar por `UPDATE … WHERE draft_version = $esperado` e, na primeira escrita, `INSERT` protegido pela chave única, para que dois inserts simultâneos não passem ambos;
  - na opção A de Q10, outbox na mesma transação, com chave (organização, superfície, revisão), `delivered_at` nulo enquanto pendente e índice parcial para `pendingEvents`; `markDelivered` preenche `delivered_at` uma só vez.
- **Testes.** Os testes com banco ficam em script próprio, `pnpm test:postgres`, que falha (sem pular) se faltar `MORPHIC_TEST_DATABASE_URL`. `pnpm test` não os inclui por seleção de projeto, não por skip. Localmente, o banco sobe com `docker --context rootless`; na CI, como contêiner de serviço de um job obrigatório. A imagem é fixada por digest e `pg` entra só como dependência de desenvolvimento.

## Compatibilidade com 0.2.0

- **Aditivo.** `./core` ganha `applyPreset`, `planMigration`, `applyMigration` e `diffDesign`; nasce a entrada `./publication` (e `./postgres`, se aprovado). Ficam iguais: `resolveDesign`, `toCssVariables`, `applyCssVariables`, `referenceManifest`, `ERROR_CODES`, `schemaVersion` 1, padrões 1.0.0 e variáveis CSS.
- **Quebra determinada.** O item 3 da Parte 0 passa a recusar configurações antes aceitas. Versão e nota conforme [Q01](#dúvidas). Q02–Q05 só mudam algo se decididos.
- **Teste de compatibilidade.** Com amostras da 0.2.0: `examples/reversible.ts` e os fixtures atuais resolvem com o mesmo resultado.
- **Grafo de imports.** `./core`, `./css` e `./publication` importam só módulos relativos e `zod`. Web APIs globais são permitidas; `node:` não.

## Critérios de aceite

Parte 0:

- [ ] **P1** Itens 1, 3, 4, 5, 6, 11 e 12, cada um com o vermelho da tabela num commit anterior à correção.
- [ ] **P2** Q02–Q05 decididos e aplicados conforme a decisão, com nota de migração quando o contrato mudar.

M2a (contratos, domínio, memória):

- [ ] **C1 · Conflito de publicação (primeiro teste), adapter em memória.**
  - **Intercalação.** O teste embrulha o repositório com uma barreira de promessas: as duas chamadas concorrentes leem cabeça e rascunho antes de qualquer `commitPublication`. A disputa só pode ser decidida pela comparação atômica da porta.
  - **Preparação.** `saveDraft(expected null)` → v1, aberto, base `null`. `publish(expectedHead null, 1)` → revisão 1; rascunho encerrado, v2, base 1.
  - **Opção A de Q09:**
    1. A: `saveDraft(expected 2, X)` → v3, aberto.
    2. B: `saveDraft(expected 2, Y)` → `draft.conflict` com `draftVersion: 3` e `changes = diff(X → Y)`, sem escrita.
    3. A e B chamam ao mesmo tempo `publish(expectedHead 1, expectedDraftVersion 3)`. Exatamente uma chamada → revisão 2 com X; rascunho encerrado, v4, base 2. A outra → `publication.conflict` com `head: 2`, `draftVersion: 4` e `published = diff(rev 1 → rev 2)`.
    4. B com dados velhos: `publish(1, 2)` → `publication.conflict` (passo 2 da ordem de verificações, antes de `draft.not-found`).
    5. B: `saveDraft(expected 4, Y)` → v5, aberto, base 2.
  - **Opção B de Q09.** Rascunhos dA e dB, ambos com base 1:
    1. A e B publicam ao mesmo tempo com `expectedHead 1`. Exatamente um → revisão 2. O outro → `publication.conflict` com `head: 2` e três vias (`theirs`, `ours`, sobreposição).
    2. O perdedor faz `rebase(expectedHead 2)` e publica → revisão 3.
  - **Ambas as opções.** Revisões 1 e 2 (e 3 em B) sem lacunas; nenhuma escrita do perdedor; sem falha de entrega, exatamente um evento por revisão, com `delivery: "delivered"`, e na opção A de Q10 nenhum pendente.
- [ ] **C2 · Imutabilidade e sequência.** Revisões devolvidas congeladas. Mutar a entrada depois de publicar não altera o snapshot. Números 1, 2, 3 sem lacunas. Nenhuma API altera ou remove revisão. A porta recusa anexar um número existente.
- [ ] **C3 · Validação e autorização atuais.**
  - Rascunho com contraste reprovado, ou renderer removido das capacidades → `publication.invalid` com os códigos de `resolveDesign`, sem escrita nem evento.
  - Para cada operação, a política recebe a ação da tabela de contratos. Política que nega → `publication.unauthorized` antes de qualquer leitura da porta.
  - Revogar a permissão entre salvar e publicar bloqueia a publicação.
- [ ] **C4 · Rascunho concorrente.** Com a barreira de promessas:
  - Duas gravações com o mesmo `draftVersion`: uma vence; a outra → `draft.conflict`. Vale também para a primeira gravação (`null`).
  - `draftVersion` contínuo depois de publicar, restaurar e aplicar preset.
  - Opção B de Q09: `rebase` exige a cabeça vista.
- [ ] **C5 · Restauração.**
  - Restaurar `k` produz rascunho com a configuração de `k`, base na cabeça, origem `restore` e `restoredFrom: k`. Cabeça e revisões intactas; nenhum evento.
  - Publicar gera `n+1` com `restoredFrom: k`.
  - Com rascunho aberto e sem `replace` → `draft.exists`.
  - Revisão obsoleta → `migration.required`.
- [ ] **C6 · Comparação e conversão de versão.**
  - Configurações iguais → lista vazia. Mudanças ordenadas, com `effective` correto (preferência suspensa = `false`).
  - Contexto diferente → `context.mismatch`.
  - Versões diferentes → `migration.required`, tanto em `diffDesign` quanto nas operações do serviço; versão ausente continua `pattern.version-mismatch`.
  - Relatório de conflito conforme a opção de Q09.
  - `revision`/`revisions` respeitam `revision.read`/`revision.list`.
- [ ] **C7 · Presets.**
  - Aplicar um preset Product com bento e voltar a Editorial recupera a largura de leitura personalizada; identidade e demais perfis ficam iguais aos originais.
  - Preset com identidade, código ou chave desconhecida → `preset.invalid`.
  - Versão do preset divergente → `preset.version-mismatch`; `patternVersion` divergente → `preset.pattern-version-mismatch`.
  - Preset que exige identidade incompatível → `identity.incompatible`, sem alterar a marca.
  - A operação do serviço exige `preset.apply`.
- [ ] **C8 · Migração.**
  - Cadeia fictícia 1.0.0 → 1.1.0 → 2.0.0 aplicada sem perdas.
  - Passo com perda sem confirmação → `migration.loss-unconfirmed`; com a lista exata de perdas → sucesso.
  - Original intacto; resultado aceito por `resolveDesign`.
  - Sem caminho → `migration.unavailable`; `schemaVersion` desconhecido em `resolveDesign` continua `schema.unsupported-version`.
- [ ] **C9 · Isolamento.** Duas organizações × duas superfícies, com os mesmos IDs, intercaladas:
  - leituras, rascunhos, revisões, números e eventos nunca se cruzam;
  - `published` nunca devolve rascunho;
  - porta que devolve outro contexto → `publication.context-mismatch`;
  - erros não revelam dados de outro contexto.
- [ ] **C10 · Eventos.** Sem falhas, uma entrega por publicação confirmada; nenhuma em conflito, invalidez ou negação. Carga sem configuração, ator ou texto livre. Sink que rejeita não desfaz a revisão, e `publish` devolve sucesso com `delivery` diferente de `delivered`.
- [ ] **C10a · Queda entre confirmação e entrega** (memória aqui; PostgreSQL em C15). Simular com um sink que nunca conclui, descartar a instância do serviço depois que `commitPublication` confirma e criar outra instância sobre o mesmo repositório.
  - **Opção A de Q10:**
    - A revisão existe e o evento está em `pendingEvents`.
    - `relayEvents` o entrega exatamente uma vez e o marca; um segundo relay não entrega nada.
    - Queda simulada entre `deliver` e `markDelivered`: uma única reentrega, com a mesma `EventKey`.
    - Pendentes de dois contextos saem cada um com sua chave.
  - **Opção B de Q10:** a revisão existe e nenhum evento é entregue nem recuperável pelo contrato; o manual documenta a perda.
- [ ] **C11 · Compatibilidade.** Amostras e exemplo da 0.2.0 inalterados. `./core` e `./css` iguais, salvo o item 3 e as decisões P2. Grafo de imports verificado nas fontes e em `dist/`.
- [ ] **C12 · Manual e MCP.**
  - `docs/publication.md` em inglês, com portas e a atomicidade exigida, ações de política, fluxo e ordem dos erros, eventos, isolamento, concorrência, procedimento de atualização de versões e limites.
  - `core.md` com presets, migração, comparação e o `TypeError` de entrada inválida; `design.md` e `releases.md` atualizados.
  - `examples/publication.ts` idêntico ao manual e executado.
  - Tabelas de códigos iguais às constantes.
  - 100% de `docs/**/*.md` lido pelo cliente stdio real; links e âncoras válidos; ferramentas MCP inalteradas.
- [ ] **C13 · Distribuição.**
  - Build limpo igual a `dist/`; versão e nota via Changesets.
  - O ensaio instala por tag, verifica tipos e executa cada exemplo da própria tag com a sua verificação; a contagem de dependências confere com o manual.
  - Em modo promoção, a seção da versão no `CHANGELOG.md` da tag tem data.

M2b (se Q06 = A ou C):

- [ ] **C14 · Conformidade.** O adapter PostgreSQL passa a mesma suíte do adapter em memória.
- [ ] **C15 · Concorrência real** (conexões distintas, sem skip).
  - N primeiras publicações paralelas de um contexto sem cabeça (`expectedHead null`) e N primeiras gravações paralelas sem rascunho (`expectedDraftVersion null`): exatamente uma vence em cada caso.
  - N publicações paralelas contra a mesma cabeça: uma vence, as demais recebem conflito, números sem lacunas. O mesmo para gravações de rascunho.
  - Isolamento mantido sob concorrência; `UPDATE`/`DELETE` em revisão recusado pelo banco.
  - Na opção A de Q10:
    - rollback não deixa evento;
    - C10a repetido, com a conexão encerrada logo após o commit e o relay em outra conexão;
    - dois relays concorrentes não marcam o mesmo evento duas vezes, e cada pendente é entregue ao menos uma vez.
- [ ] **C16 · CI e ensaio.**
  - Job obrigatório com PostgreSQL de serviço.
  - Teste de regressão: a imagem, na CI e no script local, deve estar fixada com o mesmo `@sha256:` de 64 hexadecimais, e falha com tag sem digest.
  - `pnpm test:postgres` falha sem banco.
  - O ensaio de consumo cobre `./postgres` sem dependência de produção nova.

## Plano e tarefas

1. **Parte 0.** Para cada correção: vermelho da tabela → correção → refatoração, em commits separados.
2. **C1 primeiro.** Escrever `test/publication.test.ts` com o cenário de C1 na opção decidida de Q09, a barreira de promessas e o adapter em memória. Observar a falha pela ausência de `createDesignPublication`. Depois criar tipos e portas e ver falhar pela asserção do conflito. Por fim, implementar o mínimo.
3. **Domínio puro.** `diffDesign` (C6) → `applyPreset` (C7) → `planMigration`/`applyMigration` (C8), cada um com teste vermelho antes.
4. **Serviço.** C2–C5, C9, C10 e C10a sobre o adapter em memória. Extrair a suíte de conformidade da porta ([Q21](#dúvidas)).
5. **Documentação e distribuição.** C11–C13: manual, exemplos, tabelas, `paths` e alias do Vitest para `./publication`, `check.ts` e `rehearse.ts` com as novas entradas e a verificação por exemplo, Changeset.
6. **M2b.** Esquema SQL, `SqlClient`, adapter, `test:postgres`, conformidade, concorrência real e job de CI (C14–C16).

## CI, Changesets e versão

- **CI.** Além do atual:
  - Actions fixadas por SHA (item 5);
  - novas entradas em `release:check` e `release:rehearse`;
  - exemplos da tag com verificação própria;
  - data do `CHANGELOG` na promoção;
  - na M2b, job obrigatório com PostgreSQL por digest.
- **Changesets.** Um `minor` por entrega, com nota em inglês. A data da versão entra no `CHANGELOG.md` antes da tag, como manda o [desenvolvimento](../aicontext/desenvolvimento.md).
- **Versão.** Conforme [Q19](#dúvidas). A promoção exige autorização do mantenedor, revisão sem bloqueantes e CI verde, e repete o ensaio na tag real.

## Manual (inglês)

- **`docs/publication.md`:** novo, cadastrado em `docs/INDEX.md`.
- **`core.md`:** presets, migração, comparação e `TypeError`.
- **`design.md`:** sequência de integração com publicação.
- **`releases.md`:** novidades da versão, quebra do item 3 com a migração (acrescentar a versão da origem em `patterns`) e procedimento de atualização de versões de padrão.
- **`mcp.md`:** sem novas ferramentas; as operações de design ficam na M3.
- **Instalação:** `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#vX.Y.Z'`, nunca por branch.
- **Skill:** `morphic-docs` passa a citar `publication`.

## Divisão proposta

- **M2a:** Parte 0, presets, migração, comparação, serviço de publicação, portas, adapter em memória, eventos, isolamento, manual e distribuição (P1, P2, C1–C13).
- **M2b:** adapter PostgreSQL de referência, concorrência real e CI com banco (C14–C16).

## Dúvidas

Cada linha pede decisão de Alfredo; a recomendação não está aprovada. Q07, Q13, Q17 e Q18 viraram [restrições](#restrições-resolvidas-pelas-fontes).

| ID | Questão | Opções | Impacto | Recomendação |
| --- | --- | --- | --- | --- |
| Q01 | Tratamento da quebra da correção do item 3 | A: release `minor` (0.x) com nota de migração mandando acrescentar a versão da origem em `patterns`. B: o mesmo, mais um auxiliar que lista as versões ausentes | Ambas recusam configurações aceitas pela 0.2.0; B acrescenta API | A |
| Q02 | Item 7: caminho de `contrast.insufficient` | A: manter `["identity","brand"]` e documentar que `reason` identifica o par. B: caminho por par | B muda caminhos publicados | A |
| Q03 | Item 8: cobertura de seções por todo padrão do manifesto | A: manter e documentar. B: exigir só dos padrões usados | B aceita manifestos parciais, mas adia erros para a troca ou a publicação | A |
| Q04 | Item 9: objetos não estritos em `toCssVariables` | A: manter a tolerância e documentar. B: esquema estrito | B quebra hosts que anexam campos à resolução | A |
| Q05 | Item 10: interromper após erros de contexto, manifesto e capacidades | A: manter e documentar. B: coletar todos | B muda listas de erros publicadas | A |
| Q06 | Adapter de referência | A: M2a com contratos, memória e suíte; M2b com PostgreSQL via `SqlClient`. B: só contratos e memória. C: tudo numa entrega | B não prova concorrência real. C aumenta o risco e a revisão | A |
| Q08 | Origem dos presets | A: só registro do host. B: também presets de referência na biblioteca, como D07 | B exige definir conteúdo e versão dos presets | A |
| Q09 | Rascunhos | A: um por contexto, com `draftVersion` contínuo. B: vários por sessão, com `draftId` | Em A, conflito = recarregar e regravar (relatório de duas vias); sem três vias nem rebase, e Q11 perde o objeto. B traz três vias, rebase e Q11, mais ciclo de vida, listagem e descarte; passar de A para B depois muda a assinatura da porta | A |
| Q10 | Entrega de eventos | A: outbox no commit, tentativa imediata e relay do host; pelo menos uma vez, com deduplicação pela chave. B: só entrega direta; no máximo uma vez | A acrescenta duas operações à porta, uma tabela e deduplicação no sink. B perde o evento em queda entre commit e entrega | A |
| Q11 | Resolução de conflito (só se Q09 = B) | A: sem mescla automática; três vias e `rebase` explícito. B: mescla automática quando não há caminhos sobrepostos | B esconde decisões do usuário | A |
| Q12 | Publicar conteúdo igual ao da cabeça | A: `publication.unchanged`. B: permitir | B gera revisões e eventos vazios | A |
| Q14 | Cópia entre superfícies (admin → public) | A: fora da M2. B: cópia explícita para rascunho, com autorização nos dois contextos | B abre um caminho de vazamento a testar | A |
| Q15 | Auditoria | A: a revisão guarda o ator opaco; o evento não. B: sem ator | B tira a auditoria do snapshot | A |
| Q16 | Validação ao gravar rascunho | A: esquema e contexto; integral só ao publicar. B: integral sempre | B impede estados intermediários | A |
| Q19 | Versões | A: M2a → 0.3.0 com a Parte 0; M2b → 0.4.0. B: Parte 0 em 0.2.1 sem o item 3, que vai para 0.3.0 por ser quebra. C: uma única 0.3.0 | B soma uma release e divide a Parte 0. C atrasa a M2a até o banco | A |
| Q20 | Imagem do PostgreSQL | A: `postgres:18`, fixada por digest. B: a versão usada pelos hosts | Só M2b | A, confirmando a versão de Portfolio e Scriptum |
| Q21 | Suíte de conformidade da porta | A: exportar `./publication/conformance`, sem framework de teste, devolvendo um relatório para adapters do host. B: manter interna em `test/` e só documentar a atomicidade | A acrescenta uma entrada pública versionada. B deixa adapters do host sem verificação executável | A |

# 003 — Publicação de design, presets e compatibilidade de esquema

**Estado: proposta para aprovação de Alfredo (2026-12-20). Nada implementado.** Base: `main` em `19dc2dd`, tag `v0.2.0`. As dúvidas Q01–Q20 precisam de decisão registrada (ID próprio, como D-002) antes do plano e da implementação. Sem código, instalação, push ou PR até lá.

## Objetivo e limites

Um host deve poder preparar um rascunho por organização e superfície, aplicar presets, migrar configurações antigas de forma explícita, comparar o rascunho com a revisão publicada e publicar um snapshot imutável contra a revisão-base esperada, sem que duas sessões se sobrescrevam e sem vazamento entre admin e site nem entre organizações. Restaurar uma revisão cria um rascunho.

- **Vigente:** [constituição](../constitution.md) (DDD, portas e adapters, confirmação de mudanças irreversíveis), [arquitetura](../aicontext/arquitetura.md#invariantes) (publicação: comparação com a revisão-base, validação integral, autorização atual, snapshot imutável, restauração em rascunho), [D-002](002-design-core.md#decisões-aprovadas-d-002) (D01 configuração autocontida, D03 versões exatas e migração explícita, D06 pacote único por tag, D07 manifesto de referência), D-007 (texto sobre a marca branco ou `#000000`), D-008 (no Hybrid prevalece a identidade comum) e D-009 (merge commit, tag e Release após revisão sem bloqueantes e CI verde).
- **Nesta entrega:** Parte 0 (pendências da [issue #2](https://github.com/alfredo-petri/morphic/issues/2)), presets, compatibilidade e migração de `schemaVersion` e versões de padrão, comparação de revisões, serviço de publicação com portas do host, adapter em memória, eventos, isolamento, manual e distribuição. Adapter de referência com banco conforme [Q06](#dúvidas).
- **O núcleo continua sem persistência e sem autenticação.** O host fornece contexto confiável, ator, autorização, armazenamento, relógio e entrega de eventos pelas portas abaixo.
- **Fora:** editor visual, prévia, renderers, adapters React, Astro e Tailwind, operações MCP de design (M3), mescla automática de rascunhos, cópia entre superfícies ([Q14](#dúvidas)), intercâmbio de arquivos DTCG e expurgo de dados.

## Parte 0 — Pendências da 0.2.0

Fonte: [issue #2](https://github.com/alfredo-petri/morphic/issues/2). Cada correção começa por um teste ou verificação que falha no estado atual, em commit próprio antes da correção, o que também responde ao item 2. As mudanças de contrato não entram sem decisão.

| # | Pendência | Classificação | Proposta e regressão |
| --- | --- | --- | --- |
| 1 | Ensaio com `--source` usa o exemplo do checkout local | Correção (ferramenta) | Ler `examples/*.ts` da árvore da tag clonada (`git show <tag>:examples/…`). Regressão: ensaio contra uma tag de teste cujo exemplo difere do checkout falha se usar o local. |
| 2 | Histórico não mostra os testes falhando antes | Correção (processo) | Commits `test(...)` vermelhos separados dos `fix`/`feat` em toda a M2; a revisão confere a ordem. Sem reescrever histórico publicado. |
| 3 | Origem citada só no perfil Hybrid inativo dispensa `patterns` | Correção do contrato documentado, com impacto | O manual exige a versão de todo padrão usado por um perfil guardado; D03 exige validar escolhas guardadas. Incluir as origens referenciadas pelas seções Hybrid em `used`. Regressão: perfil Hybrid inativo com seção `product` e `patterns` sem `product` → `pattern.version-mismatch` com `issue: "missing"`. Configurações aceitas pela 0.2.0 passam a falhar: confirmar em [Q01](#dúvidas). |
| 4 | “Five production packages” não é conferido | Correção (ferramenta) | O ensaio compara a contagem medida com o número do manual e falha se divergir. Regressão: teste da função de comparação com contagem diferente. |
| 5 | Actions fixadas por tag | Correção (segurança da CI) | Fixar `uses:` por SHA de 40 caracteres com a tag em comentário. Regressão: teste que recusa `uses:` sem SHA nos workflows. |
| 6 | `## 0.2.0` sem data no `CHANGELOG.md` | Correção (documentação) | Datar como `## 0.2.0 — 2026-12-20`, data da tag (`2026-12-20T23:01:31-03:00`) e do título da Release (publicada às 02:03 UTC de 21/12). A tag não muda. Regressão: toda seção de versão anterior à do `package.json` tem data `AAAA-MM-DD`; `release:check` continua aceitando o título com data. |
| 7 | `contrast.insufficient` sempre com caminho `["identity","brand"]` | Mudança de contrato | [Q02](#dúvidas). |
| 8 | Todo padrão do manifesto precisa cobrir todos os tipos de seção | Mudança de contrato | [Q03](#dúvidas). |
| 9 | `toCssVariables` ignora campos extras | Mudança de contrato | [Q04](#dúvidas). |
| 10 | Erros de contexto, manifesto e capacidades interrompem a validação da configuração | Mudança de contrato | [Q05](#dúvidas). |
| 11 | `resolveDesign(null)` lança exceção | Correção (documentação, sem mudar comportamento) | Conforme a 002: só `config` é dado desserializado. Documentar que a entrada é do host e que forma inválida lança `TypeError`. Regressão: teste fixando o `TypeError`. Devolver erro tipado seria mudança de contrato, não proposta. |
| 12 | `--source=…#v0.2.0` duplica o fragmento | Correção (ferramenta) | Recusar `--source` com fragmento, com mensagem que indica a tag usada (`v<versão>`). Regressão: teste do parser de argumentos. |

## Linguagem e invariantes do contexto de publicação

Contexto delimitado **Publicação**, separado de Identidade e Composição (002). Chave de isolamento: organização e superfície (`public` ou `admin`), sempre do contexto confiável do host.

| Termo | Definição |
| --- | --- |
| Rascunho | Configuração em edição de um contexto, com `draftVersion` (contador otimista), revisão-base (`base`) e origem (`edit`, `preset`, `restore`, `migration`). Um por contexto ([Q09](#dúvidas)). Nunca é servido ao site. |
| Revisão | Snapshot imutável de uma configuração publicada: contexto, número sequencial por contexto (1, 2, …), anterior, configuração validada, `publishedAt`, ator opaco e `restoredFrom` opcional. |
| Cabeça | Revisão publicada mais recente do contexto, ou nenhuma. |
| Publicar | Anexar uma revisão se a cabeça for a esperada e o rascunho estiver na versão esperada, após autorização atual e validação integral. |
| Conflito | A cabeça ou o rascunho mudou desde a leitura. Explícito, com os números atuais e os conjuntos de mudanças; nunca resolvido em silêncio. |
| Restaurar | Criar um rascunho com a configuração de uma revisão antiga, com base na cabeça atual. Não altera revisões. |
| Preset | Conjunto declarativo e versionado de escolhas de composição para um padrão. Nunca contém identidade. |
| Migração | Conversão explícita de `schemaVersion` ou versão de padrão, com plano e perdas declaradas. |

Invariantes:

1. **Imutabilidade.** Revisões só são anexadas; nenhuma operação altera ou remove uma revisão. Os valores devolvidos são cópias congeladas.
2. **Sequência.** Por contexto, números sem lacunas nem repetição; `previous` é a cabeça anterior.
3. **Sem sobreposição.** Publicar exige cabeça igual à esperada e `draftVersion` igual ao esperado, verificados atomicamente na porta. Salvar rascunho exige o `draftVersion` esperado.
4. **Validação integral.** Só publica configuração aceita por `resolveDesign` com o contexto confiável, as capacidades atuais e o manifesto do host. Contraste reprovado nunca é publicado (D04, D-007).
5. **Autorização atual.** Cada operação consulta a política no momento da chamada, antes de ler dados, para não revelar existência a quem não tem permissão.
6. **Isolamento.** Toda leitura e escrita é chaveada pelo contexto confiável; dado devolvido pela porta com outro contexto é recusado. Leitura publicada nunca devolve rascunho. Eventos levam a chave.
7. **Versões independentes.** `schemaVersion`, versão de padrão, versão de preset, número de revisão e SemVer do pacote nunca se confundem. Publicar tema não gera release.
8. **Migração explícita.** Configuração ou revisão obsoleta é bloqueada (`migration.required`) até migração pedida; perdas exigem confirmação; o original é preservado.
9. **Reversibilidade.** Preset e migração alteram só o perfil do padrão alvo e o rascunho; demais perfis ficam intactos (D01, D02).

## Requisitos

- **R1 Presets.** Aplicar um preset registrado pelo host a uma configuração: valida dados do preset (esquema estrito, sem código nem CSS), versão exata do padrão, identidade compatível e capacidades; devolve nova configuração e mudanças, sem alterar identidade nem outros perfis.
- **R2 Compatibilidade.** Detectar `schemaVersion` e versões de padrão divergentes; planejar uma cadeia de migrações; aplicar sem perdas, ou com perdas confirmadas; validar o resultado; nunca mutar o original.
- **R3 Comparação.** Diferença estrutural determinística entre duas configurações do mesmo contexto e esquema, marcando o que afeta o padrão ativo; relatório de conflito em três vias (base → cabeça, base → rascunho, caminhos sobrepostos).
- **R4 Publicação.** Serviço com portas que salva rascunho, publica, restaura, rebaseia e compara, com resultados tipados e erros estáveis.
- **R5 Concorrência.** Nenhuma escrita perdida em rascunho ou publicação, com prova em banco real se houver adapter ([Q06](#dúvidas)).
- **R6 Isolamento.** Entre organizações e entre `admin` e `public`, em dados, erros e eventos.
- **R7 Eventos.** `DesignRevisionPublished` por organização e superfície, exatamente uma vez por publicação confirmada, sem configuração nem dados pessoais.
- **R8 Compatibilidade com 0.2.0.** `./core` e `./css` mantêm assinaturas, esquema 1, manifesto 1.0.0, nomes CSS e `ERROR_CODES`, salvo decisões da Parte 0.
- **R9 Manual e distribuição.** Manual em inglês lido integralmente pelo MCP da mesma versão, exemplos executados e consumo por tag Git.

## Contratos propostos

Nomes de código em inglês. Formas finais dependem das dúvidas citadas.

### Funções puras em `./core` (aditivas)

```ts
applyPreset(input: PresetInput): PresetResult
// PresetInput: DesignInput & { presets: PresetRegistry; preset: { id: string; version: string }; mode: "merge" | "replace" }
// Preset: { id, version, pattern, activate: boolean, controls?, sections? }  — sem identity
planMigration(input: { config: unknown; manifest: DesignManifest; migrations: MigrationRegistry }): MigrationPlanResult
applyMigration(plan: MigrationPlan, confirmation?: { losses: readonly MigrationLoss[] }): MigrationResult
diffDesign(before: unknown, after: unknown): DiffResult
// DesignChange: { path, kind: "added" | "removed" | "changed", before?, after?, effective: boolean }
```

- **Presets ([Q07](#dúvidas), [Q08](#dúvidas)).** Materializados no perfil do padrão (`merge` preserva escolhas não cobertas; `replace` substitui o perfil). `activate` define `activePattern`. O resultado passa por `resolveDesign`. A ordem de resolução da arquitetura (defaults → identidade → preset → variantes) é mantida porque o preset vira preferência do perfil, validada como qualquer outra.
- **Migrações ([Q13](#dúvidas), [Q18](#dúvidas)).** Esquema: conversões da própria biblioteca. Padrões: registro declarativo fornecido pelo host, separado do manifesto, com passos `renameControl`, `mapControlValue`, `mapVariant`, `dropControl` e `dropSection`; os dois últimos e mapeamentos muitos-para-um geram perdas. Versões exatas, cadeia linear; ambiguidade ou ausência de caminho é erro. Hoje só existem `schemaVersion` 1 e padrões 1.0.0: a M2 entrega o mecanismo, testado com registros fictícios.
- **Comparação.** Ambos os lados validados pelo esquema; contexto diferente → `context.mismatch`; esquema ou versões de padrão diferentes → `migration.required`. Ordem estável por caminho. `effective` é verdadeiro para identidade, `activePattern`, versões e o perfil do padrão ativo.

Novos códigos ficam em uniões próprias (`PresetErrorCode`, `MigrationErrorCode`), sem ampliar `ErrorCode` de `resolveDesign` ([Q17](#dúvidas)): `preset.unknown`, `preset.version-mismatch`, `preset.invalid`, `migration.required`, `migration.unavailable`, `migration.ambiguous`, `migration.loss-unconfirmed`. Validação de configuração reaproveita `DesignError`.

### Entrada `./publication`

```ts
interface DesignRepository {
  head(context: DesignContext): Promise<DesignRevision | null>
  revision(context: DesignContext, number: number): Promise<DesignRevision | null>
  revisions(context: DesignContext, page: { before?: number; limit: number }): Promise<readonly RevisionSummary[]>
  draft(context: DesignContext): Promise<DesignDraft | null>
  saveDraft(context: DesignContext, draft: DraftData, expected: { draftVersion: number | null }): Promise<WriteResult<DesignDraft>>
  // Atômico: confere cabeça e draftVersion, anexa a revisão, encerra o rascunho e registra o evento.
  commitPublication(context: DesignContext, commit: {
    expectedHead: number | null
    expectedDraftVersion: number
    revision: NewRevision
    event: DesignRevisionPublished
  }): Promise<WriteResult<DesignRevision>>
}
type WriteResult<T> = { ok: true; value: T } | { ok: false; conflict: { head: number | null; draftVersion: number | null } }

interface PublicationPolicy {
  authorize(request: { action: PublicationAction; context: DesignContext; actor: string }): Promise<{ allowed: boolean }>
}
type PublicationAction = "published.read" | "draft.read" | "draft.write" | "publish" | "restore" | "compare"
interface Clock { now(): Date }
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
  published(request: { context; actor }): Promise<Result<DesignRevision | null>>
  draft(request: { context; actor }): Promise<Result<DesignDraft | null>>
  saveDraft(request: { context; actor; capabilities; config: unknown; expectedDraftVersion: number | null }): Promise<Result<DesignDraft>>
  applyPreset(request: { context; actor; capabilities; preset; mode; expectedDraftVersion }): Promise<Result<DesignDraft>>
  publish(request: { context; actor; capabilities; expectedHead: number | null; expectedDraftVersion: number }): Promise<Result<DesignRevision>>
  restore(request: { context; actor; revision: number; replace?: { expectedDraftVersion: number } }): Promise<Result<DesignDraft>>
  rebase(request: { context; actor; expectedHead: number | null; expectedDraftVersion: number }): Promise<Result<DesignDraft>>
  compare(request: { context; actor; from: "draft" | "head" | number; to: "draft" | "head" | number }): Promise<Result<readonly DesignChange[]>>
}
createInMemoryDesignRepository(): DesignRepository
```

- `actor` é um identificador opaco da sessão do host; só a política o interpreta. A revisão guarda o ator; o evento não ([Q15](#dúvidas)).
- **Publicar:** autorizar → ler rascunho e cabeça → conferir `expectedHead` contra a cabeça e a base do rascunho → `resolveDesign` com as capacidades atuais → snapshot congelado → `commitPublication` → `events.deliver` após confirmação ([Q10](#dúvidas)).
- **Restaurar:** revisão `k` → rascunho com a configuração de `k`, base na cabeça atual e origem `restore`; se já houver rascunho, exige `replace.expectedDraftVersion` (confirmação de descarte). Revisão obsoleta → `migration.required`; o host migra e salva explicitamente.
- **Rebasear:** após conflito, mover a base do rascunho para a cabeça atual mantendo o conteúdo; exige `expectedHead` igual à cabeça, ou seja, a cabeça que o usuário viu no relatório de conflito.
- **Rascunho:** salvar valida esquema e contexto; publicar valida tudo ([Q16](#dúvidas)).
- **Erros** (`PublicationErrorCode`): `publication.unauthorized`, `publication.conflict` (com `head`, `draftVersion` e relatório de três vias), `draft.conflict`, `draft.not-found`, `draft.exists`, `revision.not-found`, `publication.invalid` (com a lista `DesignError`), `publication.unchanged` ([Q12](#dúvidas)), `publication.context-mismatch` (porta devolveu outro contexto) e os códigos de migração e preset. Falhas de infraestrutura das portas propagam como exceção, sem resultado parcial nem evento.
- Instrumentação: resultados e códigos são o ponto de medição do host; sem coletor no núcleo e sem configuração, organização ou ator em mensagens de erro.

### Adapter de banco (se aprovado em [Q06](#dúvidas))

Entrada `./postgres` com `createPostgresDesignRepository(client: SqlClient)`, onde `SqlClient` é uma interface mínima (`query` e `transaction`) que o host implementa com seu driver: nenhuma dependência de produção nova. SQL de esquema versionado no pacote, aplicado pelo host. Revisões com chave primária (organização, superfície, número), gatilho que recusa `UPDATE` e `DELETE`, cabeça e rascunho por contexto com bloqueio de linha na publicação e tabela de saída (outbox) gravada na mesma transação. Testes com PostgreSQL real via `docker --context rootless` localmente e contêiner de serviço na CI, `pg` só como dependência de desenvolvimento.

## Compatibilidade com 0.2.0

- Aditivo: `./core` ganha `applyPreset`, `planMigration`, `applyMigration` e `diffDesign`; nova entrada `./publication` (e `./postgres` se aprovado). `resolveDesign`, `toCssVariables`, `applyCssVariables`, `referenceManifest`, `ERROR_CODES`, `schemaVersion` 1, padrões 1.0.0 e variáveis CSS ficam iguais.
- Exceções só por decisão: item 3 da Parte 0 ([Q01](#dúvidas)) e eventuais Q02–Q05.
- Teste de compatibilidade com amostras da 0.2.0: o exemplo `examples/reversible.ts` e os fixtures atuais resolvem com o mesmo resultado.
- Grafo de imports de `./core`, `./css` e `./publication`: só módulos relativos e `zod`; Web APIs globais permitidas (sem `node:`).

## Critérios de aceite

Parte 0:

- [ ] **P1** Itens 1, 3 (se Q01 = A), 4, 5, 6, 11 e 12 com teste ou verificação vermelha em commit anterior à correção.
- [ ] **P2** Q02–Q05 decididos e aplicados conforme a decisão, com nota de migração quando mudar contrato.

M2a (contratos, domínio, memória):

- [ ] **C1 · Conflito de publicação (primeiro teste).** Contexto com cabeça 1. Duas sessões leem a cabeça 1; A salva e publica → revisão 2; B publica com `expectedHead: 1` → `publication.conflict` com `head: 2`, relatório de três vias e nenhuma escrita; a cabeça continua 2 com a configuração de A; exatamente um evento `DesignRevisionPublished` (organização, superfície, 2, anterior 1).
- [ ] **C2 · Imutabilidade e sequência.** Revisões devolvidas congeladas; mutar a entrada depois de publicar não altera o snapshot; números 1, 2, 3 sem lacunas; nenhuma API altera ou remove revisão; conformidade da porta recusa anexar número existente.
- [ ] **C3 · Validação e autorização atuais.** Rascunho com contraste reprovado ou renderer removido das capacidades → `publication.invalid` com códigos de `resolveDesign`, sem escrita nem evento. Política que nega → `publication.unauthorized` antes de qualquer leitura da porta; revogar entre salvar e publicar bloqueia a publicação.
- [ ] **C4 · Rascunho concorrente.** Duas gravações com o mesmo `draftVersion`: a segunda → `draft.conflict`; nenhuma escrita perdida; rebase exige a cabeça vista.
- [ ] **C5 · Restauração.** Restaurar `k` cria rascunho com a configuração de `k`, base na cabeça e origem `restore`; cabeça e revisões intactas; nenhum evento; publicar gera `n+1` com `restoredFrom: k`; rascunho existente só é substituído com `replace.expectedDraftVersion`; revisão obsoleta → `migration.required`.
- [ ] **C6 · Comparação.** Iguais → lista vazia; mudanças ordenadas com `effective` correto (preferência suspensa = `false`); contexto diferente → `context.mismatch`; versões diferentes → `migration.required`; relatório de conflito marca caminhos sobrepostos.
- [ ] **C7 · Presets.** Aplicar preset Product com bento e voltar a Editorial recupera a largura de leitura personalizada; identidade e demais perfis iguais aos originais; preset com identidade, código ou chave desconhecida → `preset.invalid`; versão divergente → `preset.version-mismatch`; preset que exige identidade incompatível → `identity.incompatible`, sem alterar a marca.
- [ ] **C8 · Migração.** Cadeia fictícia 1.0.0 → 1.1.0 → 2.0.0 aplicada sem perdas; passo com perda sem confirmação → `migration.loss-unconfirmed`; com a lista exata de perdas → sucesso; original intacto; resultado aceito por `resolveDesign`; sem caminho → `migration.unavailable`; `schemaVersion` desconhecido continua `schema.unsupported-version`.
- [ ] **C9 · Isolamento.** Duas organizações × duas superfícies com os mesmos IDs, intercaladas: leituras, rascunhos, revisões, números e eventos nunca se cruzam; `published` nunca devolve rascunho; porta que devolve outro contexto → `publication.context-mismatch`; erros não revelam dados de outro contexto.
- [ ] **C10 · Eventos.** Um evento por publicação confirmada, nenhum em conflito, invalidez ou negação; carga sem configuração, ator ou texto livre; falha da entrega não desfaz a revisão e segue a semântica decidida em Q10.
- [ ] **C11 · Compatibilidade.** Amostras e exemplo da 0.2.0 inalterados; contratos de `./core` e `./css` iguais salvo decisões P2; grafo de imports verificado nas fontes e em `dist/`.
- [ ] **C12 · Manual e MCP.** `docs/publication.md` em inglês com portas, fluxo, erros, eventos, isolamento, concorrência e limites; `core.md` com presets, migração e comparação; `design.md` e `releases.md` atualizados; exemplo `examples/publication.ts` idêntico ao manual e executado; tabelas de códigos iguais às constantes; 100% de `docs/**/*.md` lido pelo cliente stdio real; links e âncoras válidos; ferramentas MCP inalteradas.
- [ ] **C13 · Distribuição.** Build limpo igual a `dist/`; versão e nota via Changesets; ensaio instala por tag, verifica tipos e executa os exemplos da própria tag; contagem de dependências confere com o manual.

M2b (se Q06 = A ou C):

- [ ] **C14 · Conformidade.** O adapter PostgreSQL passa a mesma suíte de conformidade do adapter em memória.
- [ ] **C15 · Concorrência real.** N publicações paralelas contra a mesma cabeça em conexões distintas: exatamente uma vence, as demais recebem conflito, números sem lacunas; idem para gravações de rascunho; isolamento mantido sob concorrência; `UPDATE`/`DELETE` em revisão recusado pelo banco; rollback não deixa evento na outbox.
- [ ] **C16 · CI e ensaio.** Job com PostgreSQL de serviço fixado por digest; localmente `docker --context rootless`; ensaio de consumo cobre `./postgres` sem dependência de produção nova.

## Plano e tarefas

1. **Parte 0.** Para cada correção: teste vermelho → correção → refatoração, em commits separados. Datar o `CHANGELOG`. Aplicar Q02–Q05 conforme decisão.
2. **C1 primeiro.** Escrever `test/publication.test.ts` com o cenário de C1 usando o adapter em memória e observar falha pela ausência de `createDesignPublication` (comportamento ausente); depois criar tipos e portas e ver falhar pela asserção do conflito; implementar o mínimo.
3. **Domínio puro.** `diffDesign` (C6) → `applyPreset` (C7) → `planMigration`/`applyMigration` (C8), cada um com teste vermelho antes.
4. **Serviço.** C2–C5, C9 e C10 sobre o adapter em memória; extrair a suíte de conformidade da porta de C2/C4/C9.
5. **Documentação e distribuição.** C11–C13: manual, exemplo, tabelas, `paths` e alias do Vitest para `./publication`, `check.ts` e `rehearse.ts` com as novas entradas, Changeset.
6. **M2b.** Esquema SQL, `SqlClient`, adapter, conformidade, concorrência real e job de CI (C14–C16).

## CI, Changesets e versão

- CI atual mais: Actions fixadas por SHA (item 5), novas entradas em `release:check` e `release:rehearse`, exemplos da tag no ensaio; em M2b, job com PostgreSQL.
- Changesets: um `minor` por entrega, nota em inglês; data da versão adicionada na promoção, como manda o [desenvolvimento](../aicontext/desenvolvimento.md).
- Versão proposta: M2a → `0.3.0`; M2b → `0.4.0` ([Q19](#dúvidas)). Promoção por D-009: merge commit, tag `vX.Y.Z` e Release após revisão sem bloqueantes e CI verde, ensaio repetido na tag real.

## Manual (inglês)

Novo `docs/publication.md` cadastrado em `docs/INDEX.md`; `core.md` (presets, migração, comparação, `TypeError` de entrada inválida); `design.md` (sequência de integração com publicação real); `releases.md` (0.3.0: novidades, mudanças da Parte 0, como migrar e o procedimento de atualização de versões de padrão); `mcp.md` sem novas ferramentas (operações de design na M3). Instalação por `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.3.0'`, nunca por branch. A skill `morphic-docs` passa a citar `publication`.

## Divisão proposta

- **M2a (0.3.0):** Parte 0, presets, migração, comparação, serviço de publicação, portas, adapter em memória, eventos, isolamento, manual e distribuição (P1, P2, C1–C13).
- **M2b (0.4.0):** adapter PostgreSQL de referência, concorrência real e CI com banco (C14–C16).

A Parte 0 pode sair antes como `0.2.1` se Alfredo preferir ([Q19](#dúvidas)).

## Dúvidas

Cada linha pede decisão de Alfredo. A recomendação não está aprovada.

| ID | Questão | Opções | Impacto | Recomendação |
| --- | --- | --- | --- | --- |
| Q01 | Item 3: exigir versão das origens citadas em perfil Hybrid inativo | A: corrigir conforme manual e D03. B: manter e corrigir o manual | A recusa configurações aceitas pela 0.2.0 (nota de migração: acrescentar a versão). B enfraquece D03 | A |
| Q02 | Item 7: caminho de `contrast.insufficient` | A: manter `["identity","brand"]` e documentar que `reason` identifica o par. B: caminho por par (`identity.contrast` para texto/fundo) | B muda caminhos publicados | A |
| Q03 | Item 8: cobertura de seções por todo padrão do manifesto | A: manter e documentar. B: exigir só dos padrões usados (ativo, perfis, origens, presets) | B aceita manifestos parciais, mas adia erros para a troca ou a publicação | A na M2 |
| Q04 | Item 9: objetos não estritos em `toCssVariables` | A: manter tolerância e documentar. B: esquema estrito | B quebra hosts que anexam campos à resolução | A |
| Q05 | Item 10: interromper após erros de contexto, manifesto e capacidades | A: manter e documentar. B: coletar todos | B muda listas de erros publicadas e mistura erros do host com os do usuário | A |
| Q06 | Adapter de referência | A: M2a com contratos, memória e suíte de conformidade; M2b com PostgreSQL via `SqlClient`. B: só contratos e memória. C: tudo numa entrega | B não prova concorrência real. C aumenta risco e revisão | A |
| Q07 | Modelo de preset | A: materializar no perfil (sem mudar o esquema). B: referência ao preset na configuração (`schemaVersion` 2) resolvida em camada própria | B torna revisões dependentes de presets externos e exige migração 1 → 2 | A |
| Q08 | Origem dos presets | A: só registro do host. B: presets de referência na biblioteca, como D07 | B exige decidir conteúdo e versão dos presets | A; B depois |
| Q09 | Rascunhos | A: um por contexto com `draftVersion`. B: vários por ator | B exige ciclo de vida e listagem | A |
| Q10 | Entrega de eventos | A: outbox na mesma transação do `commitPublication` e entrega após confirmação (pelo menos uma vez). B: só entrega após confirmação (no máximo uma vez) | B perde eventos em queda entre commit e entrega | A |
| Q11 | Resolução de conflito | A: sem mescla automática; relatório de três vias e `rebase` explícito. B: mescla automática sem caminhos sobrepostos | B esconde decisões do usuário | A |
| Q12 | Publicar sem mudanças | A: `publication.unchanged`. B: permitir | B gera revisões e eventos vazios | A |
| Q13 | Cabeça com versão obsoleta após atualizar o manifesto | A: bloquear (`migration.required`) e documentar procedimento: migrar e publicar ao atualizar. B: manifesto aceita várias versões por padrão | A pode deixar o site sem resolução se o host atualizar sem migrar. B muda o manifesto e D03 | A |
| Q14 | Cópia entre superfícies (admin → public) | A: fora da M2. B: cópia explícita para rascunho com autorização nos dois contextos | B abre caminho de vazamento a testar | A |
| Q15 | Auditoria | A: revisão guarda ator opaco; evento não. B: sem ator | B tira a auditoria do snapshot | A |
| Q16 | Validação ao salvar rascunho | A: esquema e contexto; integral só ao publicar. B: integral sempre | B impede estados intermediários (por exemplo, densidade compacta antes de desligar efeitos) | A |
| Q17 | Novos códigos de erro | A: uniões separadas por função e entrada. B: ampliar `ErrorCode` e `ERROR_CODES` | B quebra `switch` exaustivos de consumidores | A |
| Q18 | Onde declarar migrações de padrão | A: registro separado do manifesto. B: campo `migrations` no manifesto | B altera o esquema do manifesto | A |
| Q19 | Versões | A: 0.3.0 (M2a) e 0.4.0 (M2b), Parte 0 dentro da M2a. B: Parte 0 como 0.2.1 antes. C: uma única 0.3.0 | B entrega antes a data e a CI, com uma release a mais | A |
| Q20 | Imagem do PostgreSQL nos testes | A: `postgres:18` fixada por digest. B: versão escolhida pelo Alfredo conforme os hosts | Afeta só M2b | A, confirmando a versão usada por Portfolio e Scriptum |

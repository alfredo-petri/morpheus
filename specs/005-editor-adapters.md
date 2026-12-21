# 004 — Editor visual, prévia e adapters React, Astro e Tailwind

**Estado: proposta, aguardando decisão de Alfredo sobre as [questões abertas](#questões-abertas) (Q01–Q18). Nada implementado.** Base: `main` em `e938a52` (v0.4.0). A M2c ([issue #6](https://github.com/alfredo-petri/morphic/issues/6)) corre em paralelo e muda `compare`, o `effective` com Hybrid ativo e `restoredFrom`; a M3 só começa depois do merge da M2c e é rebaseada sobre ela. Mudanças de contrato depois da aprovação exigem nova decisão registrada aqui e na [arquitetura](../aicontext/arquitetura.md#decisões).

## Objetivo e limites

Um host deve poder renderizar a aparência pública com os tokens e variantes resolvidos, sem flash de tema e com movimento reduzido, e oferecer a quem administra um editor visual que altera a identidade e a composição dentro das restrições do manifesto. O editor mostra a página real em larguras de celular, tablet e desktop, nos dois temas e nos idiomas do host. Cada controle do editor tem um comando equivalente no MCP, com as mesmas validações, permissões e confirmações.

- **Vigente:**
  - [Constituição](../constitution.md): o editor e o MCP consomem o mesmo contrato (art. 1); núcleo sem React, Astro, banco ou autenticação (art. 1); interface multilíngue, teclado, contraste AA, movimento reduzido e custo de renderização como requisitos (art. 4); mudanças irreversíveis com confirmação (art. 5).
  - [Arquitetura](../aicontext/arquitetura.md#invariantes): adapters com classes Tailwind estáticas e mapas de variantes; renderers reais na prévia; controles equivalentes por comando do editor e MCP; novas ações sensíveis registradas **desabilitadas** até configuração explícita.
  - [D-002](002-design-core.md#decisões-aprovadas-d-002): D01 (configuração autocontida), D03 (versões exatas), D04 (contraste rejeitado, sem ajuste automático), D05 (o host aplica os mapas no contêiner da superfície; sem seletor fixo), D06 (pacote único por tag).
  - [Spec 003](003-design-publication.md#decisões-aprovadas): rascunho único por contexto, conflito explícito sem três vias, autorização atual por ação, restauração em rascunho, eventos e regra V1.
  - Decisões da M2c registradas na [issue #4](https://github.com/alfredo-petri/morphic/issues/4): `compare` recusa versões mais novas, `effective` com Hybrid ativo conta as origens usadas, `restoredFrom` aponta para a última restauração. O editor exibe esses resultados sem reinterpretá-los.
- **Consumidor de referência, sem acoplamento:** o Portfolio (Astro com ilhas React, Tailwind v4, shadcn/ui e Radix; idiomas `en` e `pt-BR`; tema pessoal por classe `dark` em `<html>` e `localStorage.theme`). Ele orienta os testes de integração, mas nenhum export cita Portfolio, shadcn, Radix, rotas ou mensagens dele. Toda suposição sobre o host vira porta, parâmetro ou receita no manual.
- **Sub-etapas propostas (Q02):**
  - **M3a — adapters de renderização (0.6.0):** folha de estilo com seletores do host, atributos de superfície, tema Tailwind v4, mapas de variantes tipados, runtime React e helpers para Astro. Entrega a aparência pública.
  - **M3b — edição headless e MCP (0.7.0):** opções aplicáveis com motivos de bloqueio, catálogo de comandos, sessão de edição com desfazer e refazer, catálogos `en` e `pt-BR`, ferramentas MCP de design e a skill `morphic-design`.
  - **M3c — editor visual e prévia (0.8.0):** componentes React do editor, prévia real responsiva em iframe, temas, idiomas, teclado, movimento reduzido e paridade UI × MCP de ponta a ponta.
  - As versões supõem que a M2c sai como 0.5.0. Se sair como patch, todas descem uma casa.
- **Fora:**
  - renderers de seção, layouts e textos do host;
  - ordem e visibilidade de seções, logos, ícones e mídia (Q13);
  - novos papéis de cor e ajuste automático de contraste (Q04, D04);
  - transporte HTTP, OAuth e sessões do servidor MCP;
  - presets de referência, intercâmbio DTCG e edição colaborativa em tempo real;
  - pendências 6 e 8 da [issue #4](https://github.com/alfredo-petri/morphic/issues/4) e tudo o que a M2c entrega.

## Linguagem e invariantes

Contextos delimitados novos: **Renderização** (projeção da resolução no host) e **Edição** (intenções de quem edita sobre um rascunho). Identidade, Composição (002) e Publicação (003) não mudam de vocabulário.

| Termo | Definição |
| --- | --- |
| Superfície renderizada | Contêiner do host que recebe as variáveis e os atributos de uma organização e superfície. Nunca herda de outro. |
| Atributos de superfície | Dados `data-morphic-*` derivados da resolução: padrão ativo, valores de controles de escolha e variante por seção. Não carregam identidade nem texto. |
| Mapa de variantes | Associação estática, escrita no código do host, de cada variante de cada tipo de seção a classes. Morphic verifica a cobertura, não o conteúdo. |
| Opções | Projeção, para um rascunho, do que pode ser escolhido agora: valores permitidos, desabilitados com motivo e suspensos. |
| Comando | Intenção nomeada, declarativa e validada (`design.setControl`, `design.publish` …), com esquema de entrada, ação de política e classificação de risco. Executado igual pelo editor e pelo MCP. |
| Sessão de edição | Estado local de quem edita: rascunho de trabalho, histórico de desfazer, `draftVersion` lido, resolução atual e alterações não gravadas. Não é persistida pelo Morphic. |
| Prévia | Renderização real da página do host com o rascunho de trabalho, privada, fora do cache público e da indexação. |
| Ação sensível | Comando com efeito público ou descarte de dados: publicar, restaurar com descarte, migrar com perdas e aplicar preset em modo `replace`. Desabilitada até o host habilitar e sempre confirmada. |

Invariantes:

1. **Núcleo intacto.** `./core`, `./css`, `./publication` e `./postgres` continuam sem React, Astro, DOM, SDK MCP ou sistema de arquivos no grafo de imports. Os novos exports que dependem de framework ficam em entradas próprias.
2. **Mesmo contrato.** Editor e MCP executam o mesmo catálogo de comandos com a mesma sessão, os mesmos esquemas, as mesmas ações de política e os mesmos códigos. Nenhum controle existe só em um deles.
3. **Contexto confiável.** Organização, superfície e ator vêm do host em cada chamada (sessão do editor ou requisição MCP), nunca de argumento de comando, mensagem da prévia ou configuração.
4. **Sem projeção gravada.** O editor grava a configuração com todos os perfis; resoluções, opções e atributos são só para exibição (D01).
5. **Restrições explicadas.** Um valor bloqueado aparece desabilitado com o código e o motivo estruturado do núcleo; nunca é escondido nem corrigido em silêncio. Valores suspensos continuam visíveis como guardados.
6. **Sem CSS livre.** Nenhuma entrada de comando, mensagem da prévia ou opção aceita CSS, classe, seletor ou script. Seletores e classes vêm do código do host, não de dados.
7. **Prévia privada.** A prévia só aceita mensagens da origem configurada, valida toda configuração recebida com o contexto confiável do servidor e responde com `noindex` e sem cache compartilhado.
8. **Ações sensíveis.** Desabilitadas por padrão; quando habilitadas, exigem permissão atual e confirmação explícita ligada ao contexto, ao ator e ao estado lido.
9. **Autoedição do admin.** O editor da superfície `admin` usa a revisão publicada do admin no próprio chrome; o rascunho do admin só aparece na prévia. Um rascunho ruim não pode tornar o editor ilegível.
10. **Custo.** A página pública não carrega editor, MCP, catálogo de mensagens nem Zod de comandos.

## Requisitos

- **R1 Folha de estilo do host.** Gerar texto CSS com as variáveis de `toCssVariables`, sob seletores e condições que o host fornece, para servir o tema certo antes da primeira pintura e o modo reduzido por `prefers-reduced-motion`.
- **R2 Atributos de superfície.** Derivar `data-morphic-*` da resolução para estilizar variantes e controles de escolha com classes estáticas.
- **R3 Tailwind v4.** Tema que expõe os tokens como utilitários (`bg-morphic-brand`, `rounded-morphic`, `font-morphic-heading` …) e mapas de variantes tipados e completos.
- **R4 React.** Contêiner de superfície que aplica e remove variáveis e atributos sem vazar entre superfícies, troca tema e movimento sem recriar a árvore e expõe a variante de cada seção.
- **R5 Astro.** Helpers puros para o frontmatter: estilo da superfície, atributos e folha de estilo, sem exigir o compilador do Astro no pacote.
- **R6 Opções e restrições.** Para cada controle e seção do padrão ativo: valores possíveis, desabilitados com motivo (`constraint.violated`, `variant.unsupported`, `identity.incompatible` …) e suspensos. Para a identidade: contraste medido por tema e par.
- **R7 Comandos.** Catálogo único, com esquemas Zod e JSON Schema exportável, para ler opções, editar identidade, trocar padrão, editar controle e seção (incluindo a origem no Hybrid), restaurar default, desfazer, refazer, aplicar preset, gravar, comparar, publicar, restaurar revisão e migrar.
- **R8 Sessão de edição.** Desfazer e refazer locais, alterações não gravadas, gravação com `expectedDraftVersion`, conflito com as mudanças de `draft.conflict` e releitura explícita.
- **R9 Idiomas.** Interface e mensagens de erro em `en` e `pt-BR`, com tipos que obrigam catálogos completos, números e unidades por `Intl`, e textos substituíveis pelo host.
- **R10 Temas.** Editor e prévia nos temas claro e escuro, independentes entre si e do tema pessoal do site.
- **R11 Prévia real.** Página do host com os renderers reais, nas larguras predefinidas e personalizada, com media queries reais, por idioma e tema, e comparação com a revisão publicada.
- **R12 Teclado e movimento.** Editor operável só por teclado, com ordem lógica, foco visível, atalhos sem conflito, anúncio de validação em região viva e sem armadilha de foco na prévia. Movimento do editor respeita `prefers-reduced-motion`; a prévia simula os dois modos.
- **R13 MCP e skills.** Ferramentas de design registradas num servidor do host, uma por comando, com o contexto vindo do host; ações sensíveis desabilitadas por padrão; skill `morphic-design` descrevendo os mesmos fluxos.
- **R14 Compatibilidade.** `./core`, `./css`, `./publication` e `./postgres` mantêm assinaturas e comportamento; acréscimos são aditivos. `schemaVersion` 1 e manifesto 1.0.0 inalterados.
- **R15 Manual e distribuição.** Manual em inglês para cada entrada nova, lido integralmente pelo MCP da versão, com exemplos executados e consumo por tag em consumidor limpo com React, Astro e Tailwind.

## Contratos propostos

Nomes provisórios; a assinatura final de cada um fica registrada em "Contrato implementado" na sub-etapa.

### Entradas do pacote

| Entrada | Sub-etapa | Dependências de runtime | Conteúdo |
| --- | --- | --- | --- |
| `./css` (ampliada) | M3a | `zod` | `toCssText`, `surfaceAttributes` |
| `./tailwind` | M3a | nenhuma | `defineVariantClasses`, `variantClass` e tipos |
| `./tailwind/theme.css` | M3a | — | `@theme inline` com os tokens como utilitários |
| `./react` | M3a | `react` (peer opcional) | `MorphicSurface`, `useMorphic`, `useSectionVariant` |
| `./astro` | M3a | nenhuma além de `./css` | `surfaceProps`, `surfaceStyleSheet` |
| `./editor` | M3b | `zod` | `designOptions`, `DESIGN_COMMANDS`, `createEditorSession`, `editorMessages`, `formatDesignError`, `EDITOR_ERROR_CODES` |
| `./mcp` | M3b | `@modelcontextprotocol/server` (já dependência) | `registerDesignTools`, `designToolDefinitions` |
| `./preview` | M3c | `zod` | `createPreviewHost`, `connectPreview`, esquema das mensagens |
| `./react/editor` | M3c | `react` (peer opcional) | `DesignEditor`, `PreviewFrame`, controles e slots |

O pacote continua único, privado e distribuído por tag (D06; Q01). `react` entra como `peerDependency` opcional; nenhuma dependência de produção nova. O grafo de imports de cada entrada é verificado como nas anteriores: `./react` não importa `./react/editor`, `./editor`, `./mcp` nem `./preview`.

### Renderização (M3a)

```ts
// ./css
toCssText(sets: CssVariableSets, scope: {
  surface: string                                 // seletor do contêiner, ex.: '[data-morphic-surface="public"]'
  dark: string                                    // condição do tema escuro relativa ao contêiner, ex.: ':where(.dark) &'
  reducedMotion?: "media" | { selector: string }  // padrão: @media (prefers-reduced-motion: reduce)
}): string
surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morphic-${string}`, string>>

// ./tailwind
defineVariantClasses<M extends DesignManifest>(manifest: M, classes: VariantClassMap<M>): VariantClasses
variantClass(classes: VariantClasses, section: ResolvedSection): string

// ./react
<MorphicSurface resolution={…} theme="light" | "dark" | "system" motion="full" | "reduced" | "system" as?="div">…</MorphicSurface>
useMorphic(): { resolution; theme; motion }
useSectionVariant(sectionId: string): ResolvedSection

// ./astro
surfaceProps(resolution, options): { style: string; [data-morphic-*]: string }
surfaceStyleSheet(resolution, scope): string
```

- `toCssText` recusa seletores fora de uma gramática restrita (seletores simples, de atributo, `:where`, `:is`, `&` e combinadores; sem `{`, `}`, `;`, `@`, comentários nem `url(`) com `TypeError`; os valores são os já validados de `toCssVariables`. Emite só blocos sob o seletor da superfície; nada em `:root`. A saída é determinística e cabe em `<style nonce>`.
- `surfaceAttributes` emite `data-morphic-pattern`, `data-morphic-<controle>` para controles de escolha do padrão ativo e nada de identidade. A variante de cada seção vai no elemento da seção, por `useSectionVariant` ou `variantClass`, porque a ordem e a marcação são do host.
- `theme.css` declara `--color-morphic-background|text|brand|on-brand|focus`, `--font-morphic-heading|body`, `--radius-morphic`, `--spacing-morphic-xs…xl` e `--duration-morphic` apontando para as variáveis `--morphic-*`. Não redefine utilitários do Tailwind nem variáveis do shadcn; a ponte com `--primary`, `--ring` etc. é uma receita do manual (Q04).
- `defineVariantClasses` exige, por tipo e em tempo de compilação, uma entrada para cada variante do manifesto e recusa variantes desconhecidas; em execução confere o mesmo contra o manifesto. As classes ficam no código do host, que o scanner do Tailwind já lê, sem `@source` para `node_modules` (Q05).
- `MorphicSurface` aplica os mapas com `applyCssVariables` no próprio elemento, remove o conjunto anterior a cada troca e na desmontagem e não toca `document`. Com `theme="system"` ou `motion="system"` acompanha `matchMedia`. Duas instâncias com superfícies diferentes não compartilham propriedades.
- A M3a não muda `toCssVariables`, nomes `--morphic-*` nem a resolução.

### Edição (M3b)

```ts
// ./editor
designOptions(input: DesignInput): OptionsResult
DESIGN_COMMANDS: readonly CommandDefinition[]   // { name, input: ZodType, action: PublicationAction | null, risk: "read" | "edit" | "sensitive" }
createEditorSession(ports: {
  publication: DesignPublication
  context: DesignContext
  actor: string
  capabilities: HostCapabilities
  manifest: DesignManifest
  presets?: PresetRegistry
  migrations?: MigrationRegistry
  sensitive?: { publish?: boolean; restoreReplace?: boolean; migrationLosses?: boolean; presetReplace?: boolean }
  telemetry?: (event: { command: string; outcome: string; durationMs: number }) => void
}): EditorSession
EditorSession.execute(command: { name: string; input: unknown; confirmation?: Confirmation }): Promise<CommandResult>
EditorSession.state(): EditorState              // { config, resolution | errors, draftVersion, base, dirty, canUndo, canRedo }
EditorSession.subscribe(listener): () => void
editorMessages: { en: EditorMessages; "pt-BR": EditorMessages }
formatDesignError(error, messages, locale): string
```

- **Opções.** Para cada controle do padrão ativo: domínio, valor efetivo, valor guardado e, por valor, `{ allowed: true } | { allowed: false, code, reason }` calculado pelas `constraints` do manifesto contra os demais valores atuais. Por seção: variantes do padrão, as que o renderer não desenha (`variant.unsupported`) e, no Hybrid, as origens possíveis. Identidade: fontes registradas, intervalos e o contraste de cada tema e par. Preferências suspensas listadas por perfil. A função é pura e reaproveita a validação do núcleo; não há segunda implementação das regras.
- **Comandos** (nomes provisórios):

  | Comando | Ação de política | Risco |
  | --- | --- | --- |
  | `design.options`, `design.state` | `draft.read` | read |
  | `design.compare` | `compare` | read |
  | `design.revisions`, `design.revision` | `revision.list`, `revision.read` | read |
  | `design.setIdentity`, `design.setPattern`, `design.setControl`, `design.setSection`, `design.reset` | nenhuma (local) | edit |
  | `design.undo`, `design.redo`, `design.reload` | nenhuma (local; `reload` usa `draft.read`) | edit |
  | `design.save` | `draft.write` | edit |
  | `design.applyPreset` (`merge`) | `preset.apply` | edit |
  | `design.applyPreset` (`replace`), `design.restore` (`replace`), `design.migrate` (com perdas), `design.publish` | a da operação | sensitive |

  Comandos locais validam o esquema e o contexto (Q16 da 003) e recalculam a resolução; erros de resolução não impedem a edição, mas impedem publicar. `design.save` usa `saveDraft` com o `draftVersion` lido; em `draft.conflict` a sessão guarda as mudanças do relatório e só relê com `design.reload`, que descarta o trabalho local depois de confirmação.
- **Confirmação.** Comando sensível sem `confirmation` devolve `editor.confirmation-required` com um resumo (`{ command, draftVersion, head, changes | losses }`) e um token opaco ligado a contexto, ator, comando, entrada e estado lido, com validade curta. Repetir com o token executa; estado diferente → `editor.confirmation-stale` (Q12). Desabilitado pelo host → `editor.action-disabled`, sem consultar a porta.
- **Códigos novos.** `EDITOR_ERROR_CODES`: `editor.invalid-command`, `editor.action-disabled`, `editor.confirmation-required`, `editor.confirmation-stale`, `editor.nothing-to-undo`, `editor.nothing-to-redo`, `editor.unsaved-changes`. Os demais reaproveitam `ERROR_CODES`, `PRESET_ERROR_CODES`, `MIGRATION_ERROR_CODES` e `PUBLICATION_ERROR_CODES`, que não mudam.
- **Mensagens.** O tipo de `editorMessages.en` define as chaves; `pt-BR` precisa satisfazê-lo. Há uma mensagem por código de todas as uniões, por controle e variante do manifesto de referência, e para os rótulos do editor. Manifestos do host trazem rótulos próprios por parâmetro. Mensagens nunca interpolam texto livre da entrada.

### MCP e skill (M3b)

```ts
// ./mcp
registerDesignTools(server: McpServer, options: {
  session: (request: { authInfo?: unknown; sessionId?: string }) => Promise<EditorSession | null>
}): void
designToolDefinitions(): readonly { name: string; description: string; inputSchema: JsonSchema; annotations: ToolAnnotations }[]
```

- Uma ferramenta por comando (`design_set_control` …), com o JSON Schema gerado do mesmo esquema Zod e anotações MCP (`readOnlyHint`, `destructiveHint`, `idempotentHint`) derivadas do risco.
- O host decide transporte, autenticação e qual `EditorSession` atende cada requisição; sem sessão → erro de autorização, sem leitura. Nenhuma ferramenta aceita organização, superfície ou ator.
- Ferramentas sensíveis desabilitadas não são listadas. Habilitadas, seguem o fluxo de confirmação em dois passos.
- Resultados estruturados (`structuredContent`) com os mesmos `CommandResult`; o texto traz a mensagem localizada no idioma pedido (`en` padrão).
- Skill `morphic-design` em `.agents/skills/morphic-design/SKILL.md`: fluxos de descobrir opções, editar, comparar, gravar, resolver conflito e publicar com confirmação. Servida pelo `registerDesignTools` pela extensão Skills e legível no checkout. O leitor documental continua só com `morphic-docs`.

### Prévia e editor visual (M3c)

```ts
// ./preview
createPreviewHost(frame: { postMessage; origin: string }, options): PreviewHost   // lado do editor
connectPreview(options: { editorOrigin: string; apply: (update: PreviewUpdate) => void }): () => void // lado da página
// ./react/editor
<DesignEditor session={…} locale="en" | "pt-BR" messages?={…} preview={{ url: (q: { locale, theme }) => string, origin }} components?={…} />
<PreviewFrame … widths={[360, 768, 1280]} />
```

- **Protocolo.** Mensagens versionadas e validadas por Zod nos dois lados: `ready`, `update` (`{ resolution | config, theme, motion }`), `navigate` e `error`. Origem conferida dos dois lados; mensagens de outra origem são ignoradas e contadas na telemetria.
- **Prévia real (Q07).** O iframe abre a rota de prévia do host por idioma. Mudanças de identidade e controles de intervalo viajam por `update` e são aplicadas como variáveis, sem recarregar. Mudanças de padrão, variante ou controle de escolha navegam o iframe com `POST` da configuração de trabalho para a rota do host, que valida com `resolveDesign` e o contexto da sessão e renderiza com os renderers reais. A rota responde com `X-Robots-Tag: noindex`, `Cache-Control: private, no-store` e `frame-ancestors` restrito.
- **Larguras.** 360, 768 e 1280 px por padrão e uma personalizada; o iframe tem a largura real, então as media queries do host valem. Altura rolável dentro do iframe.
- **Temas e movimento.** A prévia recebe tema e movimento escolhidos no editor, independentes do tema do admin; o host informa como aplicá-los na página (classe, atributo) pelo `apply`.
- **Comparação.** Alternar a prévia entre trabalho e publicado e listar as mudanças `effective` de `compare`, como a M2c as define.
- **Componentes.** Elementos HTML nativos acessíveis (`fieldset`, `legend`, `input type=range`, grupos de rádio, `select`, `dialog`) sem dependência de UI. O host pode substituir primitivas por slots tipados (botão, diálogo, grupo de rádio, seletor), por exemplo com shadcn; o editor mantém rótulos, descrições, estados e foco (Q09).
- **Teclado.** Ordem: barra de ações → identidade → padrão → controles → seções → prévia. Grupos de rádio com setas, sliders com setas, `PageUp`/`PageDown`, `Home`/`End`. Atalhos `Ctrl`/`Cmd`+`Z` e `Shift`+`Ctrl`/`Cmd`+`Z` só fora de campos de texto. Valor desabilitado continua focável, com o motivo em `aria-describedby`. Resultado de validação anunciado em `aria-live="polite"`; conflito e erros de publicação em `role="alert"`. O iframe tem título e um atalho documentado para devolver o foco ao editor.
- **Movimento.** Transições do editor só sob `prefers-reduced-motion: no-preference`; nenhuma animação essencial.

## Plano TDD

Cada sub-etapa segue o processo da 003: commit `test(...)` vermelho antes do `feat`/`fix`, primeiro marco com push e PR em rascunho, Changeset e versão no fim.

### M3a

1. **Primeiro teste (vermelho pela ausência de `toCssText`):** duas superfícies (`public`, `admin`) de duas organizações, tema escuro por classe e movimento por media query; o CSS gerado contém só blocos sob o seletor de cada superfície, nenhum `:root`, e as cores de cada bloco são as de `toCssVariables`. Seletor com `{` ou `@` → `TypeError`.
2. `surfaceAttributes`: controles de escolha do padrão ativo; nada de identidade; Editorial → Product → Editorial devolve os mesmos atributos.
3. `defineVariantClasses`: teste de tipos (`expectTypeOf`, `@ts-expect-error`) para variante faltante ou desconhecida; recusa em execução com manifesto do host.
4. `theme.css`: compilar com Tailwind v4 numa fixture e conferir que `bg-morphic-brand` resolve para `var(--morphic-color-brand)`.
5. `MorphicSurface` com Testing Library e Happy DOM: aplica, troca e remove variáveis; desmontagem limpa; duas superfícies isoladas; `system` acompanha `matchMedia`.
6. `./astro`: helpers em Node e uma página da fixture renderizada pela Container API do Astro.
7. Playwright na fixture (Astro + ilhas React + Tailwind v4): sem flash do tema escuro com `localStorage` antes da pintura, modo reduzido emulado, `axe` sem violações AA nos dois temas e nos dois idiomas.
8. Grafo de imports, orçamento de tamanho, manual, exemplo, Changeset 0.6.0.

### M3b

1. **Primeiro teste (vermelho pela ausência de `designOptions`):** perfil Product com `density: compact`; `previewEffects: on` aparece desabilitado com `constraint.violated` e o motivo do manifesto; `bento` sem renderer aparece com `variant.unsupported`; a preferência editorial de largura aparece como suspensa.
2. Sessão: editar → desfazer → refazer com configuração idêntica; gravar; conflito com mudanças e releitura confirmada.
3. Comandos e confirmação: sensível desabilitado, exigindo confirmação, token velho e token de outro ator.
4. Paridade: a mesma sequência pela sessão e por um cliente MCP real (transporte em memória do SDK) produz o mesmo rascunho, os mesmos códigos e as mesmas consultas à política.
5. Isolamento: duas organizações e duas superfícies com os mesmos IDs, por sessão e por MCP.
6. Catálogos: tipos de `pt-BR`; uma mensagem para cada código de todas as uniões; nenhuma interpolação de entrada.
7. Skill: cada comando citado; leitura pela extensão Skills.
8. Manual, exemplo, Changeset 0.7.0.

### M3c

1. **Primeiro teste (vermelho pela ausência de `DesignEditor`):** só com teclado, trocar Editorial → Product, escolher bento, voltar a Editorial e ver bento como suspenso e a largura de leitura restaurada; desfazer até o estado inicial.
2. Protocolo da prévia: origem errada ignorada; mensagem fora do esquema recusada.
3. Playwright: larguras reais (media query muda de layout entre 768 e 1280), troca de tema e de idioma, identidade aplicada sem recarregar, variante aplicada por `POST` e validada no servidor, foco devolvido ao editor, `axe` sem violações nos dois temas, movimento reduzido emulado.
4. Paridade de ponta a ponta: a mesma edição pela UI e pelo MCP chega ao mesmo rascunho e à mesma prévia.
5. Manual, exemplo, Changeset 0.8.0.

## Critérios de aceite

M3a (0.6.0):

- [ ] **C1 · Folha de estilo do host.** Duas organizações × duas superfícies, temas e movimento sob seletores do host; nada global; cores iguais às de `toCssVariables`; seletores fora da gramática recusados.
- [ ] **C2 · Atributos e variantes.** Atributos só de controles de escolha do padrão ativo; ida e volta entre padrões sem perda; mapa de variantes incompleto falha na checagem de tipos e em execução.
- [ ] **C3 · Tailwind v4.** Utilitários `*-morphic-*` resolvem para as variáveis na fixture; o pacote não redefine utilitários nem variáveis do host; receita de ponte com shadcn no manual, executada na fixture.
- [ ] **C4 · React.** Aplicação, troca e remoção isoladas por superfície; desmontagem limpa; tema e movimento `system` acompanham a mídia.
- [ ] **C5 · Astro.** Helpers e página da fixture pela Container API; sem flash do tema escuro nem do modo reduzido no Playwright.
- [ ] **C6 · Acessibilidade da página pública.** `axe` sem violações WCAG 2.2 AA na fixture, nos dois temas e nos dois idiomas; `--morphic-duration: 0ms` sob movimento reduzido.
- [ ] **C7 · Isolamento e custo.** Grafo de imports por entrada (fontes e `dist/`); `./react` sem editor, MCP ou prévia; orçamento de `./css` + `./react` + `./tailwind` medido no ensaio (proposta: até 6 kB min+gzip sem React).

M3b (0.7.0):

- [ ] **C8 · Opções.** Desabilitados com código e motivo do núcleo, suspensos visíveis, contraste por tema e par; resultado igual ao que `resolveDesign` aceita ou recusa para cada valor oferecido.
- [ ] **C9 · Sessão.** Desfazer e refazer exatos; gravação com `draftVersion`; conflito com mudanças; releitura só confirmada; nenhuma projeção gravada.
- [ ] **C10 · Ações sensíveis.** Desabilitadas por padrão e fora da lista MCP; confirmação ligada a contexto, ator, comando, entrada e estado; token velho recusado; política consultada a cada execução.
- [ ] **C11 · Paridade MCP.** Cliente MCP real e sessão produzem o mesmo rascunho, códigos e chamadas de política; nenhuma ferramenta recebe contexto ou ator; isolamento entre organizações e superfícies.
- [ ] **C12 · Idiomas.** `en` e `pt-BR` completos por tipo e por teste; uma mensagem por código de todas as uniões; formatação por `Intl`.
- [ ] **C13 · Skill.** `morphic-design` cita todos os comandos e é servida pela extensão Skills; o leitor documental não muda.

M3c (0.8.0):

- [ ] **C14 · Editor por teclado.** Fluxo do primeiro teste só com teclado; foco visível; motivos de bloqueio anunciados; atalhos sem conflito em campos.
- [ ] **C15 · Prévia real.** Larguras reais com media queries do host; identidade sem recarregar (proposta: até 100 ms entre o comando e a variável aplicada, medido no Playwright); variante por `POST` validado no servidor; origem errada ignorada; cabeçalhos de privacidade conferidos.
- [ ] **C16 · Temas, idiomas e movimento.** Editor e prévia nos dois temas e idiomas, independentes; `axe` sem violações; movimento reduzido no editor e simulado na prévia.
- [ ] **C17 · Paridade de ponta a ponta e autoedição.** A mesma edição pela UI e pelo MCP chega ao mesmo rascunho e prévia; editar a superfície `admin` não altera o chrome do editor antes de publicar.

Todas as sub-etapas:

- [ ] **C18 · Compatibilidade.** Amostras da 0.2.0 e exemplos das versões anteriores inalterados; `ERROR_CODES` e demais uniões existentes iguais; esquema 1 e manifesto 1.0.0.
- [ ] **C19 · Manual e MCP.** Guias novos em inglês no índice; exemplos idênticos ao manual e executados; tabelas de códigos iguais às constantes; 100% lido pelo stdio; links válidos.
- [ ] **C20 · Distribuição.** Build limpo igual a `dist/`; Changeset `minor` por sub-etapa; o ensaio instala por tag num consumidor limpo com React, Astro e Tailwind, verifica tipos, executa os exemplos e confere que nenhuma dependência de produção nova foi instalada.

## Riscos

| Risco | Mitigação |
| --- | --- |
| Conflito com a M2c em `compare`, `effective`, manual e índice | Começar a M3 só depois do merge da M2c; a M3 não altera publicação nem núcleo; rebase antes do primeiro commit de código. |
| Numeração: a M2c criar uma spec 004 | Renumerar esta spec antes do merge; a M2c segue registrada na 003 e nas issues. |
| Ampliar D05 com seletores (`toCssText`) abre caminho para injeção de CSS | Seletores só do código do host, gramática restrita com recusa, valores já validados, teste de entradas hostis. |
| `peerDependency` opcional instalada sem querer (pnpm `auto-install-peers`) e aumento do custo de D06 | Ensaio em consumidor sem React confere que nada novo é instalado; peers marcados como opcionais. |
| `.tsx` não roda pelo `node` nativo, e os scripts do projeto rodam sem bundler | `.tsx` só em `src/react*`, compilado pelo `tsc` (`jsx: react-jsx`); testes pelo Vitest; exemplos executáveis em `.ts` com `createElement` ou pela fixture. |
| Fixture Astro + React + Tailwind traz muitas dependências de desenvolvimento e quebra o Changesets com workspace | Fixture fora do workspace publicado, privada, com lockfile próprio ou ignorada pelo Changesets; avaliar no primeiro marco (Q17). `minimumReleaseAge` de 24 h vale para as novas versões. |
| Divergência entre opções do editor e validação do núcleo | `designOptions` chama a validação do núcleo; teste C8 compara cada valor oferecido com `resolveDesign`. |
| Tokens insuficientes para o shadcn (`card`, `muted`, `border` …) | Receita de ponte com neutros do host (Q04); novos papéis só com decisão e testes de contraste. |
| Prévia com `POST` exige CSRF e sessão no iframe | O protocolo exige token do host na navegação; o manual documenta `SameSite` e `frame-ancestors`. |
| Confirmação em dois passos com token pode ser reaproveitada | Token ligado a contexto, ator, comando, entrada e `draftVersion`/cabeça, validade curta, uso único na sessão. |
| Escopo grande para uma spec | Três sub-etapas independentes, cada uma com versão, PR e revisão próprios. |

## Questões abertas

| ID | Questão | Alternativas | Recomendação |
| --- | --- | --- | --- |
| Q01 | Empacotamento | **A** pacote único com entradas novas e `react` como peer opcional (D06). **B** workspace com pacotes `@alfredo-petri/morphic-react`, `-editor`, `-mcp` e versões próprias | **A**: mantém uma coordenada Git e uma versão; B exige revisar D06, Changesets e o ensaio |
| Q02 | Ordem e versões das sub-etapas | **A** M3a adapters (0.6.0) → M3b edição headless e MCP (0.7.0) → M3c editor e prévia (0.8.0). **B** editor headless e MCP primeiro, adapters depois. **C** uma única entrega 0.6.0 | **A**: a aparência pública do Portfolio vem primeiro e o risco do editor fica isolado; o contrato de comandos (M3b) ainda precede a UI que o consome |
| Q03 | Como servir tema e movimento sem flash no SSR | **A** `toCssText` com seletores e condições do host (amplia D05 sem fixar seletores). **B** só estilo inline de um tema e troca por script (flash). **C** mapa adaptativo com `light-dark()` guiado por `color-scheme`, mais atributo para o movimento | **A**: geral e compatível com a classe `dark` e com `prefers-reduced-motion`; C fica como alternativa futura |
| Q04 | Papéis de cor além de `background`, `text`, `brand`, `onBrand` e `focus` | **A** novos papéis derivados (`surface`, `textMuted`, `border`) com pares de contraste. **B** nenhum papel novo; ponte com neutros do host documentada. **C** papéis opcionais ativados no manifesto | **B** na M3: papéis novos podem reprovar identidades que hoje passam (quebra) e pedem decisão de contraste própria |
| Q05 | Classes das variantes | **A** classes no código do host, com `defineVariantClasses` tipado e atributos `data-morphic-*`. **B** Morphic publica classes de layout por variante e o host adiciona `@source` | **A**: Morphic não conhece a marcação do host e o Tailwind já lê as classes |
| Q06 | Forma do adapter Astro | **A** helpers TypeScript para o frontmatter, sem dependência de Astro, testados por fixture. **B** componentes `.astro` no pacote, com Astro como peer | **A**: sem compilador Astro no build e sem peer novo |
| Q07 | Prévia real | **A** iframe com variáveis ao vivo por mensagem e `POST` da configuração de trabalho para mudanças estruturais, validada no servidor. **B** iframe que só mostra o rascunho gravado (grava a cada mudança). **C** contêiner na própria página com container queries | **A**: renderer real, media queries reais e sem gravar a cada clique; B polui o `draftVersion`; C não reproduz media queries |
| Q08 | Gravação | **A** explícita, com aviso de alterações não gravadas. **B** automática com intervalo | **A**: cada gravação incrementa `draftVersion` e gera conflitos para outras sessões |
| Q09 | Primitivas visuais do editor | **A** HTML nativo acessível com slots para componentes do host. **B** Radix como dependência. **C** só headless, sem componentes | **A**: sem dependência de UI e com opção de usar shadcn no host |
| Q10 | Idiomas do editor | **A** catálogos `en` e `pt-BR` no pacote, tipados e substituíveis. **B** o host fornece todas as mensagens | **A**: cumpre a constituição sem exigir tradução do host; IDs de idioma `en` e `pt-BR` |
| Q11 | Integração MCP | **A** `registerDesignTools` sobre o `McpServer` do host, com sessão por requisição, e `designToolDefinitions` para quem usa outro SDK. **B** só definições e handlers | **A**: o SDK já é dependência de produção e a paridade fica testável com cliente real |
| Q12 | Confirmação de ações sensíveis | **A** dois passos com token ligado ao estado. **B** elicitação MCP. **C** ações sensíveis só no editor | **A**, com B como melhoria quando o cliente suportar; o editor usa o mesmo token por trás do diálogo |
| Q13 | Ordem, visibilidade de seções, logos e ícones | **A** fora da M3, do host; spec futura com `schemaVersion` 2 e migração. **B** entra na M3 com esquema 2 | **A**: muda D01 e o esquema; a M3 já é grande |
| Q14 | Chrome do editor ao editar a superfície `admin` | **A** chrome usa a revisão publicada do admin; rascunho só na prévia. **B** chrome reflete o rascunho | **A** (invariante 9) |
| Q15 | Entrada de cor da marca | **A** sliders OKLCH e campo hex com `fromSrgbHex` aditivo em `./core`. **B** só OKLCH | **A**, na M3b: hex é a forma mais comum de informar uma marca |
| Q16 | Lista de ações sensíveis | **A** publicar, restaurar com descarte, migrar com perdas e preset `replace`. **B** também gravar e preset `merge` | **A**: as demais são reversíveis por desfazer ou restauração |
| Q17 | Fixture de integração | **A** fixture Astro + React + Tailwind v4 no repositório, privada e fora do Changesets, usada por Vitest e Playwright. **B** só Vite + React, sem Astro | **A**: o consumidor real é Astro; B não prova o SSR sem flash |
| Q18 | Orçamentos de custo | **A** 6 kB min+gzip para o runtime público e 100 ms para identidade na prévia, medidos no ensaio e no Playwright. **B** só medir e documentar | **A**, ajustável na revisão do primeiro marco |

## Manual (inglês)

- **Novos:** `docs/rendering.md` (M3a: CSS com seletores, atributos, Tailwind, React e Astro, com a receita shadcn), `docs/editor.md` (M3b: opções, comandos, sessão, idiomas), `docs/design-mcp.md` (M3b: ferramentas, sessão por requisição, ações sensíveis), `docs/preview.md` (M3c).
- **Atualizados:** `INDEX.md`, `core.md` (`fromSrgbHex`, se aprovada), `design.md` (operações MCP deixam de ser planejadas), `releases.md` e `README.md`.
- **Inalterado:** `mcp.md`, `publication.md` e `postgres.md`, salvo referências.
- **Instalação:** `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.6.0'`, e `react` no host quando usar `./react`.

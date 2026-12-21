# 005 — Editor visual, prévia e adapters React, Astro e Tailwind

**Estado: proposta consolidada para revalidação dupla; nada implementado.** Base integrada: `main` em `fb805f5` (v0.5.0), com a [spec 004](004-design-follow-ups.md) vigente (emenda à 003, decisões da issue #4, inclusive D-024 sobre `diffDesign` com `{ manifest }` e `effective` nas origens usadas do Hybrid, e E3/E4). A M2c foi publicada como 0.5.0, então as sub-etapas desta spec ficam em 0.6.0, 0.7.0 e 0.8.0. Decisões já tomadas pela governança (D-024 e D-029, personalização com padrão recomendado) estão incorporadas; as escolhas restantes estão nas [questões abertas](#questões-abertas), cada uma com impacto e recomendação. Mudanças de contrato depois da aprovação exigem nova decisão registrada aqui e na [arquitetura](../aicontext/arquitetura.md#decisões).

## Objetivo e limites

Um host deve renderizar a aparência pública com os tokens e variantes resolvidos, sem flash de tema, com movimento reduzido respeitado e com previsibilidade; e oferecer a quem administra um editor visual que altera identidade e composição dentro das restrições do manifesto. O editor mostra a página real em larguras de celular, tablet e desktop, nos dois temas e nos idiomas do host, compara o rascunho com o publicado pelo `compare` do serviço e permite ajustar aparência, comportamento, prévia, idioma, tema, movimento e histórico dentro de padrões recomendados. Cada controle do editor tem um comando equivalente no MCP, com as mesmas validações, permissões e confirmações.

- **Vigente:**
  - [Constituição](../constitution.md): o editor e o MCP consomem o mesmo contrato (art. 1); núcleo sem React, Astro, banco ou autenticação (art. 1); interface multilíngue, teclado, contraste AA, movimento reduzido e custo de renderização como requisitos (art. 4); mudanças irreversíveis com confirmação (art. 5).
  - [Arquitetura](../aicontext/arquitetura.md#invariantes): adapters com classes Tailwind estáticas e mapas de variantes; renderers reais na prévia; controles equivalentes por comando do editor e MCP; ações sensíveis registradas **desabilitadas** até configuração explícita.
  - [D-002](002-design-core.md#decisões-aprovadas-d-002): D01 (configuração autocontida), D03 (versões exatas), D04 (contraste rejeitado, sem ajuste automático), D05 (mapas aplicados no contêiner da superfície; sem seletor fixo), D06 (pacote único por tag).
  - [Spec 003](003-design-publication.md#decisões-aprovadas): rascunho único por contexto, conflito explícito sem três vias, autorização atual por ação, restauração em rascunho, eventos e regra V1.
  - [Spec 004](004-design-follow-ups.md), vigente na 0.5.0: E1 (`compare` recusa versão mais nova em cada lado contra o manifesto), E2/D-024 (`diffDesign(before, after, { manifest }?)`; com manifesto e Hybrid ativo, `effective` inclui os perfis das origens usadas pelas seções do Hybrid, com o controle do Hybrid prevalecendo quando o ID coincide; o `compare` do serviço sempre passa o manifesto), E3 (`restoredFrom` aponta para a última restauração e sobrevive a edições e presets até publicar) e E4 (guardas de página na porta). O editor exibe o resultado do serviço sem reinterpretá-lo.
  - **D-029:** onde houver dúvida entre alternativas configuráveis de aparência, comportamento, prévia, idioma, tema, movimento ou histórico, oferecer a escolha como personalização com padrão recomendado, respeitando escopo, precedência, validação e testes. Não são preferência: empacotamento, versões, esquema, migração, peers, tipos de servidor e qualquer decisão de segurança.
- **Consumidor de referência, sem acoplamento:** o Portfolio (Astro com ilhas React, Tailwind v4, shadcn/ui e Radix; idiomas `en` e `pt-BR`; tema pessoal por classe `dark` em `<html>` e `localStorage.theme`). Orienta os testes de integração; nenhum export cita Portfolio, shadcn, Radix, rotas ou mensagens dele. Toda suposição sobre o host vira porta, parâmetro ou receita no manual.
- **Sub-etapas propostas:**
  - **M3a — adapters de renderização (0.6.0):** folha de estilo com seletores do host, atributos de superfície, tema Tailwind v4, mapas de variantes tipados, runtime React (incluindo tema `inherit`) e helpers Astro.
  - **M3b — edição headless, preferências e MCP (0.7.0):** opções aplicáveis com motivos, preferências do editor (D-029), catálogo de comandos, sessão de edição com histórico e desfazer, catálogos `en` e `pt-BR`, ferramentas MCP de design, skill `morphic-design` embutida no artefato.
  - **M3c — editor visual e prévia (0.8.0):** componentes React do editor, prévia real responsiva em iframe com protocolo separado, temas, idiomas, teclado, movimento reduzido e paridade UI × MCP de ponta a ponta.
- **Fora:**
  - renderers de seção, layouts e textos do host;
  - ordem e visibilidade de seções, logos, ícones e mídia (Q18);
  - novos papéis de cor e ajuste automático de contraste (Q05, D04);
  - transporte HTTP, OAuth e sessões do servidor MCP;
  - presets de referência, intercâmbio DTCG e edição colaborativa em tempo real;
  - pendências 6 e 8 da [issue #4](https://github.com/alfredo-petri/morphic/issues/4), que continuam abertas.

## Linguagem e invariantes

Contextos delimitados novos: **Renderização** (projeção da resolução no host) e **Edição** (intenções de quem edita sobre um rascunho, mais as preferências da interface). Identidade, Composição (002), Publicação (003) e os seguimentos (004) não mudam de vocabulário.

| Termo | Definição |
| --- | --- |
| Superfície renderizada | Contêiner do host que recebe variáveis e atributos de uma organização e superfície. Nunca herda de outro. |
| Atributos de superfície | Dados `data-morphic-*` derivados da resolução: padrão ativo, `data-morphic-control-<kebab>` para cada controle de escolha do padrão ativo e nada de identidade. |
| Mapa de variantes | Associação estática, escrita no código do host, de cada variante de cada tipo de seção a classes. Morphic verifica a cobertura, não o conteúdo. |
| Opções | Projeção, para um rascunho, do que pode ser escolhido agora: valores permitidos, desabilitados com motivo e suspensos. |
| Comando | Intenção nomeada, declarativa e validada (`design.setControl`, `design.publish` …), com esquema, ação de política e risco. Executado igual pelo editor e pelo MCP. |
| Sessão de edição | Objeto mantido pelo host: configuração de trabalho, histórico de desfazer/refazer, `draftVersion` lido, resolução atual e alterações não gravadas. A chave e o ciclo de vida são do host (Q13). |
| Preferência da interface | Escolha de aparência, comportamento do editor, prévia, idioma, tema, movimento ou histórico, em camadas host → organização → usuário, fora de `DesignConfig` e de `resolveDesign` (D-029). |
| Prévia | Renderização real da página do host com o rascunho de trabalho, privada, fora do cache público e da indexação. |
| Ação sensível | Comando com efeito público ou descarte de dados: publicar, restaurar com `replace`, migrar com perdas e aplicar preset em modo `replace`. Desabilitada até o host habilitar e sempre confirmada. |

Invariantes:

1. **Núcleo e publicação intactos.** `./core`, `./css`, `./publication` e `./postgres` continuam sem React, Astro, DOM, SDK MCP ou sistema de arquivos no grafo de imports. A única adição em `./core` é `fromSrgbHex` (Q20), pura. Entradas que dependem de framework ficam em exports próprios, com lista de imports permitidos por entrada verificada no ensaio.
2. **Mesmo contrato.** Editor e MCP executam o mesmo `DESIGN_COMMANDS`, com os mesmos esquemas, ações, códigos e `EditorSession`. A paridade inclui comandos desabilitados (Q15).
3. **Contexto confiável.** Organização, superfície e ator vêm do host em cada chamada (sessão do editor ou requisição MCP), nunca de argumento de comando, mensagem da prévia ou configuração.
4. **Sem projeção gravada.** O editor grava a configuração com todos os perfis; resoluções, opções e atributos são só para exibição (D01). Preferências da interface não entram em `DesignConfig`.
5. **Restrições explicadas.** Um valor bloqueado aparece desabilitado com o código e o motivo estruturado do núcleo; nunca é escondido nem corrigido em silêncio. Valores suspensos continuam visíveis como guardados. O texto de motivo cumpre 4,5:1 nos dois temas.
6. **Sem CSS livre.** Nenhuma entrada de comando, mensagem da prévia ou opção aceita CSS, classe, seletor ou script. Seletores e classes vêm do código do host, não de dados; a gramática de `toCssText` recusa `<`, `\`, aspas livres, `{`, `}`, `;`, `@` e comentários.
7. **Prévia privada e isolada.** `postMessage` só transmite dados derivados e revalidados no cliente, nunca configuração crua; mudança estrutural vai por `POST` validado no servidor. A prévia não lê nem escreve o `localStorage` do admin. Origem, `event.source` e `targetOrigin` são conferidos; `*` é proibido.
8. **Ações sensíveis.** Desabilitadas por padrão; quando habilitadas, exigem permissão atual e confirmação explícita ligada a contexto, ator, sessão e estado lido.
9. **Autoedição do admin.** O editor da superfície `admin` usa a revisão publicada do admin no próprio chrome; o rascunho do admin só aparece na prévia. Um rascunho ruim não pode tornar o editor ilegível.
10. **Preferências não sobrepõem garantias.** Contraste AA, `prefers-reduced-motion` do sistema, isolamento, autorização e confirmação prevalecem sobre qualquer preferência (D-029). O sistema em movimento reduzido é piso: nenhum escopo escolhe movimento pleno contra ele.
11. **Custo.** A página pública não carrega editor, MCP, catálogo de mensagens, preferências nem Zod de comandos.

## Preferências da interface (D-029)

Toda dúvida configurável vira opção declarativa com padrão recomendado. As preferências ficam em `EditorPreferences` (fora de `DesignConfig`; não mudam `schemaVersion`), com o mesmo formato de dado validado em todas as camadas. O host lê a camada de usuário (por exemplo do `localStorage` do admin, nunca da prévia) e a entrega em `createEditorSession`/`DesignEditor`.

- **Escopos:** `host` (código/configuração do host, o padrão), `organization` (política do host por organização e superfície, pode restringir o que o usuário escolhe, nunca alargar o host em segurança), `user` (preferência de quem edita, guardada pelo host). O host pode limitar quais opções a organização e o usuário podem alterar com `lockedOptions`.
- **Precedência:** garantias (invariante 10 e segurança) → host → organização → usuário. Um valor fora do conjunto permitido pela camada superior é recusado com `editor.preferences-invalid`, apontando a camada e a chave, e a camada inteira cai para a anterior; nunca há fallback silencioso para um valor inseguro.
- **Validação:** `resolveEditorPreferences({ host, organization?, user? })` é puro em `./editor`, feito com Zod estrito; chave desconhecida, tipo errado, valor fora da faixa ou opção travada são erros. Os valores efetivos alimentam os mesmos controles e tokens das entradas existentes, sem segunda implementação (tema e movimento usam `toCssVariables`/`toCssText`; densidade reutiliza os nomes do padrão Product quando o host os expõe).

| Opção | Escopo que escolhe | Valores permitidos | Padrão recomendado | Efeito e validação |
| --- | --- | --- | --- | --- |
| `locale` | host, usuário | idiomas com catálogo completo (`en`, `pt-BR`; host pode registrar outros) | idioma do host (`en`) | Catálogo tipado; idioma sem catálogo → padrão do host |
| `theme` | host, organização, usuário | `light`, `dark`, `system`, `inherit` | `system` | No site e no editor do admin; `inherit` segue a classe `dark` de um ancestral (Q04), sem escrever `localStorage` |
| `motion` | host, organização, usuário | `full`, `reduced`, `system` | `system` | `system` segue a mídia; se o sistema pede redução, o efetivo é `reduced` mesmo com `full` escolhido |
| `editorDensity` | host, organização, usuário | `comfortable`, `compact` | `comfortable` | Espaçamento do editor; não altera a densidade do site |
| `editorPanel` | host, organização, usuário | `start`, `end` | `end` | Lado do painel acima de 1024 px; abaixo vira empilhado |
| `previewWidths` | host, organização | lista de inteiros de 280 a 2560 px, com pelo menos um; itens 360, 768 e 1280 por padrão | `[360, 768, 1280]` | Larguras predefinidas da prévia; a personalizada aceita inteiro na mesma faixa (Q08) |
| `previewTheme` | usuário | `editor`, `light`, `dark` | `editor` | Tema da prévia; `editor` acompanha o tema do editor, sem tocar o admin |
| `previewMotion` | usuário | `editor`, `full`, `reduced` | `editor` | `reduced` não é bloqueado pelo sistema; `full` vira `reduced` se o sistema pedir |
| `previewDefaultWidth` | usuário | uma das `previewWidths` | 768 | Largura inicial da prévia |
| `previewCompare` | usuário | `working`, `published` | `working` | Modo inicial da comparação; o resultado vem do `compare` (C16) |
| `historyDepth` | host, organização, usuário | inteiro de 1 a 200 | 50 | Limite de passos de desfazer/refazer |
| `undoAfterSave` | host, organização, usuário | `keep`, `clear` | `keep` | Se o histórico sobrevive a `design.save` (Q17) |
| `leaveWithUnsaved` | host, organização, usuário | `confirm`, `always-confirm` | `confirm` | `confirm` pede confirmação quando há alterações não gravadas e o host permite descartar; `always-confirm` sempre pergunta (Q17) |

Fora da tabela por não serem preferência: modo de empacotamento, versões, `schemaVersion`, migrações, peers, tipo de servidor, ações sensíveis, token de confirmação e qualquer controle de segurança. `editor.unsaved-changes` não é opção de gravação: gravar continua explícito (Q10); a opção só define como a saída é confirmada.

## Requisitos

- **R1 Folha de estilo do host.** Gerar CSS com as variáveis de `toCssVariables`, sob seletores e condições fornecidos pelo host, para servir tema e movimento reduzido antes da primeira pintura. Isto é a **emenda à D05 proposta em Q03**: a D05 proibia seletor fixo no adapter; `toCssText` continua sem emitir seletor próprio, mas aceita seletores do código do host dentro de gramática restrita e os registra na arquitetura se aprovada.
- **R2 Atributos de superfície.** Derivar `data-morphic-*` da resolução, inclusive `data-morphic-control-<kebab>` por controle de escolha do padrão ativo, recusando colisões de nome em kebab case (mesma regra dos nomes `--morphic-control-*`: sem `__`, sem hífen ou sublinhado final).
- **R3 Tailwind v4.** Tema `./tailwind/theme.css` com utilitários `*-morphic-*`; mapas de variantes tipados e completos. O tema é artefato do build, listado em `ENTRY_POINTS`, e não redefine utilitários nem variáveis do host.
- **R4 React.** `MorphicSurface` aplica e remove variáveis e atributos sem vazar entre superfícies; tema `light`, `dark`, `system` e `inherit` (Q04); movimento `full`, `reduced` e `system`; `matchMedia` com stub nos testes; sem recriar a árvore.
- **R5 Astro.** Helpers puros de frontmatter (`surfaceProps`, `surfaceStyleSheet`), sem compilador Astro no pacote, testados pela Container API com versão fixada (Q27).
- **R6 Opções e restrições.** Por controle e seção do padrão ativo: valores possíveis, desabilitados com motivo e suspensos; contraste por tema e par. Reaproveita a validação do núcleo.
- **R7 Comandos.** `DESIGN_COMMANDS` único, com Zod e JSON Schema exportável, cobrindo `design.options`, `design.state`, `design.compare`, `design.revisions`, `design.revision`, `design.setIdentity`, `design.setPattern`, `design.setControl`, `design.setSection`, `design.reset`, `design.undo`, `design.redo`, `design.reload`, `design.save`, `design.applyPreset`, `design.publish`, `design.restore` e `design.migrate`. Um teste percorre o catálogo inteiro.
- **R8 Sessão.** Desfazer/refazer locais com profundidade configurável, alterações não gravadas, gravação com `expectedDraftVersion`, conflito com `draft.conflict`, releitura explícita, `editor.unsaved-changes` ao descartar, gravar ou recarregar, e histórico após gravar conforme `undoAfterSave` (Q17).
- **R9 Idiomas.** `en` e `pt-BR` completos por tipo, números por `Intl`, catálogos substituíveis, `lang` correto no editor e na prévia.
- **R10 Temas e aparência.** Editor e prévia nos dois temas, independentes entre si e do tema pessoal do site, com preferências D-029; receita de ponte com shadcn documentada e testada, incluindo contraste do texto de motivo.
- **R11 Prévia real.** Iframe com renderer real do host, larguras predefinidas e personalizada, media queries reais, por idioma e tema. `postMessage` só leva dados derivados e revalidados no cliente, nunca configuração crua; mudança estrutural vai por `POST` validado no servidor com CSRF. A prévia não toca o `localStorage` do admin.
- **R12 Teclado, WCAG 2.2 e movimento.** Editor operável só por teclado, `lang`, ordem lógica, foco visível e não obstruído, alvo mínimo, anúncio em região viva, atalhos sem conflito, sem armadilha de foco na prévia, mensagem `focus-editor` do iframe. Reduzido por mídia e por seletor/atributo explícito; testes sem depender de `emulateMedia`.
- **R13 MCP e skill.** `registerDesignTools` recebe a lista de ferramentas e as ações sensíveis nas opções, usa interface estrutural mínima de servidor (Q16) e registra uma ferramenta por comando, incluindo as desabilitadas com recusa `editor.action-disabled` (Q15). Sessão por requisição, chave e ciclo de vida do host (Q13). Skill `morphic-design` embutida em `dist/` e listada no ensaio.
- **R14 Compatibilidade.** `./core`, `./css`, `./publication` e `./postgres` mantêm assinaturas e comportamento da 0.5.0; acréscimos são aditivos (`fromSrgbHex` em Q20). `ERROR_CODES` existentes, `schemaVersion` 1 e manifesto 1.0.0 inalterados.
- **R15 Manual e distribuição.** Manual em inglês por entrada nova, lido integralmente pelo MCP da versão, com exemplos executados e consumo por tag em dois consumidores: um sem React e outro com React (Q27).

## Contratos propostos

Nomes provisórios; a assinatura final de cada um fica registrada em "Contrato implementado" na sub-etapa.

### Entradas do pacote

| Entrada | Sub-etapa | Imports permitidos | Conteúdo |
| --- | --- | --- | --- |
| `./css` (ampliada) | M3a | relativos, `zod` | `toCssText`, `surfaceAttributes` |
| `./tailwind` | M3a | nenhuma dependência de runtime | `defineVariantClasses`, `variantClass` e tipos |
| `./tailwind/theme.css` | M3a | — | `@theme inline` com tokens como utilitários; artefato do build em `ENTRY_POINTS` |
| `./react` | M3a | relativos, `react` (peer opcional) | `MorphicSurface`, `useMorphic`, `useSectionVariant` |
| `./astro` | M3a | relativos a `./css` | `surfaceProps`, `surfaceStyleSheet` |
| `./editor` | M3b | relativos, `zod` | `designOptions`, `DESIGN_COMMANDS`, `createEditorSession`, `resolveEditorPreferences`, `editorMessages`, `formatDesignError`, `EDITOR_ERROR_CODES` |
| `./mcp` | M3b | relativos, `zod` (sem importar tipo de servidor MCP) | `registerDesignTools`, `designToolDefinitions`, `DESIGN_TOOL_NAMES` |
| `./preview` | M3c | relativos, `zod` | `createPreviewHost`, `connectPreview`, esquema das mensagens |
| `./react/editor` | M3c | relativos, `react` e `react-dom` (peers opcionais) | `DesignEditor`, `PreviewFrame`, controles e slots |

O pacote continua único, privado e distribuído por tag (D06; Q01). `react`, `react-dom` e `@types/react` têm faixas de versão em Q22. Nenhuma dependência de produção nova. A lista de imports permitidos acima vai para o ensaio (C7).

### Renderização (M3a)

```ts
// ./css
toCssText(sets: CssVariableSets, scope: {
  surface: string                                   // seletor do contêiner, ex.: [data-morphic-org="acme"][data-morphic-surface="public"]
  dark: string                                      // condição do tema escuro relativa ao contêiner, ex.: ':where(.dark) &'
  reducedMotion?: { media?: string; selector?: string } // padrão: media "@media (prefers-reduced-motion: reduce)"; ambos podem coexistir
}): string
surfaceAttributes(resolution: DesignResolution): Readonly<Record<`data-morphic-${string}`, string>>

// ./tailwind
defineVariantClasses<M extends DesignManifest>(manifest: M, classes: VariantClassMap<M>): VariantClasses
variantClass(classes: VariantClasses, section: ResolvedSection): string

// ./react
<MorphicSurface resolution={…} theme="light" | "dark" | "system" | "inherit" motion="full" | "reduced" | "system" as?="div">…</MorphicSurface>
useMorphic(): { resolution; theme; motion }
useSectionVariant(sectionId: string): ResolvedSection

// ./astro
surfaceProps(resolution, options): { style: string; [data-morphic-*]: string }
surfaceStyleSheet(resolution, scope): string
```

- **`toCssText` e gramática.** Aceita seletores de atributo, classe, id simples, `[data-*]`, `:where`, `:is`, `:not`, `&` e combinadores; recusa `{`, `}`, `;`, `@`, comentários, `/`, `<`, `\`, crases, aspas livres e `url(` com `TypeError`. O teste fixa que `</style>` e fragmentos de tag nunca atravessam. Os valores são os já validados de `toCssVariables`; o bloco fica sob o seletor da superfície, nada em `:root`, saída determinística, cabe em `<style nonce>`. Exemplo com organização e superfície: `[data-morphic-org="acme"][data-morphic-surface="public"]` e, no admin do mesmo host, `[data-morphic-org="acme"][data-morphic-surface="admin"]`. Movimento reduzido pode ser emitido por `@media (prefers-reduced-motion: reduce)` e/ou por seletor explícito do host (`[data-morphic-motion="reduced"]`), com a receita Tailwind documentada.
- **`surfaceAttributes`.** Emite `data-morphic-pattern`, `data-morphic-control-<kebab>` para cada controle de escolha do padrão ativo; nada de identidade. Colisão entre dois controles de escolha no mesmo nome kebab (ou com `pattern`) é recusada na validação do manifesto com `manifest.invalid`. A variante de cada seção vai no elemento da seção, por `useSectionVariant` ou `variantClass`.
- **`theme.css`.** Declara `--color-morphic-background|text|brand|on-brand|focus`, `--font-morphic-heading|body`, `--radius-morphic`, `--spacing-morphic-xs…xl`, `--duration-morphic` apontando para as variáveis `--morphic-*`. Não redefine utilitários do Tailwind nem variáveis do shadcn. A ponte com `--primary`, `--primary-foreground`, `--ring`, `--background`, `--foreground` etc. é receita do manual, testada na fixture, com contraste AA do texto e do texto de motivo nos dois temas e `axe` sem violações.
- **`defineVariantClasses`.** Exige, por tipo e em tempo de compilação, uma entrada para cada variante do manifesto e recusa desconhecidas; em execução confere contra o manifesto. As classes ficam no código do host, que o scanner do Tailwind já lê, sem `@source` para `node_modules`.
- **`MorphicSurface`.** Aplica os mapas com `applyCssVariables` no próprio elemento, remove o anterior a cada troca e na desmontagem, não toca `document`. `system` acompanha `matchMedia` (handle de mudança, `addEventListener`; o helper de teste substitui `matchMedia` com `addEventListener`/`removeEventListener`, Q: stub documentado nos testes). `inherit` lê a classe `dark` de ancestral por `MutationObserver` e herda o tema sem escrever classe nem `localStorage` no contêiner; é o modo para hosts que já controlam `dark` em `<html>`. Tema e movimento escolhidos no editor não alteram a preferência pessoal do site.
- **`./astro`.** Helpers puros para o frontmatter; a fixture renderiza uma página real com a Container API do Astro fixada por versão (Q27) ou, se indisponível, usa o build estático e inspeciona o HTML.

### Edição e preferências (M3b)

```ts
// ./editor
designOptions(input: DesignInput): OptionsResult
resolveEditorPreferences(input: { host: unknown; organization?: unknown; user?: unknown; lockedOptions?: readonly string[] }): PreferencesResult
DESIGN_COMMANDS: readonly CommandDefinition[]
createEditorSession(ports: {
  publication: DesignPublication
  clock: Clock                                   // reutiliza a porta Clock de ./publication
  context: DesignContext
  actor: string
  sessionId: string                              // chave da sessão, fornecida pelo host
  capabilities: HostCapabilities
  manifest: DesignManifest
  presets?: PresetRegistry
  migrations?: MigrationRegistry
  preferences?: { host?: unknown; organization?: unknown; user?: unknown; lockedOptions?: readonly string[] }
  tools?: { enabled?: readonly string[]; sensitive?: { publish?: boolean; restoreReplace?: boolean; migrationLosses?: boolean; presetReplace?: boolean } }
  confirmation?: { mode: "session" | "hmac"; secret?: string; ttlMs?: number } // Q14
  telemetry?: (event: { command: string; outcome: string; durationMs: number }) => void
}): EditorSession
EditorSession.execute(command: { name: string; input: unknown; confirmation?: string }): Promise<CommandResult>
EditorSession.state(): EditorState
EditorSession.preferences(): ResolvedEditorPreferences
EditorSession.dispose(): void
```

- **Opções.** Para cada controle do padrão ativo: domínio, valor efetivo, valor guardado e, por valor, `{ allowed: true } | { allowed: false, code, reason }` pelas `constraints` do manifesto. Por seção: variantes do padrão, as que o renderer não desenha (`variant.unsupported`) e, no Hybrid, as origens possíveis. Identidade: fontes registradas, intervalos e contraste por tema e par. Preferências suspensas por perfil. Função pura que reaproveita a validação do núcleo.
- **Comandos, ações e risco.** Nomes provisórios; `design.options` e `design.state` leem a sessão (`draft.read` na carga inicial). Os comandos locais não consultam a porta, mas validam esquema e contexto e recalculam a resolução; erro de resolução não impede editar, impede publicar.

  | Comando | Ação de política | Risco | Sensível? |
  | --- | --- | --- | --- |
  | `design.options`, `design.state` | `draft.read` | read | não |
  | `design.compare` | `compare` | read | não |
  | `design.revisions`, `design.revision` | `revision.list`, `revision.read` | read | não |
  | `design.setIdentity`, `design.setPattern`, `design.setControl`, `design.setSection`, `design.reset` | nenhuma (local) | edit | não |
  | `design.undo`, `design.redo` | nenhuma (local) | edit | não |
  | `design.reload` | `draft.read` | edit | não (confirma se há alterações não gravadas) |
  | `design.save` | `draft.write` | edit | não |
  | `design.applyPreset` (`merge`) | `preset.apply` | edit | não |
  | `design.applyPreset` (`replace`) | `preset.apply` | edit | **sim** |
  | `design.restore` (sem `replace`, `restore`) | `restore` | edit | não |
  | `design.restore` (`replace`) | `restore` | edit | **sim** |
  | `design.migrate` (sem perdas) | `draft.write` (grava com `origin: "migration"`) | edit | não |
  | `design.migrate` (com perdas) | `draft.write` | edit | **sim** (lista exata de perdas) |
  | `design.publish` | `publish` | edit | **sim** |

- **Sessão e ciclo de vida (Q13).** A chave da sessão é `{ organization, surface, actor, sessionId }`; o host cria uma instância por sessão autenticada de editor ou por transporte MCP e a descarta em logout, expiração ou `dispose()`. A mesma chave não é compartilhada entre atores, contextos nem entre duas abas do editor (cada aba recebe `sessionId` próprio, para o histórico e o `draftVersion` não se cruzarem); a mesma sessão pode ser chamada pelo editor e pelo MCP do mesmo ator. TTL ocioso é do host; comando após descarte → `editor.session-expired`, sem leitura da porta. O relógio vem da porta `Clock` para expiração de confirmação e telemetria de duração.
- **Confirmação (Q14).** Comando sensível sem confirmação devolve `editor.confirmation-required` com resumo (`{ command, draftVersion, head, changes | losses }`) e um token. Com token válido, executa. O token é de uso único, ligado a chave da sessão, comando, entrada normalizada e estado lido (`draftVersion`/cabeça), expira pelo `Clock` (`ttlMs` padrão 120 s); estado mudou → `editor.confirmation-stale`. Modo `session` guarda o token opaco no estado da sessão; modo `hmac` assina com segredo do host e dispensa estado no servidor (para múltiplas instâncias). Desabilitado em `tools` → `editor.action-disabled`, antes de consultar a porta.
- **Histórico (Q17).** Desfazer/refazer na sessão até `historyDepth`. Gravar não limpa o histórico quando `undoAfterSave` é `keep` (padrão): o estado desfeito volta a ser alteração não gravada e a próxima gravação usa o `draftVersion` atual. `design.reload`, sair do editor ou trocar de sessão com alterações não gravadas → `editor.unsaved-changes`, com confirmação; descartar é explícito.
- **Códigos novos.** `EDITOR_ERROR_CODES`: `editor.invalid-command`, `editor.action-disabled`, `editor.confirmation-required`, `editor.confirmation-stale`, `editor.session-expired`, `editor.preferences-invalid`, `editor.nothing-to-undo`, `editor.nothing-to-redo`, `editor.unsaved-changes`. Os demais reaproveitam as uniões existentes, que não mudam. Mensagens nunca interpolam texto livre.
- **Mensagens.** O tipo de `editorMessages.en` define as chaves; `pt-BR` precisa satisfazê-lo. Há mensagem por código de todas as uniões, por controle e variante do manifesto de referência, para os rótulos do editor, `focus-editor` e erros de preferência por chave/camada. Manifestos do host trazem rótulos próprios por parâmetro.

### MCP e skill (M3b)

```ts
// ./mcp
interface DesignMcpServer {                       // interface estrutural mínima; nenhum import do SDK (Q16)
  registerTool(name: string, config: { title?: string; description: string; inputSchema: JsonSchema; annotations?: ToolAnnotations }, handler: (args: unknown, extra: { authInfo?: unknown; sessionId?: string }) => Promise<ToolResult>): unknown
  registerSkill?(skill: { name: string; description: string; content: string }): unknown // ou extensão Skills do SDK, detectada em execução
}
registerDesignTools(server: DesignMcpServer, options: {
  session: (request: { authInfo?: unknown; sessionId?: string; toolName: string }) => Promise<EditorSession | null>
  tools?: { enabled?: readonly string[]; sensitive?: { publish?: boolean; restoreReplace?: boolean; migrationLosses?: boolean; presetReplace?: boolean } }
}): DesignToolSummary
designToolDefinitions(): readonly { name: string; description: string; inputSchema: JsonSchema; annotations: ToolAnnotations }[]
```

- **Lista de ferramentas.** Uma por comando: `design_options`, `design_state`, `design_compare`, `design_revisions`, `design_revision`, `design_set_identity`, `design_set_pattern`, `design_set_control`, `design_set_section`, `design_reset`, `design_undo`, `design_redo`, `design_reload`, `design_save`, `design_apply_preset`, `design_publish`, `design_restore`, `design_migrate`. Sensíveis: `design_publish`, `design_apply_preset` com modo `replace`, `design_restore` com `replace` e `design_migrate` com perdas. O host habilita as sensíveis em `tools.sensitive` (padrão todas falsas) **no registro** de `registerDesignTools`/sessão; `enabled` restringe o catálogo inteiro quando o host quiser oferecer menos.
- **Desabilitadas (Q15).** Todas as ferramentas são registradas e listadas; uma sensível desabilitada continua na lista e, quando chamada, devolve `editor.action-disabled` sem consultar a porta. A paridade C11 cobre todos os `DESIGN_COMMANDS`, inclusive desabilitados. As anotações MCP (`readOnlyHint`, `destructiveHint`, `idempotentHint`) derivam do risco e do comando; `destructiveHint` vale para as sensíveis.
- **Contexto e sessão.** O host escolhe a `EditorSession` por requisição autenticada (`session(request)`); sem sessão → erro de autorização, sem leitura. Nenhuma ferramenta aceita organização, superfície, ator, `sessionId` nem token no lugar do contexto do host; o token de confirmação vai no argumento `confirmation` e só é aceito na mesma sessão.
- **Resultados.** `structuredContent` com o mesmo `CommandResult`; texto localizado em `en`/`pt-BR`. `designToolDefinitions` serve a quem usa outro SDK; o teste de integração usa o cliente oficial e outra versão do SDK (Q16).
- **Skill.** `morphic-design` descreve os fluxos de descobrir opções, editar, desfazer, comparar, gravar, resolver conflito e publicar com confirmação. É servida pela extensão Skills via `registerDesignTools` e embutida em `dist/skills/morphic-design/SKILL.md`, copiada pelo build a partir de `src/mcp/skills/` e listada no ensaio; também legível no checkout. O leitor documental continua só com `morphic-docs`.

### Prévia e editor visual (M3c)

```ts
// ./preview
createPreviewHost(frame: { postMessage; origin: string }, options: {
  previewOrigin: string                           // origem exata; nunca "*"
  previewOrigins?: readonly string[]              // lista de permitidos; a principal precisa estar contida
  allowedPaths?: readonly string[]                // caminhos da rota de prévia do host
  csrf: string                                    // token por sessão do editor
}): PreviewHost
connectPreview(options: { editorOrigin: string; apply: (update: PreviewUpdate) => void; onNavigate?: (config: unknown) => void }): () => void
// ./react/editor
<DesignEditor session={…} locale="en" | "pt-BR" messages?={…} preferences?={…} chrome?={…} components?={…}
  preview={{ url: (p: { locale: string }) => string, origin: string }} />
<PreviewFrame widths={[360, 768, 1280]} minWidth={280} maxWidth={2560} />
```

- **Dois canais separados (R2).**
  - **`postMessage` — dados derivados, revalidados no cliente.** O editor só envia `morphic:update` com mapas de variáveis já calculados por `toCssVariables` (tema e movimento efetivos), atributos `data-morphic-*` permitidos, tema e idioma; nunca `DesignConfig` cru nem HTML/CSS. O lado da prévia valida forma, chaves permitidas (`--morphic-*` da lista) e reaplica pelo seu próprio `applyCssVariables`/atributos antes de surtir efeito; mensagem inválida é recusada e reportada, não aplicada. `morphic:focus-editor` vai da prévia ao editor e só foca o primeiro controle da barra (ou o `chrome`), sem alterar estado.
  - **`POST` — configuração validada no servidor.** Mudança estrutural (padrão, variante, controle de escolha, origem Hybrid, idioma, navegação) envia a configuração de trabalho por formulário `POST` oculto destinado ao iframe, para a rota de prévia do host, com o token CSRF da sessão. A rota exige sessão, confere CSRF e política, valida a configuração com `resolveDesign` e o contexto confiável, renderiza com os renderers reais e responde `X-Robots-Tag: noindex`, `Cache-Control: private, no-store`, `frame-ancestors` restrito ao editor; nunca grava nem publica. Resposta inválida ou erro de validação é exibida no editor.
  - **Direção e origens.** `ready`, `update`, `navigate`, `error` e `focus-editor` usam `event.source === janela esperada`, `event.origin` exatamente igual à origem da outra ponta e `targetOrigin` sempre explícito (nunca `"*"`). A prévia só aceita `editorOrigin` da lista do host; o editor só aceita a origem da prévia; `navigate` só aponta para `allowedPaths` do host com query de idioma/tema permitida. Mudança de origem ou de caminho é recusada e contada na telemetria opcional do host.
  - **Sandbox e sessão.** Iframe com `sandbox="allow-scripts allow-forms allow-same-origin"` (sem `allow-top-navigation` nem `allow-popups`), `referrerpolicy` restrita e `title` localizado. A rota de prévia não lê nem escreve `localStorage`/`sessionStorage` (tema e movimento vêm do POST/mensagem; o servidor renderiza a classe no `<html>` do iframe), então alternar tema na prévia não altera `localStorage.theme` do admin. Cookie de sessão do admin com `SameSite=Lax` (`Strict` aceito quando o editor e a prévia forem mesmo site); o token CSRF é obrigatório em todo `POST`, ligado à sessão e de uso único ou por sessão com rotação, e o teste cobre POST sem token e com token de outra sessão. A ação de política da rota é questão aberta (Q09).
- **Prévia real e larguras (Q08).** Larguras predefinidas via `previewWidths`, padrão 360, 768 e 1280 px, e uma personalizada inteira entre 280 e 2560 px (fora disso → erro de entrada, sem truncar). O iframe tem a largura real em pixels de layout, então as media queries do host valem; para caber no painel, o contêiner aplica `transform: scale()` visual, sem mudar a largura de layout. Altura rolável dentro do iframe. A prévia carrega a rota do host pelo `url({ locale })`; o host implementa renderer e rota conforme o manual.
- **Comparação (D-024, C16).** A comparação exibe o resultado de `compare` do serviço entre o rascunho gravado e a revisão publicada e, quando há alterações não gravadas, marca-as à parte como "não gravadas"; não recalcula `effective` no cliente. O serviço chama `diffDesign(..., { manifest })`; com Hybrid ativo, o resultado efetivo inclui as origens usadas e exclui as não usadas e os controles com ID coincidente. A prévia só alterna a exibição entre trabalho e publicado e lista as mudanças como o serviço devolveu.
- **Componentes e `chrome`.** HTML nativo acessível (`fieldset`, `legend`, `input type=range`, grupos de rádio, `select`, `dialog`) sem dependência de UI; o host substitui primitivas por slots tipados (botão, diálogo, grupo de rádio, seletor) mantendo rótulos, descrições, estados e foco. `chrome` recebe o elemento do host para o topo do editor do admin (navegação, sair, seletor de organização), renderizado com a revisão publicada do admin; seu `lang` acompanha o `locale` do editor. Sem `chrome`, o editor mostra um cabeçalho mínimo próprio.
- **Teclado e movimento.** Ordem: barra de ações → identidade → padrão → controles → seções → prévia. Grupos de rádio com setas; sliders com setas, `PageUp`/`PageDown`, `Home`/`End`; atalhos `Ctrl`/`Cmd`+`Z` e `Shift`+`Ctrl`/`Cmd`+`Z` só fora de campos de texto; `Escape` na prévia devolve o foco ao editor via `focus-editor`. Valor desabilitado continua focável com o motivo em `aria-describedby`; resultados em `aria-live="polite"`, conflito e erro de publicação em `role="alert"`. Transições do editor só sob movimento pleno; na prévia, `motion="reduced"` aplica o mapa reduzido ou o atributo/seletor do host, verificável sem `emulateMedia` (Q24).
- **WCAG 2.2.** Testes automáticos com `axe` usando as tags `wcag2a`, `wcag2aa`, `wcag21aa` e `wcag22aa`, verificações Playwright de foco visível e não obstruído (2.4.11), alvo mínimo (2.5.8), ordem de foco, teclado e anúncios, mais um checklist manual no manual (leitor de tela, zoom 200% e 400%, contraste, movimento reduzido). O editor declara `lang` no contêiner raiz e na prévia.

## Plano TDD

Cada sub-etapa segue o processo da 003: commit `test(...)` vermelho antes do `feat`/`fix`, primeiro marco com push e PR em rascunho, Changeset e versão no fim. A base é a 0.5.0 (`fb805f5`).

### M3a

1. **Primeiro teste (vermelho pela ausência de `toCssText`):** duas organizações × duas superfícies, tema escuro por classe e movimento reduzido por mídia e por seletor; o CSS só tem blocos sob os seletores do host, nenhum `:root`, cores iguais às de `toCssVariables`. Injeções `</style>`, `{`, `}`, `;`, `@`, `<`, `\`, aspas livres e comentários → `TypeError`.
2. `surfaceAttributes`: controles de escolha do padrão ativo em `data-morphic-control-<kebab>`, colisão recusada com `manifest.invalid`, nada de identidade, ida e volta Editorial → Product → Editorial estável.
3. `defineVariantClasses`: teste de tipos (`expectTypeOf`, `@ts-expect-error`) para variante faltante/desconhecida e recusa em execução com manifesto do host.
4. `theme.css`: incluído no build e em `ENTRY_POINTS`; fixture com Tailwind v4 prova `bg-morphic-brand`, ponte com variáveis do shadcn, contraste AA do texto de motivo e `axe` sem violações.
5. `MorphicSurface` com Testing Library, Happy DOM e stub de `matchMedia`: aplica, troca e remove variáveis; desmontagem limpa; duas superfícies isoladas; `system` reage a mudança do stub; `inherit` segue a classe `dark` por `MutationObserver`. Playwright na fixture com `localStorage.theme = "dark"` e alternância de classe confirma `inherit` sem flash e sem escrever `localStorage`.
6. `./astro`: helpers em Node e página da fixture pela Container API do Astro fixada (ou build estático e inspeção do HTML, Q27).
7. Playwright na fixture (Astro + ilhas React + Tailwind v4): sem flash de tema e de movimento reduzido; teste de movimento reduzido por seletor/atributo sem `emulateMedia`; `axe` com tags WCAG 2.2 nos dois temas e idiomas.
8. Grafo de imports permitidos por entrada (fontes e `dist/`), orçamento de bundle com linha de base e regra de `zod` (Q23), manual, exemplo, Changeset 0.6.0.

### M3b

1. **Primeiro teste (vermelho pela ausência de `designOptions`):** Product com `density: compact`; `previewEffects: on` desabilitado com `constraint.violated` e motivo; `bento` sem renderer com `variant.unsupported`; preferência editorial de largura suspensa.
2. Sessão: editar → desfazer → refazer idênticos; profundidade de histórico; gravar e desfazer depois de gravar conforme `undoAfterSave`; conflito com mudanças; `reload` só com confirmação de `editor.unsaved-changes`; expiração pelo `Clock` → `editor.session-expired`.
3. Comandos e confirmação: sensível desabilitado → `editor.action-disabled`; exigindo confirmação → token; token velho, reaproveitado, de outra sessão/comando/estado; modos `session` e `hmac`. `migrate` sem perdas e `restore` sem `replace` não pedem confirmação.
4. Teste que percorre `DESIGN_COMMANDS`: cada definição tem esquema que aceita exemplo e recusa entrada inválida, ferramenta MCP correspondente, mensagens para seus erros, ação, risco e sensibilidade coerentes.
5. Paridade: a mesma sequência pela sessão e por cliente MCP real (transporte em memória do SDK) produz o mesmo rascunho, códigos e consultas à política, inclusive ferramentas desabilitadas; outra versão do SDK com a interface estrutural (Q16). Isolamento de duas organizações × duas superfícies com os mesmos IDs.
6. Preferências D-029: padrão do host, override da organização, override do usuário dentro do permitido, tentativa de alargar restrição, usuário travado, inválido em cada camada cai para a anterior com `editor.preferences-invalid`, sistema em movimento reduzido vence `full`, contraste AA não é alterável.
7. Catálogos: tipos de `pt-BR`; mensagem para todos os códigos das uniões; nenhuma interpolação de entrada; `Intl`. Skill embutida em `dist/`, listada no ensaio e legível pela extensão Skills.
8. Manual, exemplo, Changeset 0.7.0.

### M3c

1. **Primeiro teste (vermelho pela ausência de `DesignEditor`):** só com teclado, Editorial → Product, bento, volta a Editorial com bento suspenso e largura restaurada; desfazer até o início; `lang` correto.
2. Protocolo da prévia: `update` só aceita dados derivados com chaves permitidas, revalida forma e recusa `DesignConfig` cru; origem errada, `event.source` diferente, `targetOrigin` nunca `"*"`; `navigate` fora de `allowedPaths` recusado; `POST` sem CSRF ou com token de outra sessão recusado; rota valida no servidor e responde com cabeçalhos de privacidade. Alternar tema e movimento na prévia não muda `localStorage.theme` do admin.
3. Playwright: larguras reais (media query muda layout entre 768 e 1280, personalizada fora da faixa recusada, escala visual não muda o layout), tema, idioma, identidade sem recarregar marca `morphic:command` e `morphic:applied` com p95 ≤ 100 ms em 20 amostras, variante aplicada por `POST` validada no servidor, `focus-editor` devolve o foco, movimento reduzido por seletor sem `emulateMedia`, `axe` WCAG 2.2 nos dois temas e idiomas, verificações Playwright de foco e alvo e checklist manual no manual.
4. Paridade de ponta a ponta: a mesma edição pela UI e pelo MCP chega ao mesmo rascunho e à mesma prévia; comparação na prévia exibe o resultado do `compare` (C16).
5. Manual, exemplo, Changeset 0.8.0.

## Critérios de aceite

M3a (0.6.0):

- [ ] **C1 · Folha de estilo do host.** Duas organizações × duas superfícies, temas e movimento (mídia e seletor) sob seletores do host, nada global, cores iguais às de `toCssVariables`; gramática recusa `<`, `\`, aspas livres, `{`, `}`, `;`, `@`, comentários e `</style>`; exemplo com organização e superfície no manual.
- [ ] **C2 · Atributos e variantes.** `data-morphic-control-<kebab>` só para controles de escolha do padrão ativo; colisão recusada; ida e volta entre padrões sem perda; mapa de variantes incompleto falha na tipagem e em execução.
- [ ] **C3 · Tailwind v4 e ponte.** `theme.css` no build e em `ENTRY_POINTS`; utilitários `*-morphic-*` resolvem para as variáveis; o pacote não redefine utilitários nem variáveis do host; receita shadcn executada na fixture com contraste AA do texto e do motivo e `axe` sem violações.
- [ ] **C4 · React.** Aplicação, troca e remoção isoladas por superfície; desmontagem limpa; `system` com stub de `matchMedia`; `inherit` segue a classe `dark` por `MutationObserver`; Playwright com `localStorage` e alternância de tema; tema/movimento do editor não alteram a preferência pessoal do site.
- [ ] **C5 · Astro.** Helpers e página da fixture pela Container API fixada (ou alternativa de Q27); sem flash de tema escuro e de movimento reduzido no Playwright.
- [ ] **C6 · Acessibilidade pública.** `axe` com tags WCAG 2.2 nos dois temas e idiomas; `--morphic-duration: 0ms` sob movimento reduzido por mídia e por seletor, testado sem `emulateMedia`.
- [ ] **C7 · Isolamento, imports e custo.** Lista de imports permitidos por entrada conferida nas fontes e em `dist/`; `./react` sem editor, MCP, prévia ou Zod; orçamento de bundle com linha de base, `zod` e bundler definidos em Q23 e medido no ensaio.

M3b (0.7.0):

- [ ] **C8 · Opções.** Desabilitados com código e motivo do núcleo, suspensos visíveis, contraste por tema e par; cada valor oferecido coincide com o que `resolveDesign` aceita ou recusa.
- [ ] **C9 · Sessão e histórico.** Desfazer e refazer exatos; profundidade; gravar com `draftVersion`; conflito com mudanças; `undoAfterSave` e `editor.unsaved-changes` conforme preferência; releitura confirmada; expiração pelo `Clock`; nenhuma projeção gravada.
- [ ] **C10 · Ações sensíveis.** Desabilitadas por padrão; confirmação por token (sessão ou HMAC, Q14) ligada a chave da sessão, comando, entrada e estado, com expiração pelo `Clock`; token velho, reusado ou de outra sessão recusado; política consultada em cada execução; `migrate` sem perdas e `restore` sem `replace` não são sensíveis; `publish`, `restore` com `replace`, `migrate` com perdas e `applyPreset` `replace` são.
- [ ] **C11 · MCP.** `registerDesignTools` recebe a lista e as ações sensíveis nas opções; todas as ferramentas são listadas e as desabilitadas devolvem `editor.action-disabled` sem ler a porta; paridade de ponta a ponta com cliente MCP real inclui `DESIGN_COMMANDS` inteiro e desabilitadas; nenhuma ferramenta recebe contexto, ator ou sessão; chave e ciclo de vida da sessão isolam ator, contexto e abas; interface estrutural funciona com outra versão do SDK (Q16).
- [ ] **C12 · Idiomas e skill.** `en` e `pt-BR` completos por tipo e teste, uma mensagem por código de todas as uniões; `morphic-design` embutida em `dist/`, listada no ensaio e servida pela extensão Skills; leitor documental inalterado.
- [ ] **C13 · Preferências (D-029).** Padrão, override de organização, override de usuário dentro do permitido, inválido em cada camada com fallback e diagnóstico, restrição travada, piso de movimento reduzido do sistema e garantias AA/segurança não sobreponíveis; preferências fora de `DesignConfig` e reutilizando controles e tokens existentes.

M3c (0.8.0):

- [ ] **C14 · Editor acessível.** Fluxo do primeiro teste só com teclado; `lang` no editor e na prévia; ordem e atalhos sem conflito em campos; foco visível e não obstruído; alvo mínimo; motivos de bloqueio anunciados; `axe` com tags WCAG 2.2, verificações Playwright e checklist manual; `chrome` usa a revisão publicada do admin e o texto de motivo tem contraste AA.
- [ ] **C15 · Prévia e protocolo.** Canais separados: `update` só com dados derivados revalidados no cliente e nunca configuração crua; `POST` de configuração validada no servidor, com CSRF e mesmo assim sem gravar; `event.source`, `event.origin`, `targetOrigin` explícito (nunca `*`), lista de origens e caminhos permitidos, direção de `navigate`, sandbox sem navegação de topo, `SameSite` e cabeçalhos de privacidade; prévia não toca o `localStorage` do admin; larguras reais de 280 a 2560 px com presets e escala visual sem mudar o layout; `focus-editor` funciona; p95 ≤ 100 ms medido por `performance.mark` em 20 amostras.
- [ ] **C16 · Comparação na prévia (D-024).** A prévia exibe o resultado do `compare` do serviço sem reinterpretar `effective`; com Hybrid ativo, mudança em perfil de origem usada aparece como efetiva, origem não usada não aparece, controle de ID coincidente prevalece no Hybrid; alterações não gravadas aparecem à parte; teste próprio da prévia e teste de paridade com o serviço.
- [ ] **C17 · Temas, idiomas, movimento e autoedição.** Editor e prévia nos dois temas e idiomas, independentes do tema do admin e do site; `inherit` com classe `dark` e `localStorage` validado no Playwright; movimento reduzido no editor e simulado na prévia sem `emulateMedia`; editar `admin` não altera o chrome antes de publicar.
- [ ] **C18 · Paridade ponta a ponta.** A mesma edição pela UI e pelo MCP chega ao mesmo rascunho e à mesma prévia.

Todas as sub-etapas:

- [ ] **C19 · Compatibilidade.** Base 0.5.0 e spec 004 preservadas; amostras da 0.2.0 e exemplos anteriores inalterados; `ERROR_CODES` e demais uniões existentes iguais; esquema 1 e manifesto 1.0.0; única adição em `./core` é `fromSrgbHex` se Q20 aprovada.
- [ ] **C20 · Manual e MCP.** Guias novos em inglês no índice; exemplos idênticos ao manual e executados; tabelas de códigos iguais às constantes; checklist manual WCAG 2.2; receitas de Tailwind, ponte shadcn, tema `inherit`, movimento reduzido e prévia; 100% lido pelo stdio; links válidos.
- [ ] **C21 · Distribuição.** Build limpo igual a `dist/`; `theme.css` e a skill `morphic-design` presentes no build e listados no ensaio; Changeset `minor` por sub-etapa; ensaio em dois consumidores, um sem React (confere que React não é instalado) e outro com React, verificando tipos, exemplos, imports permitidos e outra versão do SDK MCP; sem dependência de produção nova.
- [ ] **C22 · CI de navegador.** Job da CI com Playwright e navegadores fixados pela versão do lockfile; fixture Astro + React + Tailwind v4 com lockfile próprio, fora do workspace publicado; dependências de desenvolvimento justificadas no manual de desenvolvimento; execução por PR ou só na promoção conforme Q25.

## Riscos

| Risco | Mitigação |
| --- | --- |
| Ampliar D05 com `toCssText` abrir injeção de CSS | Emenda explícita em Q03; seletores só do código do host, gramática restrita com recusa de `<`, `\`, aspas, `</style>` e testada; valores já validados. |
| `peerDependency` opcional instalada sem querer e aumento do custo de D06 | Peers opcionais com faixas em Q22; ensaio com dois consumidores, um sem React; nenhuma dependência de produção nova. |
| `.tsx` não roda pelo `node` nativo e scripts rodam sem bundler | `.tsx` só em `src/react*`; `tsconfig` com `jsx: "react-jsx"` e include de `.tsx`; build pelo `tsc`; testes pelo Vitest; exemplos executáveis em `.ts`. |
| Fixture Astro + React + Tailwind traz dependências pesadas e entra no Changesets | Fixture privada, lockfile próprio, fora do workspace publicado; dependências de desenvolvimento justificadas; Container API fixada por versão. |
| Fluxo da prévia vazar configuração crua ou escrever no admin | Dois canais fixados no contrato (C15): `postMessage` só derivados revalidados; `POST` validado no servidor, CSRF, sandbox, origem e `source`; `localStorage` do admin proibido na prévia. |
| Confirmação em dois passos reaproveitada ou forjada | Token de uso único ligado a chave da sessão, comando, entrada e estado, expiração pelo `Clock`; modos `session` e `hmac`; testes negativos. |
| MCP acoplado a uma versão do SDK | Interface estrutural mínima (Q16), sem import do SDK em `./mcp`; teste com outra versão no ensaio. |
| Sessão MCP com estado entre atores, abas ou contextos | Chave explícita com ator, contexto e `sessionId`; host cria e descarta; expiração pelo `Clock`; `editor.session-expired`; teste de isolamento. |
| Divergência entre opções, preferências e validação do núcleo | `designOptions` e os controles do editor chamam a validação do núcleo; preferências alimentam os mesmos tokens; teste que percorre `DESIGN_COMMANDS`. |
| Custo do bundle público e da prévia estourar | Orçamento com linha de base, bundler e regra de `zod` definidos em Q23; `toCssText`/atributos sem dependências novas; medição no ensaio e p95 por `performance.mark` no Playwright. |
| Escopo grande numa só spec | Três sub-etapas independentes, cada uma com versão, PR e revisão próprios; adoção pelo Portfolio tratada em Q26. |

## Questões abertas

Alfredo delegou à sessão principal as escolhas de melhor opção clara; abaixo, recomendações. As questões marcadas com **(produto)** dependem de preferência ou de um trade-off sem opção tecnicamente superior e voltam para Alfredo; as demais têm recomendação técnica firme.

| ID | Questão | Alternativas | Impacto | Recomendação |
| --- | --- | --- | --- | --- |
| Q01 | Empacotamento | **A** pacote único com entradas novas e `react`/`react-dom` como peers opcionais (D06). **B** workspace com pacotes separados para React, editor e MCP | B revê D06, Changesets e o ensaio; A mantém uma tag e uma versão | **A** |
| Q02 | Sub-etapas e versões | **A** M3a adapters 0.6.0 → M3b edição/preferências/MCP 0.7.0 → M3c editor/prévia 0.8.0. **B** edição/MCP primeiro. **C** entrega única 0.6.0 | Ordem de valor para o Portfolio e tamanho de cada revisão | **A** (produto: valida se a aparência pública primeiro é o que importa; a base 0.5.0 já foi integrada) |
| Q03 | `toCssText` como emenda à D05 | **A** aceitar seletores do host em gramática restrita e registrar a emenda na arquitetura. **B** só estilo inline e script (flash). **C** `light-dark()` guiado por `color-scheme` | A muda a letra de D05, não o princípio (sem seletor fixo); B tem flash; C não cobre classe `dark` nem modo reduzido por seletor | **A**, registrada como emenda à D05 em `arquitetura.md` na aprovação |
| Q04 | Tema `inherit` | **A** `theme="inherit"` segue a classe `dark` de ancestral por `MutationObserver`, sem escrever classe nem `localStorage`. **B** só `light`, `dark`, `system` | A atende hosts com classe `dark` (Portfolio); B obriga o host a traduzir a classe em prop | **A** (valor configurável; padrão segue `system`) |
| Q05 | Papéis de cor além dos cinco atuais | **A** novos papéis derivados (`surface`, `textMuted`, `border`) com pares de contraste. **B** sem papel novo; ponte com neutros do host. **C** papéis opcionais no manifesto | A pode reprovar identidades que hoje passam; B mantém contrato e delega os neutros | **B** na M3; receita de ponte testada |
| Q06 | Classes das variantes | **A** classes no código do host com `defineVariantClasses` tipado e atributos `data-morphic-*`. **B** Morphic publica classes por variante e o host adiciona `@source` | A não conhece a marcação do host e o Tailwind já lê as classes; B acopla layout | **A** |
| Q07 | Forma do adapter Astro | **A** helpers TypeScript de frontmatter, sem compilador Astro no pacote. **B** componentes `.astro` com Astro como peer | A não adiciona peer nem compilador; B dá mais açúcar e mais acoplamento | **A** |
| Q08 | Prévia real e larguras | **A** iframe com rota do host, `update` por `postMessage` e `POST` para mudança estrutural; larguras 280–2560 px, presets 360/768/1280 configuráveis e escala visual. **B** iframe só com rascunho gravado. **C** contêiner na página com container queries | A reproduz media queries reais e não grava a cada clique; B polui `draftVersion`; C não reproduz o layout | **A**, com faixas e presets como preferência (D-029) |
| Q09 | Ação de política da rota de prévia | **A** nova ação aditiva `preview.render` em `PUBLICATION_ACTIONS`. **B** reutilizar `draft.read`. **C** só sessão do editor, sem política de publicação | A separa a permissão de pré-visualizar da de ler rascunho e é aditiva; B junta duas capacidades; C tira autorização atual da rota | **A** (produto/segurança: se o host precisa separar quem pré-visualiza de quem lê rascunho) |
| Q10 | Gravação | **A** explícita, com aviso de alterações não gravadas. **B** automática com intervalo | A cada gravação incrementa `draftVersion`; B gera conflitos e grava estados inválidos | **A** (comportamento `leaveWithUnsaved` configurável em D-029) |
| Q11 | Primitivas visuais do editor | **A** HTML nativo acessível com slots para componentes do host. **B** Radix como dependência. **C** só headless, sem componentes | A sem dependência de UI e com shadcn via slot; B acopla a stack; C obriga o host a construir a interface | **A** |
| Q12 | Idiomas do editor | **A** catálogos `en` e `pt-BR` no pacote, tipados, substituíveis. **B** somente o host fornece todas as mensagens | A cumpre a constituição sem exigir tradução do host; B deixa o mínimo não acessível | **A**; `locale` configurável em D-029 |
| Q13 | Sessão MCP com estado | **A** sessão mantida pelo host, chave `{ organization, surface, actor, sessionId }`, criada por sessão autenticada e descartada em logout/expiração, com `Clock`. **B** MCP sem estado: cada chamada recebe o estado de trabalho e o histórico do cliente. **C** uma sessão global por ator | A dá desfazer, conflito e token estáveis entre chamadas, mas exige armazenamento e TTL do host; B evita estado no servidor mas perde histórico e complica confirmação e concorrência entre abas; C mistura abas e contextos (inaceitável) | **A** (trade-off de arquitetura: A exige TTL e armazenamento no host; escolha principal segue A, B só se o host não puder manter sessão) |
| Q14 | Token de confirmação | **A** token opaco de uso único guardado na sessão, com `Clock` e TTL padrão 120 s. **B** HMAC sem estado no servidor, com segredo do host e `Clock` | A é simples e revogável na sessão, mas exige a mesma instância; B funciona com múltiplas instâncias mas exige segredo e não revoga individualmente | **A** como padrão, **B** disponível por `confirmation.mode` (ambas implementadas; não é escolha exclusiva) (produto/operação só se o host for multi-instância) |
| Q15 | Ação desabilitada no MCP | **A** listar todas as ferramentas e, na sensível desabilitada, devolver `editor.action-disabled` sem tocar a porta. **B** omitir a sensível da lista e, se chamada pelo nome, devolver `editor.action-disabled`. **C** não registrar até habilitar | A é explícita, descobrível e dá paridade total em C11; B reduz ruído mas complica o dispatch e a paridade; C faz o cliente ver "ferramenta desconhecida" | **A** (produto/UX: mostrar a ação desabilitada com motivo é transparência; B é mais limpo para clientes MCP) |
| Q16 | Tipo do servidor MCP | **A** interface estrutural mínima `DesignMcpServer` sem importar o SDK, com `designToolDefinitions` para qualquer SDK e ensaio com outra versão. **B** peer `@modelcontextprotocol/server` com faixa de versões | A não acopla o pacote ao SDK e aceita servidor do host; B dá tipos oficiais e integração direta mas exige peer e versão compatível | **A** (técnica; B só se a integração de Skills exigir tipos do SDK) |
| Q17 | Histórico e saída com alterações não gravadas | **A** `undoAfterSave` configurável com padrão `keep` (desfazer após gravar volta a sujar e salva com o novo `draftVersion`); `editor.unsaved-changes` confirmado em `reload`/saída; `leaveWithUnsaved` `confirm` ou `always-confirm`. **B** gravar limpa o histórico e descartar é imediato. **C** sempre bloquear saída sem salvar | A mantém desfazer útil sem esconder risco; B perde desfazer e descarta sem aviso; C irrita e pode prender quem só quer sair | **A** (produto: padrão `keep` + `confirm`; alternativa B se a equipe preferir histórico simples) |
| Q18 | Ordem, visibilidade de seções, logos e ícones | **A** fora da M3, no host; spec futura com `schemaVersion` 2 e migração. **B** entra na M3 exigindo esquema 2 | A mantém D01 e o esquema 1; B amplia muito escopo e quebra compatibilidade | **A** |
| Q19 | Chrome do editor do admin | **A** padrão usa a revisão publicada do admin e aceita `chrome` do host; rascunho do admin só na prévia. **B** chrome reflete o rascunho | A evita que um rascunho ruim torne o editor ilegível; B dá feedback imediato mas arrisca bloquear a edição | **A**, com `chrome` configurável pelo host |
| Q20 | Entrada de cor da marca | **A** sliders OKLCH e campo hex com `fromSrgbHex` aditivo em `./core`. **B** só OKLCH | A facilita informar marca existente; B evita API nova | **A** |
| Q21 | Lista de ações sensíveis | **A** publicar, restaurar com `replace`, migrar com perdas e preset `replace`; migrar sem perdas e restaurar sem `replace` são edição. **B** todas as gravações e presets são sensíveis | A confirma só o irreversível ou público; B gera fadiga de confirmação | **A** |
| Q22 | Faixas dos peers React | **A** peers opcionais `react` e `react-dom` em `^18.2.0 || ^19.0.0`, `@types/react` de desenvolvimento `^19`, matriz com React 19 e smoke com 18. **B** só React 19 (`^19`). **C** fixar 19.2 | A cobre hosts em 18 e 19 com um range amplo; B reduz teste e código mas exclui hosts 18; C é frágil para consumidores | **A** |
| Q23 | Orçamento de bundle, `zod` e bundler | **A** esbuild fixado, ESM de navegador, minificado, gzip -9; orçamento de 6 kB gzip para o código Morphic das entradas públicas novas (`./css` ampliado, `./tailwind`, runtime de `./react` sem React), com `zod` externo e reportado à parte; linha de base = mesmo bundle da 0.5.0 (`toCssVariables`/`applyCssVariables`), reportado total e delta. **B** contar `zod` dentro de 6 kB. **C** só medir e reportar | B pode exigir tirar validação Zod do caminho público e duplicar regras; C não impede crescimento | **A** (técnica; linha de base e regra explícitas; se o total com `zod` passar de 10 kB, reavaliar B) |
| Q24 | Movimento reduzido por mídia, seletor e receita Tailwind | **A** `toCssText` emite mídia por padrão e seletor quando o host pede; `MorphicSurface`/prévia suportam `motion="reduced"` explícito; receita Tailwind com `motion-reduce:` e `data-[morphic-motion=reduced]:`; testes por seletor/atributo sem `emulateMedia`. **B** só `@media` | A permite simular no painel e testar sem mídia emulada, mantendo a mídia como padrão; B cobre só a preferência do sistema | **A** |
| Q25 | Testes de navegador por PR ou só na promoção | **A** Playwright com Chromium fixado em todo PR (fixture, `axe`, protocolo e p95); navegadores adicionais só no ensaio de promoção. **B** todos os testes de navegador só na promoção | A pega regressão de acessibilidade e prévia antes do merge, com custo de CI maior; B alivia PRs mas arrisca regressões tardias | **A** (produto/processo: custo de CI × segurança) |
| Q26 | Adoção pelo Portfolio: condição ou acompanhamento | **A** acompanhamento: M3a tem fixture de referência com a stack (Astro + React + Tailwind v4 + shadcn) e o Portfolio adota depois, sem bloquear M3b/M3c. **B** adoção real do M3a pelo Portfolio como condição para abrir M3b e M3c | A mantém o cronograma e valida na fixture; B prova a integração real antes de investir no editor, mas acopla o cronograma do Morphic ao do Portfolio | **A** (produto: B é defensável se o objetivo for validar o valor no consumidor antes do editor) |
| Q27 | Fixture de integração, Container API e dependências | **A** fixture privada no repositório, lockfile próprio, fora do workspace publicado; Astro, React e Tailwind fixados por lockfile, Container API do Astro fixada pela versão do Astro (alternativa: build estático + inspeção do HTML se a API experimental mudar); dependências de desenvolvimento justificadas no guia. **B** fixture fora do repositório. **C** só Vite + React, sem Astro | A prova SSR/ilhas e fica reproduzível; B não roda na CI; C não prova Astro | **A** (técnica) |

## Manual (inglês)

- **Novos:** `docs/rendering.md` (M3a: CSS com seletores e gramática, atributos, Tailwind, React incluindo `inherit`, Astro, receita shadcn com contraste, fixtures), `docs/editor.md` (M3b: opções, comandos, sessão, token, idiomas, preferências D-029 com escopos e padrões), `docs/design-mcp.md` (M3b: ferramentas, lista e sensíveis, sessão, skill), `docs/preview.md` (M3c: protocolo separado, CSRF, sandbox, origens, `SameSite`, larguras, comparação D-024, acessibilidade e checklist manual WCAG 2.2).
- **Atualizados:** `INDEX.md`, `core.md` (`fromSrgbHex`, se Q20 aprovada), `design.md` (operações MCP deixam de ser planejadas), `releases.md`, `README.md` e `aicontext/desenvolvimento.md` (job de navegador, fixture e justificativa das dependências de desenvolvimento).
- **Inalterados:** `mcp.md`, `publication.md`, `postgres.md` e a spec 004, salvo referências.
- **Instalação:** `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#v0.6.0'` e `react`/`react-dom` no host quando usar `./react` ou `./react/editor`.

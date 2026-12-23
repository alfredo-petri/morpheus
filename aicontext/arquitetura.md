# Arquitetura e decisões

**Implementado na 0.8.0 (M3b da spec 005):** `src/editor` (`./editor`) com `designOptions`, `DESIGN_COMMANDS` (18 comandos, envelope único, ações estáticas e variantes), `resolveEditorPreferences` em camadas host → organização → usuário com catálogos adicionais e rótulos, `createEditorSession` assíncrona com fila FIFO, snapshots congelados, histórico local, gravação, conflitos, reload, presets, restore, migrações registradas só na sessão, tokens de confirmação `session` e `hmac` com `ConfirmationStore`, telemetria de códigos estáveis e o novo código `editor.infrastructure-failed` para falhas de infraestrutura sem mensagem original; `src/mcp` (`./mcp`) com `registerDesignTools` estrutural, catálogo por variante, filtro de descoberta via adaptador do host, skill `morpheus-design` gerada de `src/mcp/skills/morpheus-design/SKILL.md` para `src/mcp/skill.generated.ts` e `dist/skills/morpheus-design/SKILL.md`. Guias públicos: [editor](../docs/editor.md) e [design MCP](../docs/design-mcp.md).

**Implementado na 0.7.0 (M3a da spec 005):** `fromSrgbHex` em `src/core` (inversa das matrizes de `toSrgbHex`, níveis de precisão fixos, sem código de erro novo); `toCssText` e `surfaceAttributes` em `src/css` com validador comum sem Zod em `src/internal/css-values.ts` e gramática restrita de seletores em `src/css/selector.ts`; `src/tailwind` (`defineVariantClasses`/`variantClass`) e o asset `src/tailwind/theme.css` copiado no build; runtime `src/react` sem Zod consumindo os módulos internos de variáveis/atributos; helpers de frontmatter `src/astro`; cobertura exaustiva `tools/colors` (`pnpm test:colors`, 32 shards) e orçamento `tools/bundle` (esbuild ESM min+gzip -9, Zod externo); fixture independente em `fixtures/rendering` (Astro + React + Tailwind v4 + shadcn, Chromium por PR). Guia público: [rendering](../docs/rendering.md).

**Implementado na 0.4.0:** adapter PostgreSQL de referência em `src/postgres` (`./postgres`), sobre um `SqlClient` do host, sem dependência de produção; DDL idempotente com revisões imutáveis por gatilho, rascunho como trava por contexto e outbox na mesma transação. Guia: [postgres](../docs/postgres.md).

**Implementado na 0.3.0:** `diffDesign`, `applyPreset`, `planMigration` e `applyMigration` em `src/core`; portas, serviço, adapter em memória e suíte de conformidade em `src/publication`, exportados como `./publication` e `./publication/conformance`. O [guia de publicação](../docs/publication.md) é o contrato público.

**Implementado na 0.2.0:** núcleo em `src/core` (validação, manifesto de referência, resolução, tokens e contraste) e adapter em `src/css`, compilados para `dist/` e exportados como `./core` e `./css`. Ambos importam só módulos relativos e `zod`; o [manual](../docs/core.md) é o contrato público.

**Implementado na fundação:** leitor MCP local em `tools/docs-mcp`. O diretório público e a skill vêm do checkout consumidor. O leitor recebe a raiz do host somente na inicialização; cada chamada resolve um identificador no catálogo. A versão do manual é a do produto, independente da versão da ferramenta.

**Aprovado para o motor:** separar `core` TypeScript, resolução de tokens, padrões e adapters CSS, React, Tailwind e MCP. O núcleo recebe um contexto de organização e superfície (`public` ou `admin`), registro de padrões e configuração. O contrato externo está no [manual](../docs/design.md).

## Invariantes

- Identidade: tokens semânticos de cor, contraste, fontes, ritmo, raio e movimento. Derivar claro/escuro em OKLCH. Medir contraste nas cores renderizadas. Compatibilidade com [DTCG](https://www.designtokens.org/tr/2025.10/).
- Composição: manifesto tipado com versão, padrões, variantes permitidas, controles e restrições. Resolver defaults → identidade compatível → escolhas do preset → variantes permitidas por seção. Preservar valores inativos. Não alterar textos, traduções ou IDs das seções.
- Publicação: comparação com a revisão-base, validação integral, autorização atual do host e snapshot imutável. Restaurar cria um rascunho. Não confundir `schemaVersion`, versão do pattern, revisão de aparência e SemVer do pacote.
- Adapters: variáveis CSS semânticas (implementadas), classes Tailwind estáticas e mapas de variantes. Integrar renderers reais na prévia. Oferecer controles equivalentes por comando do editor e MCP. Registrar novas ações sensíveis desabilitadas até configuração explícita.

## Decisões

### D-002 · Núcleo de design e adapter CSS (2026-12-20)

Alfredo aprovou a [spec 002](../specs/002-design-core.md#decisões-aprovadas-d-002) e o plano com a opção A em D01–D08. Motivo: reversibilidade apenas com a configuração validada, contrato mínimo e uma única coordenada Git.

- Preferências autocontidas por contexto, padrão e seção; resolvedor puro com sucesso ou erros tipados (D01).
- Hybrid com escolhas próprias que referenciam um padrão concreto por seção, sem recursão (D02). A identidade comum prevalece: requisitos de identidade das origens não se aplicam às seções Hybrid (decisão posterior de Alfredo, 2026-12-20).
- Versões exatas de esquema e padrões; preferências guardadas validadas; obsoletas bloqueadas até migração explícita (D03).
- Cores OKLCH opacas, saída sRGB, pares explícitos; contraste insuficiente rejeitado com diagnóstico, sem ajuste automático (D04). Texto sobre a marca: branco ou preto puro, o de maior contraste (decisão posterior de Alfredo, 2026-12-20).
- Adapter CSS devolve mapas de variáveis por tema e movimento; o host aplica e remove no contêiner da superfície (D05).
- Pacote raiz privado, ESM tipado em `./core` e `./css`, artefatos compilados versionados na tag, `0.2.0` via Changesets; o pacote instala também as dependências do leitor (D06). Isolamento do grafo de imports e custo de instalação são verificados separadamente.
- Manifesto de referência dos três padrões, registrado explicitamente pelo host (D07).
- Modelo de tokens compatível com DTCG 2025.10, sem leitura ou escrita de arquivos DTCG (D08).

### Publicação, presets e migração (2026-12-21)

Alfredo aprovou a [spec 003](../specs/003-design-publication.md#decisões-aprovadas) com todas as recomendações. Motivo: contrato mínimo compatível com a 0.2.0 e com D01/D03, e prova de concorrência real numa entrega própria com banco.

- O núcleo segue sem persistência nem autenticação. `./publication` define as portas (repositório, política, relógio, sink de eventos) e traz um adapter em memória e uma suíte de conformidade exportada. O adapter PostgreSQL de referência saiu na 0.4.0, em `./postgres`.
- Rascunho: um por contexto, com `draftVersion` contínuo. Gravar e publicar são comparar-e-gravar atômicos na porta. Conflito explícito, sem três vias nem rebase.
- Eventos: outbox gravada no commit, tentativa imediata e `relayEvents` só para a infraestrutura do host. Entrega pelo menos uma vez, com deduplicação por organização, superfície e revisão.
- Presets materializados no perfil; migrações de padrão num registro separado do manifesto; novos códigos em uniões próprias; `ERROR_CODES` inalterado.
- Versões de dados guardados: mais antiga que a suportada → `migration.required`; mais nova que a biblioteca → `schema.unsupported-version`.
- A correção das origens do Hybrid exigirem versão sai na 0.3.0, com nota de migração.

### Seguimentos da 0.4.0 (2026-12-21)

Alfredo decidiu os itens 2–4 da [issue #4](https://github.com/alfredo-petri/morpheus/issues/4#issuecomment-7909667806); a [spec 004](../specs/004-design-follow-ups.md) registra a emenda à 003. Motivo: rastreabilidade e não comparar dados que a biblioteca não entende.

- `compare` do serviço confere os dois lados contra o manifesto: versão mais nova → `schema.unsupported-version`, mesmo com os lados iguais. `diffDesign` não muda.
- `restoredFrom` aponta para a restauração mais recente; edições, presets e migrações do rascunho aberto o preservam até a revisão e o evento.
- Na porta, `before` ou `limit` fora de inteiro seguro dão página vazia, com paridade memória × PostgreSQL na suíte de conformidade.
- `effective` com Hybrid ativo: `diffDesign` aceita `{ manifest }` opcional e o `compare` do serviço sempre o passa; perfis das origens usadas pelas seções contam, controle com o mesmo ID no Hybrid prevalece sobre o da origem (no objeto `controls` inteiro, só é efetivo se ao menos um ID não estiver sombreado) e a identidade comum mantém a prioridade. `resolveDesign` e `suspended` não mudam.

### D-040 · Renomear a biblioteca para Morpheus (2026-12-22)

Alfredo decidiu que a biblioteca passa a se chamar Morpheus e que todas as referências vigentes ao nome anterior são substituídas de uma vez, sem aliases nem período de convivência. Motivo: identidade própria do projeto. O escopo do pacote permanece (`@alfredo-petri/morpheus`), assim como a distribuição por tags Git; URLs do repositório passam a apontar para `alfredo-petri/morpheus`. Variáveis CSS `--morpheus-*`, atributos `data-morpheus-*` (quando existirem), identificadores, variáveis de teste e CI, a skill `.agents/skills/morpheus-docs` e os nomes e URIs do MCP acompanham o novo nome.

- Ficam como registros históricos: tags e releases até 0.5.0, as entradas existentes do CHANGELOG, as seções antigas de `docs/releases.md`, as specs 001–004 e o snapshot de compatibilidade da 0.2.0. O teste de compatibilidade normaliza somente os identificadores renomeados antes de comparação.
- Linhas e JSON persistidos não mudam. Configurações, revisões e eventos guardados não contêm o nome; tabelas `design_*`, colunas, chaves de trava (a linha de rascunho), hashes, discriminadores e papéis ficam inalterados. O nome padrão do schema PostgreSQL muda para `morpheus` e localiza os dados: quem usa o schema padrão anterior precisa renomeá-lo antes de aplicar o DDL padrão ou iniciar a 0.6.0, ou continuar passando o nome explicitamente nas duas chamadas; aplicar o DDL padrão antes cria um schema novo vazio, e o guia da 0.6.0 documenta detecção, recuperação e rollback. Papéis e grants existentes acompanham o schema no rename. A extensão DTCG dos tokens passa a ser `io.github.alfredo-petri.morpheus`.
- A 0.6.0 documenta a migração em inglês no manual e declara a quebra de contrato em 0.x.

### M3 (spec 005) — M3a e M3b implementadas; M3c aguarda a próxima revisão

A [spec 005](../specs/005-editor-adapters.md) está em revisão incremental: **M3a (0.7.0) foi aprovada pelo proprietário em 2026-12-22 e implementada**; **M3b (0.8.0) foi convergida nas rodadas 16-19 e implementada neste PR com o código novo `editor.infrastructure-failed` registrado na spec**; M3c (0.9.0) aguarda a próxima revisão. A emenda Q03 à D05 e a API Q20 (`fromSrgbHex`) foram aprovadas com a M3a. **D-029 é princípio vigente de personalização**, decidido por Alfredo; a tabela concreta de preferências de M3b foi entregue e implementada; a parte restante da M3c permanece proposta até a aprovação dessa sub-etapa.

- **Q03 · Emenda à D05 aprovada com a M3a:** `toCssText` (`./css`) aceita seletores do código do host em gramática restrita própria, separada da mídia estruturada (tema escuro também como `@media (prefers-color-scheme: dark)` estruturada para `system`; só-mídia usa `surface` como raiz, `scope.dark.selector` exige `&` e `{}`/media inválida são recusados), sem emitir seletor padrão nem `:root`; `@media (prefers-reduced-motion: reduce)` é piso sempre emitido (`media: false` recusado), com seletor/atributo sempre composto no escopo de `surface` (`scope.reducedMotion.selector` só classe, atributo ou pseudo-classe permitida, sem tipo/`&`/combinadores), e duração inline de `MorpheusSurface`/`surfaceProps` nunca sobrepõe esse piso; `surfaceAttributes` rejeita IDs de controle com `_`/`-` finais e colisões kebab; o validador de fontes aceita exatamente a saída de `toCssVariables` (incluindo maiúsculas entre aspas e intervalo negativo; recusa entre aspas só genéricos em minúsculas exatas). Mantém o princípio da D05 (o host escolhe o contêiner e aplica), ampliando a letra para permitir a folha de estilo do host.
- **Q20 · `fromSrgbHex` aprovado com a M3a em `./core`:** função pura aditiva, sem novo código de erro, entrada `#rrggbb`, retorno de resultado, conversão sRGB→OKLCH somente pela inversa das matrizes/operações de `toSrgbHex`, documentada e testada. A API pública de `./core` da 0.6.0 não muda de comportamento.
- **D-029 · Preferências concretas de M3b/M3c permanecem propostas (princípio já vigente):** a tabela `EditorPreferences` e sua API em `./editor` ficam propostas até a aprovação das sub-etapas correspondentes: fora de `DesignConfig`, em camadas host → organização → usuário, com escopos, valores permitidos, padrão recomendado, validação, fallback e testes de padrão, override e inválido; garantias de contraste AA, movimento reduzido do sistema, isolamento, autorização e confirmação prevalecem sobre qualquer preferência. Preferências de usuário são alteradas pela API tipada `EditorSession.updatePreferences` (com callback de persistência do host e opções travadas respeitadas) e `session.preferences()` é a fonte única de locale, tema e movimento para UI, MCP, `navigate` e `submitStructural`, com `ResolvedEditorPreferences.effective` (`theme`/`motion`/`previewTheme`/`previewMotion`; `inheritedTheme`/`updateInheritedTheme` resolve `theme:"inherit"` e sem ele cai em `system`, `systemReducedMotion`/`updateSystemReducedMotion` aplica o piso, só `previewTheme:"editor"` segue `effective.theme`), `ResolvedEditorPreferences.labels` (`HostManifestLabels`) com fallback determinístico catálogo/ID e `persistUser` recebendo `UserPreferenceValues` completo; `EditorState.baseline`/`published` mantêm a configuração persistida e o retrato publicado para a UI/chrome até `save`/`publish`/`reload`, e `dirty`/histórico/`localRevision` são definidos por origem e comando. Na prévia em origem própria, o host deriva `previewTheme` (`light`/`dark`/`system`, com `inherit` vindo de `inheritedTheme` da sessão) e `previewMotion` das preferências resolvidas, e o servidor renderiza `data-morpheus-theme`, a classe `dark` só em `dark` e `data-morpheus-motion` no `<html>` do iframe no primeiro paint (GET/POST), sem `localStorage` do admin ou do site; `system` resolve o tema por `@media (prefers-color-scheme: dark)` e `@media (prefers-reduced-motion: reduce)` é piso sempre emitido mesmo com `full` (atributo só reduz mais); `PreviewUpdate` leva os quatro conjuntos `light`/`dark` × `full`/`reduced` de `toCssVariables` sem `--morpheus-control-*` e `rangeControls` separado, e o cliente escolhe/reaplica o conjunto efetivo por theme/prefers-color-scheme e piso prefers-reduced-motion (sem seguir automaticamente o tema do editor). Reaproveita os controles e tokens existentes, sem duplicar implementação.

## Por que separar

2026-12-20: repositório próprio desde o início para não impor banco, estilos ou framework do consumidor. O módulo `/tema` de `@nandobfer/integracoes` é candidato a adapter opcional; avaliar por testes antes de importar. O leitor documental nasce aqui para evitar três cópias do mesmo protocolo, fora do núcleo visual.

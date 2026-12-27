# 002 — Núcleo de design e primeiro adapter CSS

**Estado: aprovada por Alfredo na decisão D-002 (2026-12-20); implementada para a 0.2.0, aguardando revisão e autorização de release.** Especificação e plano aprovados com a opção A em D01–D08; a governança não apontou bloqueantes. As observações de governança foram incorporadas em C7–C9. Mudanças de contrato posteriores exigem nova decisão registrada aqui e na [arquitetura](../aicontext/arquitetura.md#decisões).

## Objetivo e limites

Um host deve poder trocar o padrão de uma página, obter tokens e variantes válidos para a superfície e voltar ao desenho anterior sem reconstruir preferências nem regravar conteúdo.

- **Vigente:** a [constituição](../constitution.md), a [arquitetura aprovada](../aicontext/arquitetura.md) e o [contrato de design](../docs/design.md) definem a separação dos domínios, os padrões e as invariantes. A [001](001-foundation.md#próxima-fatia) fixa o primeiro teste. A [0.1.0](../docs/releases.md) entrega somente o leitor documental e a skill.
- **Nesta entrega:** TypeScript estrito independente de framework, validação em tempo de execução, manifesto tipado, resolução reversível, tokens semânticos claro/escuro, contraste, saída CSS, consumo por tag Git e manual da mesma versão.
- **Fora:** editor, componentes, renderers, prévia, adapters React, Astro ou Tailwind, comandos de design no MCP, persistência, autenticação e operações de publicação. Teclado, foco real, idiomas, responsividade e custo de renderização exigem validação na integração visual. O núcleo não certifica a página.

## Linguagem e invariantes de domínio

| Domínio | Termos e regras |
| --- | --- |
| Contexto | A chave é o par organização e superfície (`public` ou `admin`). O host fornece o contexto confiável. Nem a identidade nem as preferências de outro par podem servir de fallback. |
| Identidade | Intenção de marca compartilhada pelos padrões da página: cores, contraste, fontes, ritmo, raio e movimento. Token semântico nomeia uma função; paleta é sua realização em um tema. Derivar valores não modifica a intenção. |
| Composição | Padrão define possibilidades; preset reúne escolhas; seção é uma instância identificada pelo host; variante é uma alternativa de apresentação permitida nessa seção. O manifesto descreve capacidades, controles e restrições. Preferência guardada e escolha efetiva são dados distintos. |
| Publicação | A resolução é uma projeção, não uma revisão. O host conserva autorização atual, comparação com a revisão-base, validação integral e snapshot imutável. Restaurar uma revisão cria rascunho; voltar a um padrão apenas reativa escolhas. |

## Decisões aprovadas (D-002)

Cada linha registra a opção aprovada, o motivo e os critérios afetados. A alternativa B fica como registro do impacto rejeitado.

| ID | Aprovado: opção A | Motivo | Alternativa B rejeitada | Aplicação |
| --- | --- | --- | --- | --- |
| D01 | Configuração autocontida por contexto, com preferências por padrão e seção; resolvedor puro retorna sucesso ou erros tipados. | A volta a um padrão depende só da configuração validada, sem porta extra do host. | Perfis separados no host e seleção completa a cada troca. | C1, C4 |
| D02 | Hybrid guarda escolhas próprias e referencia um padrão concreto por seção. | Editar uma seção Hybrid não altera a volta a Editorial ou Product. | Reutilizar as preferências dos padrões de origem. | C1–C3 |
| D03 | Versões exatas de esquema e padrões; escolhas guardadas também são validadas; configuração obsoleta fica bloqueada até migração explícita. | Evita revalidação tardia e política de compatibilidade de intervalos. | Intervalos compatíveis e revalidação ao reativar. | C2, C4, C8 |
| D04 | Cores opacas OKLCH, saída sRGB, pares semânticos explícitos e erro com diagnóstico se o contraste falhar. | Não altera a marca sem tolerância aprovada. | Ajuste automático de luminosidade dentro de limites. | C5, C6 |
| D05 | Adapter devolve mapas de variáveis CSS por tema e movimento; o host aplica e remove no limite da superfície. | Não fixa seletores, marcação nem cascata do host. | Folha de estilo com seletores e media queries predefinidos. | C6, C7 |
| D06 | Pacote raiz `private: true` com entradas ESM tipadas para núcleo e CSS e artefatos compilados na tag; instala também as dependências do leitor. Versão `0.2.0` via Changesets e tag Git. | Mantém uma coordenada Git e uma versão; o custo de instalação é documentado. | Pacotes separados de runtime e leitor. | C7–C9 |
| D07 | Manifesto de referência dos três padrões, registrado explicitamente pelo host. | Exemplo e testes usam o mesmo manifesto que o consumidor. | Host fornece todo o manifesto. | C1–C3, C8 |
| D08 | Compatibilidade DTCG no modelo de tokens, com mapeamento verificável; sem intercâmbio de arquivos. | Limita o contrato ao modelo tipado. | Leitura e escrita de arquivos DTCG com referências. | C5, C8 |

## Contratos

### Fronteira e resolução

Superfície pública por D01, D05 e D06: `resolveDesign` em `@alfredo-petri/morphic/core` e `toCssVariables` em `@alfredo-petri/morphic/css`. Nomes, formatos de dados, códigos de erro e nomes CSS publicados no manual passam a exigir testes de compatibilidade.

1. O host entrega contexto, registro de capacidades (IDs de seção, tipos e recursos disponíveis), manifesto e configuração declarativa. A configuração contém `schemaVersion`, chave de contexto, identidade, padrão ativo, versões dos padrões usados e preferências por padrão e ID de seção. Textos, traduções, ordem e renderers pertencem ao host.
2. Validar na fronteira confiável antes de resolver, inclusive dados desserializados. Verificar forma, campos, versões, contexto, unicidade e referências, enums, intervalos, pares de fontes disponíveis e restrições entre controles. Recusar código, CSS livre, IDs desconhecidos e valores não finitos. Tipos estáticos não substituem essa validação.
3. Aplicar defaults do manifesto → identidade compatível → escolhas do preset → variantes permitidas por seção. Defaults preenchem ausências, nunca corrigem silenciosamente uma escolha inválida. Um preset não sobrescreve a marca. Uma identidade incompatível produz conflito explícito.
4. Retornar, sem mutação ou estado global, sucesso com contexto, tokens, variantes por ID, controles aplicáveis e preferências suspensas identificáveis, ou falha com lista de código estável, caminho e motivo estruturado. Sem resultado parcial aplicável. O host localiza mensagens e pode medir resultado e códigos sem coletor no núcleo nem exposição de entradas privadas.

### Manifesto e troca

O manifesto declara por padrão ID, versão, defaults, tipos de seção, variantes, controles com domínio de valores e restrições declarativas. O registro do host limita o que pode ser renderizado. Rejeitar defaults impossíveis, referências ausentes e interseção vazia. Expor apenas controles aplicáveis.

- **Technical Editorial:** hero tipográfico, projetos em lista, largura de leitura e movimento sutil.
- **Product Engineering:** hero de destaque ou textual, projetos em grade ou bento, densidade responsiva e efeitos de prévia.
- **Hybrid:** para cada seção, validar a escolha contra o padrão de origem e as capacidades do host. Sem referência recursiva a Hybrid. Tipografia e ritmo comuns prevalecem sobre os locais.

Exemplo: `projects` em bento é válido no perfil Product. Ativar Editorial deixa esse valor guardado e resolve lista. Pedir bento **no perfil Editorial** é erro. Voltar a Product recupera bento; o host não deve salvar a projeção efetiva por cima dos perfis.

### Tokens, contraste e CSS

Tokens tipados de fundo, texto, marca, texto sobre marca, indicador de foco, fontes, espaço, raio e duração. Mapear tipo e valor para [DTCG 2025.10](https://www.designtokens.org/tr/2025.10/) com amostras de cor OKLCH, dimensão e duração. Documentar a correspondência e os limites de suporte.

Derivar duas paletas determinísticas em OKLCH a partir da mesma identidade. Por D04, reduzir croma até caber em sRGB mantendo luminosidade e matiz, converter e quantizar uma vez. Medir a luminância relativa dos canais sRGB finais linearizados e comparar `(Lmaior + 0,05) / (Lmenor + 0,05)` sem arredondar a razão. O adapter deve serializar essas mesmas cores. Testar texto/fundo e texto sobre marca/marca (4,5:1; 3:1 só para texto identificado como grande) e indicadores essenciais contra cada fundo adjacente (3:1), em ambos os temas. Fundos arbitrários e transparência exigiriam composição conhecida.

O adapter aceita somente resolução válida. Usar nomes semânticos estáveis com prefixo `--morphic-`, unidades por tipo e fontes a partir de IDs registrados. Sem seletor global, interpolação de CSS do usuário ou dependência de DOM. O host escolhe tema e movimento reduzido, substitui o conjunto anterior no contêiner correspondente e evita herança entre superfícies. O modo reduzido suprime movimento não essencial.

### Contrato implementado

O contrato público está no [manual do núcleo](../docs/core.md); aqui ficam as escolhas feitas dentro de D-002 durante a implementação:

- Erros do contexto confiável usam `context.invalid`, para não se confundir com `config.context`; a lista publicada é `ERROR_CODES`, comparada ao manual por [teste](../test/manual.test.ts).
- Um default só é exigido do renderer quando o padrão ativo o usa; o perfil pode escolher outra variante desenhável. O manifesto continua rejeitando interseção vazia.
- Pares medidos: texto/fundo e texto sobre marca/marca (4,5:1), marca como texto grande sobre o fundo (3:1) e foco sobre o fundo (3:1). O host desenha o foco com afastamento, para que toque apenas o fundo. O texto sobre a marca é o branco ou o preto puro (`#000000`) de maior contraste, sem alterar a marca (decisão de Alfredo, 2026-12-20, no lugar de `#0b0b0b`, que reprovava marcas como `oklch(0.595 0.15 350)` por 4,498:1).
- Hybrid tem controles próprios (`readingWidth`); os perfis das origens ficam suspensos.
- No Hybrid prevalece a identidade comum (decisão aprovada por Alfredo, 2026-12-20): seções de origem Editorial ou Product não aplicam os requisitos de identidade do padrão de origem, como o raio máximo 16 do Editorial; valem a identidade e o ritmo comuns. Esses requisitos só valem com o padrão concreto ativo. Evidência: [hybrid](../test/hybrid.test.ts).
- O adapter revalida forma e contraste da resolução, emite só controles de intervalo do padrão ativo (`--morphic-control-<id>`) e oferece `applyCssVariables` sobre um alvo estrutural, sem DOM.
- `dist/` versionado na raiz por exceção do `.gitignore`; `files` limita a instalação a `dist/`. Sem a chave `packages` vazia em `pnpm-workspace.yaml`, o Changesets reconhece o pacote raiz.

## Critérios de aceite

- [x] **C1 · Primeiro teste Vitest.** Fixar contexto, identidade e dois perfis com escolhas diferentes dos defaults (largura de leitura personalizada e bento em vez de grade). Resolver Editorial → Product → Editorial mudando só a seleção. Verificar que Product efetivamente aplica bento, suspende a preferência editorial de leitura e preserva a identidade. Na volta, comparar a preferência, tokens de identidade e composição com o primeiro resultado; verificar perfis intactos e repetir a ida para recuperar bento. Evidência: [switching](../test/switching.test.ts).
- [x] **C2 · Restrições.** Contrastar bento suspenso com bento solicitado em Editorial. Rejeitar também manifesto inconsistente, controle incompatível, fonte ausente e entrada fora do esquema, com motivo e caminho verificáveis, sem CSS nem perda de dados. Evidência: [constraints](../test/constraints.test.ts).
- [x] **C3 · Hybrid.** Combinar hero Product, artigos Editorial e projetos bento, com uma marca, tipografia e ritmo comuns. Preservar IDs, ordem, textos e traduções da página fictícia. Rejeitar ciclo ou variante não oferecida pelo renderer. Voltar de Editorial e recuperar a composição mista. Evidência: [hybrid](../test/hybrid.test.ts).
- [x] **C4 · Isolamento.** Intercalar duas organizações e ambas as superfícies com os mesmos IDs. Repetir uma resolução e obter o mesmo resultado, sem mutação. Recusar divergência em qualquer parte da chave e versões não suportadas. Evidência: [isolation](../test/isolation.test.ts).
- [x] **C5 · Paletas.** Verificar claro e escuro com vetores de referência independentes, inclusive cor fora de gamut. Conferir os valores tipados DTCG e a preservação da cor de origem. Recusar componentes inválidos. Evidência: [palettes](../test/palettes.test.ts).
- [x] **C6 · WCAG 2.2 AA.** Recalcular contraste das cores emitidas. Na comparação numérica, cobrir igualdade e valores logo abaixo de cada limiar, inclusive razão que arredondaria para aprovação. Uma falha só no escuro deve identificar tema e par e impedir sucesso. Evidência: [contrast](../test/contrast.test.ts).
- [x] **C7 · Adapter.** Aplicar os mapas a duas superfícies isoladas, alternar tema e movimento em uma e verificar a outra intacta. Conferir ausência de propriedades obsoletas, valores livres e efeitos globais. Consumir sem framework, navegador ou servidor MCP. Distinguir o isolamento do grafo de imports (núcleo e adapter não importam SDK MCP, sistema de arquivos nem framework, verificado nas fontes e nos artefatos) do custo de dependências instaladas pelo pacote raiz (D06), medido no ensaio de C9 e documentado. Evidência: [css](../test/css.test.ts) e [ensaio](../tools/release/rehearse.ts).
- [x] **C8 · Compatibilidade e manual.** Manter o leitor da 0.1.0 funcional, executar o exemplo documentado e demonstrar leitura integral do manual inglês da versão por ID e URI com cliente MCP real ([teste stdio](../tools/docs-mcp/server.test.ts)) e links, âncoras e catálogos completos ([teste de links](../tools/docs-mcp/links.test.ts)). Evidência: [manual](../test/manual.test.ts), stdio e links.
- [x] **C9 · Distribuição.** Instalar via pnpm por tag Git em projeto limpo, verificar tipos e executar resolução e geração CSS pelo contrato público; reproduzir com lockfile congelado. Confirmar versão, nota e conteúdo da tag. Comprovar que JavaScript e declarações pertencem à árvore do commit promovido, apesar da regra geral que ignora `dist/`: build limpo sem diferença em relação ao versionado e arquivos presentes na árvore da tag e na instalação. Listar as dependências de produção instaladas (custo de D06), separadamente do grafo de imports de C7. Evidência: [verificação](../tools/release/check.ts), [ensaio](../tools/release/rehearse.ts) e [CI](../.github/workflows/package.yml).

## Plano técnico e tarefas

1. **C1 primeiro:** escrever o teste de comportamento e observar falha pela ausência da restauração. Incluir a recusa da combinação incompatível da [001](001-foundation.md#próxima-fatia). Registrar a evidência antes de implementar o resolvedor ou CSS. A cada tarefa, repetir falha pelo motivo esperado → implementação mínima → refatoração.
2. **C1–C4:** separar contratos puros, validação, manifesto e resolução. Incluir fontes e testes na verificação TypeScript estrita, hoje restrita a `tools/`. Usar entradas congeladas nos testes; verificar resultado e não detalhes internos.
3. **C5–C7:** testar primeiro os vetores de cor e limites; implementar tokens, depois o adapter independente. Verificar o contrato de saída, não snapshots de formatação. Justificar dependências e manter SDK, sistema de arquivos e framework fora do grafo de imports do núcleo.
4. **C8:** registrar decisões aprovadas na [arquitetura](../aicontext/arquitetura.md). Atualizar README, [índice público](../docs/INDEX.md), contrato e migração em inglês. Incluir instalação, imports, exemplo reversível, restrições, códigos, escopo CSS, limites e recursos ainda planejados. Preservar IDs, ferramentas, URIs e skill do [MCP](../docs/mcp.md). Conferir `docs_version`, catálogo, busca, seções, links e 100% de `docs/**/*.md` pelo [teste stdio](../tools/docs-mcp/server.test.ts) e pelo [teste de links](../tools/docs-mcp/links.test.ts).
5. **C9:** preparar exports, JavaScript e declarações consumíveis sem transpilar TypeScript de dependências. Verificar a inclusão dos artefatos apesar de `dist/` ignorado. Usar Changesets para incremento SemVer e nota em inglês, verificando o versionamento do pacote privado e a correspondência entre manifesto, changelog e manual. Sem publicação no registro.

## Migração, CI e promoção

Não há configuração visual publicada na 0.1.0 a migrar. O leitor continua utilizável pelo checkout; adotar o núcleo é opcional. Distinguir `schemaVersion` (configuração), versão de cada padrão (regras), revisão por contexto (host) e SemVer da biblioteca. Para mudanças futuras, testar amostras da versão anterior, documentar conversão e incompatibilidades, preservar o original e exigir confirmação para mudanças irreversíveis. Reverter o pacote pelo pin anterior não reverte revisões do host.

Ampliar a [CI do pacote](../.github/workflows/package.yml) em Node 26 e pnpm 11.8.0: `pnpm install --frozen-lockfile`, `pnpm type-check`, `pnpm test`, build, verificação do Changeset ou versão preparada e ensaio de consumo. Antes da promoção, testar o commit candidato por tag de ensaio em repositório Git temporário isolado. Em diretório limpo fora do workspace, sem links locais nem dependências de desenvolvimento do produtor, instalar a referência Git, importar as entradas públicas, verificar tipos, executar o exemplo e reinstalar com lockfile congelado.

Somente após CI verde e autorização de release, promover o mesmo commit com tag imutável `vX.Y.Z`. Repetir o ensaio de D06 com `pnpm add 'git+https://github.com/alfredo-petri/morphic.git#vX.Y.Z'` substituindo `vX.Y.Z` pela tag real; conferir SHA e versão instalada. Nunca mover uma tag. Publicar um tema não gera release da biblioteca.

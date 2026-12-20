# Arquitetura e decisões

**Implementado na fundação:** leitor MCP local em `tools/docs-mcp`. O diretório público e a skill vêm do checkout consumidor. O leitor recebe a raiz do host somente na inicialização; cada chamada resolve um identificador no catálogo. A versão do manual é a do produto, independente da versão da ferramenta.

**Aprovado para o motor:** separar `core` TypeScript, resolução de tokens, padrões e adapters CSS, React, Tailwind e MCP. O núcleo recebe um contexto de organização e superfície (`public` ou `admin`), registro de padrões e configuração. O contrato externo está no [manual](../docs/design.md).

## Invariantes a implementar

- Identidade: tokens semânticos de cor, contraste, fontes, ritmo, raio e movimento. Derivar claro/escuro em OKLCH. Medir contraste nas cores renderizadas. Compatibilidade com [DTCG](https://www.designtokens.org/tr/2025.10/).
- Composição: manifesto tipado com versão, padrões, variantes permitidas, controles e restrições. Resolver defaults → identidade compatível → escolhas do preset → variantes permitidas por seção. Preservar valores inativos. Não alterar textos, traduções ou IDs das seções.
- Publicação: comparação com a revisão-base, validação integral, autorização atual do host e snapshot imutável. Restaurar cria um rascunho. Não confundir `schemaVersion`, versão do pattern, revisão de aparência e SemVer do pacote.
- Adapters: variáveis CSS semânticas, classes Tailwind estáticas e mapas de variantes. Integrar renderers reais na prévia. Oferecer controles equivalentes por comando do editor e MCP. Registrar novas ações sensíveis desabilitadas até configuração explícita.

## Por que separar

2026-12-20: repositório próprio desde o início para não impor banco, estilos ou framework do consumidor. O módulo `/tema` de `@nandobfer/integracoes` é candidato a adapter opcional; avaliar por testes antes de importar. O leitor documental nasce aqui para evitar três cópias do mesmo protocolo, fora do núcleo visual.

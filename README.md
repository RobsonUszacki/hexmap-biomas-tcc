# Geração e Regeneração Procedural de Mapas Hexagonais 2D de Biomas para RPG de Mesa

Ferramenta web que gera e regenera parcialmente mapas hexagonais de biomas para a preparação de cenários de RPG de mesa. Este repositório tem o código-fonte, o executável e a monografia do Trabalho de Conclusão de Curso.

**[Abrir o gerador no navegador](https://hexmap.robsonuszacki.dev/)**

![Mapa gerado na aplicação, com costa, florestas, rios e montanhas nevadas ao lado dos controles de geração.](docs/images/mapa-hexagonal-de-biomas.webp)

| | |
|---|---|
| **Autor** | Robson Lopes Uszacki |
| **Orientador** | Prof. Dr. Márcio Sarroglia Pinho |
| **Curso** | Bacharelado em Ciência da Computação, Escola Politécnica |
| **Instituição** | Pontifícia Universidade Católica do Rio Grande do Sul (PUCRS) |
| **Ano** | 2026 |
| **Monografia** | [TCCII-RobsonUszacki.pdf](TCCII-RobsonUszacki.pdf) |
| **Licença do código** | [Apache 2.0](LICENSE) |

## Sumário

- [Sobre o trabalho](#sobre-o-trabalho)
- [Executar](#executar)
- [Como usar](#como-usar)
- [Como a geração funciona](#como-a-geração-funciona)
- [Arquitetura e estrutura do código](#arquitetura-e-estrutura-do-código)
- [Compilar a partir do código](#compilar-a-partir-do-código)
- [API](#api)
- [Testes](#testes)
- [Avaliação de plausibilidade](#avaliação-de-plausibilidade)
- [Desempenho](#desempenho)
- [Limitações conhecidas](#limitações-conhecidas)
- [Como citar](#como-citar)
- [Licença](#licença)

## Sobre o trabalho

A geração procedural de conteúdo, isto é, a criação de conteúdo por procedimentos computacionais, reduz o esforço de produzir jogos e simulações, mas é difícil modificar um mapa gerado mantendo partes já definidas e alterando apenas áreas específicas. Este trabalho desenvolveu uma ferramenta web que gera e regenera parcialmente mapas hexagonais 2D de biomas, isto é, mapas em que cada hexágono recebe um tipo de paisagem, como floresta ou deserto.

O mapa é uma grade de hexágonos, chamados de células, guardada entre as operações. Cada célula guarda três campos ambientais (altitude, temperatura e umidade), produzidos por funções de ruído a partir de uma semente, número que permite repetir o mesmo mapa. O ponto central é a **regeneração parcial**: gerar de novo só a área selecionada, sem alterar o bioma das células preservadas, com a **continuidade de fronteira** aproximando os campos da área nova dos do entorno. O usuário também pode pintar, apagar e preservar células e expandir a grade em qualquer direção.

Os parâmetros internos do gerador foram escolhidos comparando mapas gerados com áreas reais do mesmo tamanho (dados do WorldClim, hexágonos de 10 km). O mapa pode ser salvo num arquivo de projeto, para continuar a edição, e exportado como imagem, modelo 3D e pacote para mesas virtuais.

**Biomas:** Água, Planície, Floresta, Pântano, Deserto, Montanha, Pico Nevado, Tundra, Taiga e Selva.

## Executar

### Windows, sem instalar nada

1. Baixe este repositório (botão **Code → Download ZIP** no GitHub, ou `git clone`) e extraia.
2. Dê dois cliques em `server.exe`, na raiz da pasta.
3. O navegador padrão abre em `http://localhost:8080`; se não abrir, acesse esse endereço manualmente.
4. Para encerrar, feche a janela do console do `server.exe`.

O `server.exe` (Windows, 64 bits) contém o backend e a página do frontend já compilada: atende a página e a API na mesma porta, sem precisar de Go nem de Node.js. A porta 8080 precisa estar livre. Nada é gravado no servidor: projetos são salvos e abertos como arquivos JSON pelo próprio navegador. O Windows SmartScreen pode avisar que o executável não é assinado; nesse caso, use **Mais informações → Executar assim mesmo**.

### Outros sistemas

Compile a partir do código (seção [Compilar](#compilar-a-partir-do-código)); só é preciso Go e Node.js.

## Como usar

A tela tem o mapa no centro e o painel de controles ao lado.

**Gerar.** Defina largura, altura (2 a 150 hexágonos por lado), orientação dos hexágonos e semente na aba *Grade*, e clique em **Gerar**. A mesma semente com os mesmos controles gera sempre o mesmo mapa.

**Controles do ambiente.** Na aba *Ambiente*:

| Controle | Efeito |
|---|---|
| Nível de temperatura | De 0 (frio) a 1 (quente); muda os biomas sem mudar o relevo |
| Nível de umidade | De 0 (seco) a 1 (úmido) |
| Tamanho das regiões | De regiões de bioma pequenas a grandes |
| Quantidade de rios | Em 0, nenhum; quanto maior, menor a área drenada a partir da qual um rio começa |
| Integração | Quanto uma célula pintada puxa os campos das vizinhas e quanto a área regenerada se aproxima do entorno |
| Biomas permitidos | Desligar um bioma troca só as células dele pelos biomas permitidos em volta, o que melhor combina com os campos de cada célula |

**Editar.** Com a ferramenta **Pintar**, o clique esquerdo pinta a célula com o bioma escolhido e a preserva (contorno âmbar); o direito apaga. Com **Selecionar**, clique ou arraste para marcar células (contorno tracejado azul); o botão principal passa a **Regenerar seleção agora**, que gera de novo só essas células, e **Preservar seleção** protege as células marcadas. A grade pode ser aumentada em qualquer lado sem alterar as células existentes. **Ctrl+Z** desfaz.

**Visualizar.** O mapa pode ser visto em hexágonos, no estilo ilustrado (litoral, florestas e montanhas desenhados) ou em 3D, com exagero de altura ajustável. A roda do mouse dá zoom no cursor; botão do meio, Espaço + arrastar ou arrastar o fundo movem o mapa.

**Salvar e exportar.** O projeto é salvo e aberto como arquivo `.json`. O mapa pode ser exportado como PNG, SVG, modelo 3D (`.glb`) e para mesas virtuais (Foundry VTT 13, Fantasy Grounds Unity em modo experimental, e imagem para Owlbear Rodeo e Roll20).

## Como a geração funciona

O pipeline (`procgen.Generate`, em `server/internal/procgen/generate.go`) roda sobre as células disponíveis da área: as da seleção, ou todas, menos as preservadas. As demais servem de vizinhas fixas.

1. **Semente.** Se a semente gera um mapa em que um só bioma cobre mais de 70% da grade, outra é sorteada (`VariedSeed`), porque áreas reais com um só bioma são raras.
2. **Campos ambientais.** Altitude, temperatura e umidade vêm de ruído de Perlin melhorado em várias oitavas (fBm) e de ruído de Worley, amostrados na posição de cada célula e por isso estáveis entre gerações.
3. **Influência das células pintadas.** Uma célula pintada se aproxima das faixas do seu bioma, na medida da integração, e puxa os campos das vizinhas para valores compatíveis, num raio também definido pela integração.
4. **Latitude e efeito orográfico.** Uma faixa norte–sul ordena a temperatura, e a altitude e a costa a corrigem (a temperatura cai com a altitude), com pesos calibrados contra os dados reais.
5. **Encaixe da pintada e continuidade de fronteira.** As células pintadas são encaixadas por inteiro nas faixas do seu bioma e, numa regeneração parcial, os campos da área nova são aproximados dos campos das células do entorno, para que a borda não fique visível.
6. **Classificação em biomas.** Faixas de altitude, temperatura e umidade definem o bioma de cada célula; a Montanha fria vira Pico Nevado.
7. **Restrições de vizinhança.** Pares de biomas proibidos lado a lado são corrigidos por reclassificação iterativa, e o resultado é validado. As células de biomas desligados passam aos biomas permitidos em volta, e as regiões contíguas de mesmo bioma são numeradas.
8. **Rios.** Traçados por cima do mapa pronto: cada célula escoa para a vizinha mais baixa, os cursos se juntam e terminam na Água ou na borda, e um rio começa onde a área drenada atinge o limite dado pela quantidade de rios. Os rios não alteram nenhum hexágono.

Os detalhes, com as figuras de cada etapa, estão nos capítulos 4 e 5 da [monografia](TCCII-RobsonUszacki.pdf).

## Arquitetura e estrutura do código

O backend em Go é uma API HTTP *stateless*: cada pedido traz o projeto inteiro em JSON e recebe de volta o resultado. O frontend em React desenha o mapa, guarda o histórico de edição e salva os projetos no navegador.

```
server.exe                Executável pronto para Windows (backend + página embutida)
TCCII-RobsonUszacki.pdf   Monografia
server/                   Backend em Go
  cmd/server                Ponto de entrada e handlers HTTP; web.go embute a página no executável
  cmd/realism               Avaliação de plausibilidade contra dados reais (WorldClim)
    out/clima10km/            Receitas medidas usadas pelo aplicativo
  internal/hexmap           Grade hexagonal (coordenadas axiais), células, regiões, projeto em JSON
  internal/procgen          Pipeline de geração: campos, influência, latitude, efeito orográfico,
                            continuidade de fronteira, reconciliação, validação, rios, receitas
    classify/                 Classificação dos campos em biomas e regras de transição
    noise/                    Ruído de Perlin, fBm, Worley e gerador pseudoaleatório com semente
web/                      Frontend em React + TypeScript + Vite
  src/api                   Cliente HTTP do backend
  src/domain                Tipos do domínio, layout axial→pixel, rios, exportações (PNG, SVG, GLB, VTT)
  src/components            Mapa 2D (SVG e canvas ilustrado), vista 3D, painéis e diálogos
  src/rendering             Mapa ilustrado: regiões, arestas compartilhadas, litoral, florestas, montanhas
  src/hooks                 Geração com espera, histórico (desfazer), tema do sistema
```

**Tecnologias:** Go 1.25 (só a biblioteca padrão), React 19, TypeScript 6, Vite 8, Vitest e oxlint. A vista 3D e a exportação GLB são feitas sem bibliotecas externas.

## Compilar a partir do código

Requisitos: [Go 1.25+](https://go.dev/dl/) e [Node.js 22+](https://nodejs.org/) (com npm).

### Modo de desenvolvimento

Num terminal, a API em `http://localhost:8080`:

```
cd server
go run ./cmd/server
```

Noutro terminal, a página em `http://localhost:5173`:

```
cd web
npm install
npm run dev
```

O frontend usa o backend em `http://localhost:8080`; outro endereço pode ser dado pela variável de ambiente `VITE_API_BASE` (por exemplo num arquivo `web/.env.local`).

### Gerar o executável

A página compilada vai para `server/cmd/server/web/` e é embutida pela tag de compilação `embedweb`; sem essa tag, o servidor atende só a API.

```
cd web
npm install
npm run build -- --outDir ../server/cmd/server/web --emptyOutDir
cd ../server
go build -tags embedweb -trimpath -ldflags "-s -w" -o ../server.exe ./cmd/server
```

Para outro sistema, defina `GOOS`/`GOARCH` antes do `go build` (por exemplo `GOOS=linux GOARCH=amd64`, com saída `../server`); nesse caso o navegador não abre sozinho e o endereço é mostrado no terminal.

### Hospedar a versão web

No Render, crie um Web Service com runtime **Docker**, usando a raiz do repositório e o `Dockerfile` incluído. Use `/healthz` como caminho da verificação de saúde. O servidor lê `PORT` da plataforma e entrega a interface e a API no mesmo endereço HTTPS. Projetos continuam sendo salvos como arquivos no navegador.

## API

| Método e rota | Descrição |
|---|---|
| `POST /projects/generate` | Roda o pipeline de geração; com `selection`, regenera só uma área e a resposta traz apenas `changedCells` |
| `POST /projects/expand` | Aumenta a grade em qualquer lado (`left`, `top`, `right`, `bottom`) sem alterar as células existentes |

O corpo é o projeto em JSON, o mesmo formato do arquivo salvo pela interface. No modo hospedado, as rotas são usadas pela interface na mesma origem e aceitam até duas operações de mapa simultâneas. O CORS é habilitado no modo de desenvolvimento com React e Go em portas separadas.

## Testes

```
cd server
go vet ./...
go test ./...

cd ../web
npx tsc --noEmit -p tsconfig.app.json
npm test
npm run lint
```

Os testes do backend cobrem, entre outros, a regra central da regeneração parcial: em grades com situações conhecidas, as células preservadas e as de fora da seleção mantêm o bioma (seção 6.4 da monografia).

## Avaliação de plausibilidade

`server/cmd/realism` compara 300 mapas gerados com 300 recortes do WorldClim 2.1 classificados pelas mesmas regras, pela média do D de Kolmogorov-Smirnov em 20 medidas (seção 6.5 da monografia). O aplicativo usa as receitas medidas em `server/cmd/realism/out/clima10km/receita_10km_{t0,temperada,t1}.json`, conferidas pelo teste `TestAppParamsMatchRecipe`.

Os dados do WorldClim não acompanham o repositório (vários GB). Para refazer a avaliação, baixe-os de `https://geodata.ucdavis.edu/climate/worldclim/2_1/base/` e converta-os com `prep.py` (5′) e `prep30.py` (30″), conforme o cabeçalho de cada script. A medição citada no texto, para a receita temperada, roda a partir de `server/`:

```
go run ./cmd/realism -confirm lista_temperada.json -clima 2 -sweep-scale 10 -n 300 \
  -diverse 0.15 -min-biomes 3 -remap-diverse -varied \
  -varied-sonda cmd/realism/out/clima10km/receita_10km_temperada.json \
  -fine-data <pasta dos dados a 30"> -workers 2 -out <pasta de saída>
```

`lista_temperada.json` tem o formato `[{"parametros": <conteúdo da receita>, "rotulo": "temperada"}]`; para t=0 e t=1 use `-clima 1` e `-clima 3` com as receitas correspondentes. Resultado (sementes 100 001 a 100 300, recortes não usados na calibração; quanto menor o D, mais parecidos os mapas):

| | t=0 (fria) | t=0,5 (temperada) | t=1 (quente) |
|---|---|---|---|
| receita do aplicativo | 0,195 | 0,169 | 0,136 |
| parâmetros padrão (`DefaultParams`) | 0,544 | 0,469 | 0,431 |

Uma avaliação completa usa muita memória (até 11 GB com 8 workers): rode uma por vez, com `GOMEMLIMIT=6GiB`.

## Desempenho

Medido com AMD Ryzen 7 7700 (8 núcleos), 32 GB e Windows 11, com Go 1.25.5:

```
cd server
go test ./internal/procgen -bench . -run '^$' -benchmem -count=5
go test ./cmd/server -bench . -run '^$' -benchmem -count=5
```

`BenchmarkGenerate` mede só a geração; `BenchmarkHandleGenerate`, o pedido inteiro como o frontend o envia (JSON de entrada e saída, escolha da semente e rios).

| Grade | Geração | Pedido inteiro |
|---|---|---|
| 10×10 | 0,18 ms | 0,84 ms |
| 40×40 | 3,4 ms | 16,7 ms |
| 80×80 | 14,3 ms | 88 ms |
| 150×150 (máximo do painel) | — | 185 ms |

Em grades grandes, o custo está no navegador (desenho do mapa), não no servidor.

## Limitações conhecidas

- O painel aceita grades de 2 a 150 hexágonos por lado; o servidor aceita até 500 por lado e 100 000 células, para projetos abertos de arquivo.
- O mapa ilustrado é um único canvas de até 32 Mpx: num mapa grande, o zoom para antes de os hexágonos ficarem grandes na tela.
- A exportação para Fantasy Grounds Unity segue a documentação do programa e não foi testada nele.
- O JSON do projeto não tem campo de versão.
- A versão hospedada é uma demonstração pública sem contas. O limite de concorrência protege as operações de geração e expansão.

## Como citar

> USZACKI, Robson Lopes. **Geração e Regeneração Procedural de Mapas Hexagonais 2D de Biomas para RPG de Mesa**. 2026. Trabalho de Conclusão de Curso (Bacharelado em Ciência da Computação) – Escola Politécnica, Pontifícia Universidade Católica do Rio Grande do Sul, Porto Alegre, 2026. Orientador: Prof. Dr. Márcio Sarroglia Pinho.

Ou pelo botão **Cite this repository** no GitHub, gerado a partir de [CITATION.cff](CITATION.cff).

## Licença

O código-fonte e o executável estão sob a [Apache License 2.0](LICENSE): podem ser usados, modificados e redistribuídos, inclusive comercialmente, desde que se mantenham o aviso de copyright, a licença e o arquivo [NOTICE](NOTICE), e que se indique o que foi modificado.

A monografia ([TCCII-RobsonUszacki.pdf](TCCII-RobsonUszacki.pdf)) não está coberta por essa licença: todos os direitos reservados ao autor, e as figuras de terceiros nela reproduzidas pertencem aos seus respectivos titulares.

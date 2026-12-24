# Planejamento Técnico — Plugin de Mapa e Topologia OT no Grafana (`vale-topology-map-panel`)

> **Escopo:** Desenvolvimento de um Panel Plugin customizado para o Grafana voltado ao monitoramento de topologias de rede industrial (salas elétricas, subestações, anéis ópticos/Ethernet e dispositivos de borda), integrado ao Zabbix e à automação semanal de descoberta de topologia.
> **Padrão Visual:** ISA-101 (mesma identidade visual industrial adotada em `vale-dynamic-cards`, `vale-stat-card-source` e `vale-dynamic-table`).

---

## 1. Contexto e Objetivo

### O Problema Atual
- Mapas de salas elétricas possuem entre **40 e 60 switches** distribuídos em cerca de **5 anéis** (alguns com **12+ switches** em expansão vertical), além de dezenas/centenas de dispositivos de borda.
- Nos mapas nativos do Zabbix, esse volume gera layouts excessivamente largos/verticais, estáticos e com baixa interatividade para análise rápida de incidentes pelo turno.
- Já existe uma automação semanal que coleta a topologia, atualiza automaticamente conexões de alta confiança, preserva coordenadas alteradas manualmente (encaixando novas adições) e sinaliza itens para observação/revisão do turno.

### A Solução Proposta
Criar **1 único Panel Plugin em React** no Grafana (`vale-topology-map-panel`) que:
1. **Mantém a memória visual do turno**, respeitando as coordenadas `(x, y)` já geradas e preservadas pelo script semanal (5 anéis lado a lado expandindo verticalmente).
2. **Elimina a limitação de espaço horizontal** usando Canvas interativo com Pan/Zoom, *Fit-to-View*, Minimapa, Zoom Semântico e atalhos rápidos por anel.
3. **Adiciona inteligência operacional** impossível em mapas estáticos: destaque de dependências com blur, throughput vivo nos enlaces, menu lateral fixo com gráficos `uPlot` ao clicar no switch e inspeção de dispositivos de borda via hover/clique expansível.
4. **É 100% dinâmico (zero hardcode)** quanto a nomes de hosts, interfaces, colunas de CSV e variáveis de dashboard.

---

## 2. Arquitetura Técnica

### Visão de Componentes e Dados
O plugin funciona como uma **topologia orientada a dados (Data-Driven Topology)**, separando a *estrutura do mapa* da *telemetria em tempo real*:

```text
┌─────────────────────────────────────┐     ┌─────────────────────────────────────┐
│  Automação Semanal de Topologia     │     │  Zabbix TA (Datasources Grafana)    │
│  (CSV / JSON / API / Banco)         │     │  - Status/Ping/Uptime dos switches  │
│  - Nós (hostname, x, y, anel, role) │     │  - Throughput RX/TX por porta       │
│  - Enlaces (origem, destino, portas)│     │  - CPU, Memória, Temperatura        │
│  - Dispositivos de borda            │     │  - Status dos dispositivos de borda │
│  - Status de revisão (pending/ok)   │     │                                     │
└──────────────────┬──────────────────┘     └──────────────────┬──────────────────┘
                   │                                           │
                   └─────────────────────┬─────────────────────┘
                                         ▼
                    ┌─────────────────────────────────────────┐
                    │   vale-topology-map-panel (Grafana)     │
                    │  - Motor de Cruzamento Dinâmico (Match) │
                    │  - Canvas Interativo (React Flow)       │
                    │  - Motor de Grafo (BFS/DFS Dependências)│
                    │  - Drawer Lateral Fixo (Gráficos uPlot) │
                    │  - Popover/Expansão de Borda (Hover/Clk)│
                    └─────────────────────────────────────────┘
```

### Stack Tecnológica
- **Framework:** React + TypeScript + `@grafana/data`, `@grafana/ui`, `@grafana/runtime`.
- **Motor de Topologia:** `reactflow` (ou `@xyflow/react`) — cada switch é um componente React real (HTML/CSS clicável) e cada enlace é um SVG customizado com overlay HTML.
- **Motor de Gráficos:** `uPlot` (reaproveitado dos plugins `vale-stat-card-source` e `vale-dynamic-table`).
- **Estilização:** `@emotion/css` seguindo tema dark industrial (`#0c141d`, verde `#00B59B`, alertas semânticos ISA-101).

### Escalabilidade Esperada
- **40 a 60 switches + ~70 enlaces + ~200 dispositivos de borda por sala:** 60 FPS estáveis no navegador sem engasgos.
- **Múltiplas salas elétricas / subestações:** Escala horizontalmente usando **variável de dashboard (`$sala`)** — apenas a sala selecionada é renderizada por vez.

---

## 3. Especificação Funcional Detalhada

### 3.1. Canvas Interativo e Navegação
- **Coordenadas Preservadas:** Lê `(x, y)` diretamente do dataset gerado pelo script semanal, mantendo os 5 anéis lado a lado e a expansão vertical que o turno já domina.
- **Pan & Zoom:** Zoom com scroll do mouse, arrastar com clique/meio, botão de *Fit-to-View* (enquadrar tudo).
- **Barra de Navegação Rápida (Topo do Painel):**
  - Botões dinâmicos gerados a partir dos anéis presentes nos dados: `[ Geral ] [ Anel 1 ] [ Anel 2 ] [ Anel 3 ⚠️ ] [ Anel 4 ] [ Anel 5 ]`.
  - Clicar em um anel anima a câmera diretamente para o *bounding box* daquele anel.
  - Botão **`⚠️ Focar Alertas`** para enquadrar apenas nós/enlaces com problema.
  - **Busca Rápida (`Ctrl+K` ou input no topo):** busca por hostname, IP ou dispositivo de borda e centraliza a câmera no switch correspondente.
  - **Botão Tela Cheia (Fullscreen API):** oculta menus do Grafana para uso em telões de sala de controle.
- **Minimapa:** Discreto no canto inferior direito para orientação em anéis verticais longos (12+ switches).
- **Zoom Semântico (Level of Detail):**
  - *Zoom afastado (visão macro):* exibe bloco compacto, cor de status e nome curto para evitar poluição visual.
  - *Zoom aproximado:* exibe IP, CPU/temperatura resumida e etiquetas das portas.

### 3.2. Destaque de Dependências (Modo Foco)
- Ao clicar em um switch:
  1. Um algoritmo de grafo (**BFS/DFS**) identifica:
     - Caminho(s) de alimentação até o(s) switch(es) **Core** (rota primária e rota redundante do anel).
     - Switches dependentes (downstream) e enlaces conectados.
  2. Os nós e enlaces relacionados permanecem em **destaque total** (`opacity: 1`, borda iluminada).
  3. Todo o restante do mapa (os outros anéis e nós não relacionados) recebe `opacity: 0.15` e `filter: blur(1.5px)` com transição suave.
  4. Clicar no fundo vazio do canvas ou pressionar `Esc` limpa o foco instantaneamente.

### 3.3. Enlaces Inteligentes com Throughput
Cada cabo (Custom Edge) exibe e reage dinamicamente aos dados do Zabbix:
- **Throughput (`RX / TX`):** Pílula legível no ponto médio do enlace (ex.: `↓ 340M / ↑ 120M`).
- **Saturação por Threshold:** Cor da linha e da pílula muda automaticamente conforme thresholds configuráveis (ex.: verde normal, amarelo >70%, vermelho >85%).
- **Estados Físicos / Lógicos do Enlace:**
  - **Ativo normal:** linha contínua limpa (com opção de animação sutil de fluxo).
  - **Porta bloqueada por redundância (MRP / RSTP / REP):** linha tracejada em azul/cinza com ícone de bloqueio lógico (evita confundir redundância saudável com falha).
  - **Link rompido / Down:** linha vermelha tracejada/destacada com indicador `✕`.
- **Hover no Enlace:** Tooltip detalhado com porta origem ↔ porta destino, velocidade nominal (1G/10G), RX/TX atual, erros/descartes (se disponível).

### 3.4. Menu Lateral Fixo (Side Drawer) com Gráficos
- Ao clicar em um switch, abre-se um **Drawer fixo na lateral direita** do painel (sem sair do dashboard):
  - **Cabeçalho:** Hostname, IP, Papel (`Core` / `Distribuição` / `Acesso`), Anel, Status Global e Uptime.
  - **Cards de Resumo Rápido:** CPU, Memória, Temperatura, Perda de Pacote / Latência.
  - **Gráficos Temporais (`uPlot`):** Gráficos interativos das métricas principais do switch selecionado no período do Time Picker (reaproveitando o componente `uPlot` já validado nos plugins da Vale).
  - **Tabela de Uplinks / Enlaces:** Lista das conexões de anel com portas e throughput atual.
  - **Ações:** Botão de drill-down dinâmico para abrir o dashboard completo do switch (ex.: `/d/switch-detalhes?var-hostname=${hostname}`).

### 3.5. Dispositivos de Borda (Hover + Clique Expansível)
- Cada switch exibe um **badge dedicado** (ex.: `🔌 14` — verde se todos OK, amarelo/vermelho com contagem de falhas se houver dispositivo down).
- **Mecânica idêntica ao botão `!` dos outros plugins:**
  - **Ao passar o mouse (Hover):** abre um popover flutuante rápido com o resumo dos dispositivos de borda conectados (CLPs, IEDs, Câmeras, Sensores, Relés) e destaque imediato dos que estão em alerta.
  - **Ao clicar no badge:** fixa e expande o painel de dispositivos de borda com barra de filtro/scroll, exibindo nome, IP, porta do switch, tipo e status individual. Permanece aberto até clicar fora ou fechar no `×`.

### 3.6. Governança da Automação Semanal
- **Flag de Revisão (`review_status`):** Nós ou enlaces recém-descobertos pelo script semanal que aguardam validação do turno (`pending`) são renderizados com **borda tracejada âmbar** e badge discreto *"Revisão pendente"*.
- **Filtro de Revisão:** Botão rápido na barra superior para destacar tudo o que entrou para observação na última coleta semanal.

### 3.7. Configuração 100% Dinâmica (Sem Hardcode)
- **Mapeamento de Colunas nas Opções do Painel:** O administrador seleciona qual coluna/campo representa `hostname`, `ip`, `x`, `y`, `ring`, `role`, `review_status`, `source`, `target`, `source_port`, `target_port`.
- **Mapeamento Dinâmico de Métricas do Zabbix:** Uso de regex ou templates configuráveis para casar itens (ex.: `Interface ${port}: Bits received`), com normalizador automático de abreviações de interface (`Gi1/0/1` ↔ `GigabitEthernet1/0/1` ↔ `1/0/1`).
- **Variáveis de Dashboard:** Suporte completo via `replaceVariables` para filtros de sala (`$sala`), anel (`$anel`) e URLs de drill-down.

---

## 4. Contrato de Dados Sugerido (CSV / JSON)

Para garantir independência entre o script de automação e o plugin, recomenda-se estruturar os dados em **3 tabelas/entidades** (ou 1 JSON estruturado contendo os 3 arrays):

### 4.1. Tabela `nodes` (Switches)
| Campo | Tipo | Obrigatório | Descrição / Exemplo |
| :--- | :--- | :---: | :--- |
| `node_id` | string | Sim | ID único imutável do switch (ex.: `SW-SE01-A01-01`) |
| `hostname` | string | Sim | Nome do host para match no Zabbix (ex.: `SW-SE01-A01-01`) |
| `label` | string | Não | Nome curto para exibição no mapa (fallback: `hostname`) |
| `ip` | string | Não | IP de gerenciamento (ex.: `10.x.x.x`) |
| `ring_id` | string | Sim | Identificador do anel (ex.: `ANEL-01`, `CORE`) |
| `role` | string | Não | `core` \| `distribution` \| `access` (usado no cálculo de dependências) |
| `x` | number | Sim | Coordenada horizontal preservada pelo script |
| `y` | number | Sim | Coordenada vertical preservada pelo script |
| `coord_locked` | boolean | Não | Indica se a posição foi ajustada manualmente |
| `review_status` | string | Não | `confirmed` \| `pending` (sinalização semanal do turno) |
| `vendor_model` | string | Não | Fabricante/modelo (ex.: `Hirschmann RSP35`, `Cisco IE4000`) |

### 4.2. Tabela `edges` (Enlaces entre Switches)
| Campo | Tipo | Obrigatório | Descrição / Exemplo |
| :--- | :--- | :---: | :--- |
| `edge_id` | string | Sim | ID único do enlace (ex.: `LNK-001`) |
| `source_id` | string | Sim | `node_id` do switch de origem |
| `target_id` | string | Sim | `node_id` do switch de destino |
| `source_port` | string | Não | Interface na origem (ex.: `Gi1/0/25` ou `1/1`) |
| `target_port` | string | Não | Interface no destino (ex.: `Gi1/0/26` ou `1/2`) |
| `ring_id` | string | Não | Anel ao qual o enlace pertence |
| `speed_mbps` | number | Não | Velocidade nominal para cálculo de % de saturação (ex.: `1000`, `10000`) |
| `is_blocked` | boolean | Não | Se a porta está bloqueada por protocolo de redundância (MRP/RSTP) |
| `review_status` | string | Não | `confirmed` \| `pending` |

### 4.3. Tabela `edge_devices` (Dispositivos de Borda)
| Campo | Tipo | Obrigatório | Descrição / Exemplo |
| :--- | :--- | :---: | :--- |
| `device_id` | string | Sim | ID único do dispositivo |
| `parent_node_id` | string | Sim | `node_id` do switch ao qual está conectado |
| `switch_port` | string | Não | Porta física no switch (ex.: `Fa0/4`) |
| `name` | string | Sim | Nome/Tag do dispositivo (ex.: `CLP-TR01`, `IED-ALIM02`) |
| `ip` | string | Não | IP do dispositivo de borda |
| `device_type` | string | Não | Categoria (`CLP`, `IED`, `Camera`, `Sensor`, `IHM`, etc.) |
| `zabbix_host` | string | Não | Nome do host no Zabbix (se monitorado individualmente) |

---

## 5. Estratégia de Desenvolvimento em Casa (Laboratório Espelho)

Para desenvolver ~95% do plugin em casa sem acesso à rede da Vale e sem levar dados sensíveis:

1. **Sanitização com Faker:** Pegar um CSV real de uma sala elétrica (40–60 switches, 5 anéis) e rodar um script de anonimização **dentro do ambiente da Vale** antes de exportar:
   - Substituir `hostname` real por fictício de mesmo comprimento (ex.: `SW-SIM-A01-01`).
   - Substituir `ip` real por faixa fictícia (`192.0.2.x` / `10.250.x.x`).
   - Substituir nomes de áreas/dispositivos de borda por genéricos (`CLP-SIM-01`, `IED-SIM-02`).
   - **Preservar intactos:** quantidade de nós, quantidade de anéis, conexões (`source` ↔ `target`), coordenadas `(x, y)` e padrões de nomes de porta.
2. **Provisionamento na VM Debian Local (`192.168.86.136`):**
   - Criar script Python que lê o CSV anonimizado e:
     - Disponibiliza a topologia para o Grafana (via arquivo/API local + Infinity Datasource).
     - Cria automaticamente os 50–60 hosts fictícios no Zabbix local via Zabbix API com itens trapper idênticos aos templates da Vale.
     - Alimenta métricas vivas em loop via `zabbix_sender` (com opção de simular queda de switch, saturação de enlace e falha em dispositivo de borda).
3. **Validação de Resolução:** Testar via DevTools do navegador nas resoluções reais dos monitores da sala de controle (`1920x1080`, `2560x1080`, 4K).

---

## 6. Cronograma de Desenvolvimento (Fases)

| Fase | Entregas Principais | Duração Estimada |
| :--- | :--- | :--- |
| **Fase 0 — Lab Espelho** | Contrato CSV/JSON fechado + script Python gerador de hosts/métricas simuladas na VM local (50+ switches, 5 anéis). | 0,5 – 1 dia |
| **Fase 1 — Canvas & Dados** | Scaffold do plugin (`vale-topology-map-panel`), integração React Flow, leitura dinâmica de nós/enlaces/`(x,y)`, match com status Zabbix, Pan/Zoom, Fit-to-View, Minimapa e botões por anel. | 1 – 2 dias |
| **Fase 2 — Enlaces & Foco** | Throughput `RX/TX` nos enlaces com thresholds, estados visuais (ativo/bloqueado/down) e Modo Foco (algoritmo de dependências + blur no restante). | 1 – 2 dias |
| **Fase 3 — Drawer & Gráficos** | Menu lateral fixo ao clicar no switch, resumo de saúde, gráficos `uPlot` integrados, tabela de uplinks e link dinâmico de drill-down. | 1 – 2 dias |
| **Fase 4 — Borda & Extras NOC** | Badge de dispositivos de borda (hover preview + clique fixo expansível), busca rápida (`Ctrl+K`), botão "Focar Alertas", destaque de revisão pendente e modo Fullscreen. | 1 – 2 dias |
| **Fase 5 — Homologação Vale** | Deploy no Grafana da Vale, ajuste de match com dados reais do Zabbix TA, validação de performance de queries e ajustes finos com o turno. | 2 – 3 dias |

**Previsão total para V1 homologada:** ~1,5 a 2 semanas de trabalho focado.

---

## 7. Checklist Detalhado — O que precisa ser feito no Ambiente da Vale

Este checklist lista tudo o que você precisa levantar, verificar ou preparar dentro da Vale para garantir que o plugin funcione sem retrabalho.

### 7.1. Script Semanal de Topologia e CSV
- [ ] **Documentar o cabeçalho exato do CSV atual** gerado pelo script semanal (nomes de todas as colunas e exemplos de formato).
- [ ] **Verificar se o CSV já contém:**
  - [ ] Coordenadas `x` e `y` + flag de posição manual (`coord_locked`).
  - [ ] Identificador do anel (`ring_id`) e papel do switch (`core` / `distribution` / `access`).
  - [ ] Portas de origem e destino dos enlaces (`source_port`, `target_port`).
  - [ ] Flag de revisão pendente (`review_status`: automático vs. observação do turno).
  - [ ] Relação de dispositivos de borda por switch/porta (ou verificar se isso virá de outro CSV/query do Zabbix).
- [ ] **Definir o ponto de publicação da topologia para o Grafana (`TU-HF-DTO-GF01`):**
  - [ ] Escolher onde o script semanal salvará o CSV/JSON final (ex.: tabela no banco Postgres/SQLite acessível pelo Grafana, endpoint HTTP interno em Nginx/FastAPI, ou diretório consumido pelo Infinity Datasource).
  - [ ] Garantir que o Grafana consiga ler esse arquivo/endpoint sem bloqueio de firewall/CORS.
- [ ] **Gerar 1 CSV anonimizado (com Faker) dentro da Vale** para usar no laboratório de casa:
  - [ ] Remover/substituir todos os hostnames reais, IPs reais, nomes de subestações/salas e tags sensíveis.
  - [ ] Preservar apenas estrutura de anéis, quantidade de switches, conexões, coordenadas `(x, y)` e padrões de nomenclatura de portas.

### 7.2. Levantamento no Zabbix TA (`TU-HF-DTO-ZB01`)
- [ ] **Validar a chave de cruzamento (Match Key):**
  - [ ] Confirmar se o `hostname` presente no CSV do script bate exatamente com o `Host name` ou `Visible name` no Zabbix (anotar diferenças como maiúsculas/minúsculas, sufixos de domínio ou prefixos).
- [ ] **Mapear os nomes/chaves dos itens nos templates de Switch utilizados:**
  - [ ] Disponibilidade: item de `ICMP ping` e/ou `SNMP availability` e `Uptime`.
  - [ ] Saúde do equipamento: `CPU utilization`, `Memory utilization`, `Temperature` (se existir).
  - [ ] Tráfego das interfaces (enlaces): padrão exato do nome do item de entrada e saída (ex.: `Interface Gi1/0/25(...): Bits received` / `Bits sent`) e status operacional (`Operational status`).
  - [ ] Velocidade da interface (`Speed`) ou se virá do CSV para calcular % de saturação.
  - [ ] Status de redundância (MRP/RSTP/REP): verificar se os switches expõem OID/item indicando porta bloqueada (`Blocking`/`Discarding`) para diferenciar de link down.
- [ ] **Mapear como os Dispositivos de Borda estão cadastrados no Zabbix:**
  - [ ] Verificar se são hosts individuais com tag/macro indicando o switch pai (ex.: tag `switch_parent` ou grupo de host), ou se estão apenas na tabela de descoberta (ARP/MAC/LLDP) do script.
  - [ ] Mapear qual item define o status UP/DOWN do dispositivo de borda (ex.: `ICMP ping`).
- [ ] **Validar performance de queries com 40–60 hosts:**
  - [ ] Testar no Grafana da Vale o tempo de resposta de uma query Zabbix retornando status + tráfego de 50 switches simultaneamente (em janela de 15m e 1h).
  - [ ] Definir estratégia: carregar métricas pesadas/históricas sob demanda ou limitar o intervalo padrão do mapa para evitar sobrecarga no `history.get` do TimescaleDB/Zabbix.

### 7.3. Ambiente Grafana (`TU-HF-DTO-GF01`)
- [ ] **Verificar versão exata do Grafana** em produção/homologação (para garantir compatibilidade de API com `@grafana/data` e `@grafana/ui`).
- [ ] **Verificar plugins de datasource disponíveis:**
  - [ ] Confirmar se o plugin **Infinity Datasource** (`yesoreyeram-infinity-datasource`) ou datasource SQL (Postgres/MySQL) já está instalado para ler o CSV/JSON de topologia. Caso contrário, solicitar/planejar instalação.
- [ ] **Configuração de plugin não-assinado:**
  - [ ] Planejar inclusão do ID `vale-topology-map-panel` em `allow_loading_unsigned_plugins` no `/etc/grafana/grafana.ini` + reinício controlado do serviço.
- [ ] **Inventário visual da Sala de Controle / Turno:**
  - [ ] Anotar a resolução real dos monitores/telões onde o mapa será exibido (ex.: Full HD, Ultrawide, 4K) e nível de zoom do navegador.
  - [ ] Alinhar com o turno quais **3 a 4 gráficos** são mais valiosos no Menu Lateral Fixo ao clicar em um switch.
  - [ ] Confirmar URL/padrão de variáveis do dashboard de detalhes do switch (se já existir) para configurar o botão de drill-down.

### 7.4. Fluxo de Revisão do Turno (Decisão de Arquitetura)
- [ ] **Decidir onde o turno aprovará os itens `pending`:**
  - *Opção 1 (Recomendada para V1 — mais simples e segura):* O mapa no Grafana apenas **sinaliza visualmente** o que está pendente de revisão e oferece um link direto para a ferramenta/planilha/interface onde o turno já aprova.
  - *Opção 2 (V2 — aprovação dentro do Grafana):* Expor um pequeno endpoint HTTP autenticado no servidor do script para receber o clique de aprovação direto do Drawer do plugin.

---

## 8. Riscos Conhecidos e Mitigações

| Risco | Impacto | Mitigação Planejada |
| :--- | :--- | :--- |
| **Lentidão na API do Zabbix** ao consultar 60 switches + 70 enlaces + borda juntos | Alto | Separar queries leves para o mapa (último valor / janela curta) e carregar gráficos históricos detalhados apenas para o switch selecionado ou com cache inteligente. |
| **Divergência de nomes de porta** entre LLDP/CSV e Zabbix (ex.: `Gi1/0/1` vs `GigabitEthernet1/0/1`) | Médio | Criar função normalizadora de interfaces no plugin + suporte a regex configurável no editor do painel. |
| **Divergência de nomes de host** entre CSV e Zabbix | Médio | Permitir configurar campo de match (`hostname`, `ip` ou alias) e normalização case-insensitive no motor de match. |
| **Poluição visual em anéis com 12+ switches** | Médio | Zoom Semântico (compacto quando afastado, detalhado no zoom) + botões de foco rápido por anel + Modo Foco com blur nos anéis vizinhos. |
| **Mudança inesperada de posição dos switches** após coleta semanal | Alto | Plugin respeita integralmente `(x, y)` do script semanal (que já protege coordenadas editadas manualmente). |

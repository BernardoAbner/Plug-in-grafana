import React, { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DARK_TOKENS, getThemeTokens, LIGHT_TOKENS, MEDIA_PALETTE, TOPOLOGY_LAYER_Z } from '../../theme/tokens';
import { EdgeDevice, EdgeDeviceTelemetry, TopologyNode } from '../../types';
import { buildBreadcrumbItems } from '../../utils/breadcrumb';
import {
  classifyEdgeDeviceDuplex,
  matchTopologySearch,
  searchTopologyDetailed,
} from '../../utils/searchMatcher';
import { EdgeDevicesPopover } from '../EdgeDevicesPopover';
import { FloatingPopover } from '../FloatingPopover';
import { HeaderStats, HeaderStrip } from '../HeaderStrip';

const baseStats: HeaderStats = {
  switchesOk: 18,
  switchesDown: 1,
  switchesWarning: 1,
  switchesNoData: 0,
  switchesTotal: 20,
  ringsOpen: 2,
  ringsTotal: 2,
  edgeDevicesOk: 88,
  edgeDevicesTotal: 94,
  l1Errors: 2,
  pendingReview: 0,
  incidentCount: 4,
};

function makeRect(): DOMRect {
  return {
    x: 100,
    y: 100,
    left: 100,
    top: 100,
    right: 220,
    bottom: 132,
    width: 120,
    height: 32,
    toJSON: () => ({}),
  } as DOMRect;
}

function makeNode(id: string, ip: string, ringId = 'ANEL-01'): TopologyNode {
  return {
    node_id: id,
    hostname: id,
    label: id,
    ip,
    ring_id: ringId,
    role: 'access',
    x: 0,
    y: 0,
    coord_locked: false,
    review_status: 'confirmed',
    vendor_model: 'Cisco',
    is_ring_aggregator: false,
    drill_target_sala: '',
  };
}

describe('HeaderStrip Breadcrumb, Reactive Search & Modern Light/Dark Design System', () => {
  it('renders navigable folder-style breadcrumb and invokes callback when clicking an ancestor level', () => {
    const onBreadcrumbClick = jest.fn();
    const items = buildBreadcrumbItems({
      salaTrail: ['sim-se01', 'sim-mq01'],
      activeSala: 'sim-mq01',
      activeRing: 'ANEL-01',
      focusedNodeLabel: null,
    });

    render(
      <HeaderStrip
        tokens={LIGHT_TOKENS}
        themeMode="light"
        visualLayer="operation"
        breadcrumbItems={items}
        stats={baseStats}
        lastUpdatedMs={Date.now()}
        rings={[
          { ringId: 'ANEL-01', nodeCount: 8, hasDownNode: true, isOpenRing: true },
          { ringId: 'ANEL-02', nodeCount: 6, hasDownNode: false, isOpenRing: true },
        ]}
        activeRing="ANEL-01"
        focusedNodeLabel={null}
        searchQuery=""
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={jest.fn()}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onSearchChange={jest.fn()}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={onBreadcrumbClick}
      />
    );

    const breadcrumbNav = screen.getByRole('navigation', { name: 'Breadcrumb da topologia' });
    const currentItem = within(breadcrumbNav).getByText('ANEL-01');
    expect(currentItem.getAttribute('aria-current')).toBe('page');

    // Seletor Orto/Reta/Curva removido do Header (movido para Panel Options)
    expect(screen.queryByRole('button', { name: /Orto/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'SIM-SE01' }));
    expect(onBreadcrumbClick).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'sala', value: 'sim-se01', isCurrent: false })
    );

    fireEvent.click(screen.getByRole('button', { name: 'SIM-MQ01' }));
    expect(onBreadcrumbClick).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'sala', value: 'sim-mq01', isCurrent: false })
    );
  });

  it('updates search matches in real time while typing and restores 100% normal state immediately when cleared', () => {
    const nodes: TopologyNode[] = [
      makeNode('A01-SW01', '10.250.10.18', 'ANEL-01'),
      makeNode('A02-SW05', '10.250.10.25', 'ANEL-02'),
    ];
    const devices: EdgeDevice[] = [
      {
        device_id: 'DEV-1',
        parent_node_id: 'A02-SW05',
        switch_port: 'Fa0/3',
        name: 'PLC-BRITADOR-01',
        ip: '10.250.50.12',
        device_type: 'PLC',
        zabbix_host: 'PLC-BRITADOR-01',
        speed_mbps: 100,
        duplex: 'Full',
        dep_nivel: 'porta',
      },
    ];

    // Digitação em tempo real por hostname, IP e dispositivo de borda
    expect(Array.from(matchTopologySearch('SW05', nodes, devices) ?? [])).toEqual(['A02-SW05']);
    expect(Array.from(matchTopologySearch('10.250.10.18', nodes, devices) ?? [])).toEqual(['A01-SW01']);
    expect(Array.from(matchTopologySearch('BRITADOR', nodes, devices) ?? [])).toEqual(['A02-SW05']);

    // Campo vazio ou espaços restaura imediatamente (retorna null -> sem nenhum filtro/dimming)
    expect(matchTopologySearch('', nodes, devices)).toBeNull();
    expect(matchTopologySearch('   ', nodes, devices)).toBeNull();

    // Testa interação no HeaderStrip: digitar -> botão X -> Esc -> Enter
    const onSearchSubmit = jest.fn();
    const SearchHarness: React.FC = () => {
      const [q, setQ] = useState('');
      const matched = matchTopologySearch(q, nodes, devices);
      return (
        <div>
          <HeaderStrip
            tokens={DARK_TOKENS}
            themeMode="dark"
            visualLayer="operation"
            breadcrumbItems={buildBreadcrumbItems({
              salaTrail: ['sim-se01'],
              activeSala: 'sim-se01',
              activeRing: null,
              focusedNodeLabel: null,
            })}
            stats={baseStats}
            rings={[]}
            activeRing={null}
            focusedNodeLabel={null}
            searchQuery={q}
            isFullscreen={false}
            isIncidentsOpen={false}
            onSelectLayer={jest.fn()}
            onSelectRing={jest.fn()}
            onClearFocus={jest.fn()}
            onToggleIncidents={jest.fn()}
            onSearchChange={setQ}
            onSearchSubmit={onSearchSubmit}
            onToggleTheme={jest.fn()}
            onToggleFullscreen={jest.fn()}
            onBreadcrumbClick={jest.fn()}
          />
          <div data-testid="search-state">{matched === null ? 'NORMAL' : Array.from(matched).join(',')}</div>
        </div>
      );
    };

    render(<SearchHarness />);
    const input = screen.getByLabelText('Buscar switch, IP ou dispositivo de borda');
    expect(screen.getByTestId('search-state').textContent).toBe('NORMAL');

    // Digitar filtra imediatamente e mostra botão limpar (X)
    fireEvent.change(input, { target: { value: 'SW05' } });
    expect(screen.getByTestId('search-state').textContent).toBe('A02-SW05');
    const clearBtn = screen.getByLabelText('Limpar busca');
    expect(clearBtn).toBeTruthy();

    // Enter dispara centralização de câmera
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSearchSubmit).toHaveBeenCalledTimes(1);

    // Clicar no botão X limpa e restaura estado NORMAL imediatamente
    fireEvent.click(clearBtn);
    expect(screen.getByTestId('search-state').textContent).toBe('NORMAL');
    expect(screen.queryByLabelText('Limpar busca')).toBeNull();

    // Digitar novamente e pressionar Esc limpa imediatamente
    fireEvent.change(input, { target: { value: 'BRITADOR' } });
    expect(screen.getByTestId('search-state').textContent).toBe('A02-SW05');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByTestId('search-state').textContent).toBe('NORMAL');

    // Apagar manualmente até "" restaura imediatamente sem clicar fora
    fireEvent.change(input, { target: { value: 'SW01' } });
    expect(screen.getByTestId('search-state').textContent).toBe('A01-SW01');
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.getByTestId('search-state').textContent).toBe('NORMAL');
  });

  it('enforces 3-layer Modern High-Contrast Light tokens, MiniMap visibility, and data-theme on Portal FloatingPopover', () => {
    const light = getThemeTokens('light');
    const dark = getThemeTokens('dark');

    // Light Mode 3 camadas: Canvas #E5EBF2 -> Anel semitransparente -> Nó #FFFFFF
    expect(light.canvasBg).toBe('#E5EBF2');
    expect(light.ringBg).toBe('rgba(203, 213, 225, 0.34)');
    expect(light.surfaceElevated).toBe('#FFFFFF');

    // Invariante estrita de zIndex no React Flow v12:
    // Contêiner de grupo (-10) < Enlaces (1) < Badges de enlace (5) < Nós de equipamento (10) < Popover Portal (9999)
    expect(TOPOLOGY_LAYER_Z.ringGroup).toBeLessThan(TOPOLOGY_LAYER_Z.edge);
    expect(TOPOLOGY_LAYER_Z.edge).toBeLessThan(TOPOLOGY_LAYER_Z.edgeLabel);
    expect(TOPOLOGY_LAYER_Z.edgeLabel).toBeLessThan(TOPOLOGY_LAYER_Z.switchNode);
    expect(TOPOLOGY_LAYER_Z.switchNode).toBeLessThan(TOPOLOGY_LAYER_Z.popover);
    expect(light.edgeBadgeBg).toBe('#FFFFFF');
    expect(light.edgeBadgeBorder).toBe('#64748B');
    expect(light.edgeBadgeText).toBe('#0F172A');
    expect(light.valeAccent).toBe('#007E7A');
    expect(light.criticalBorder).toBe('#E11D48');
    expect(light.critical).toBe('#BE123C');
    expect(light.warningBorder).toBe('#D97706');
    expect(light.warning).toBe('#B45309');
    expect(light.blockedBorder).toBe('#2563EB');
    expect(light.blocked).toBe('#1D4ED8');
    expect(light.minimapNodeOk).toBe('#475569');

    // Dark Mode preservado + MiniMap visível
    expect(dark.canvasBg).toBe('#0C141D');
    expect(dark.valeAccent).toBe('#00B59B');
    expect(dark.minimapNodeOk).toBe('#4B637D');
    expect(DARK_TOKENS.critical).toBe('#F2495C');

    // Contraste de Mídia Física (1Gb laranja forte vs 100Mb amarelo ouro vivo)
    expect(MEDIA_PALETTE.FO_Multimodo_1Gb).toBe('#EA580C');
    expect(MEDIA_PALETTE.FO_Multimodo_100Mb).toBe('#FACC15');

    const { rerender } = render(
      <FloatingPopover
        id="theme-test"
        open
        mode="pinned"
        anchorRect={makeRect()}
        title="Teste Tema"
        tokens={light}
        onClose={jest.fn()}
      >
        <div>Corpo Light</div>
      </FloatingPopover>
    );

    const dialogLight = screen.getByRole('dialog');
    expect(dialogLight.getAttribute('data-theme')).toBe('light');

    rerender(
      <FloatingPopover
        id="theme-test"
        open
        mode="pinned"
        anchorRect={makeRect()}
        title="Teste Tema"
        tokens={dark}
        onClose={jest.fn()}
      >
        <div>Corpo Dark</div>
      </FloatingPopover>
    );

    const dialogDark = screen.getByRole('dialog');
    expect(dialogDark.getAttribute('data-theme')).toBe('dark');
  });

  it('Fase 4: differentiates 100M Half-Duplex (Mismatch) vs 10M Half (Legacy), supports EdgeDevicesPopover filters, Ctrl+K search into edge devices, and clickable header counters', () => {
    expect(classifyEdgeDeviceDuplex(100, 'Half')).toBe('duplex_mismatch');
    expect(classifyEdgeDeviceDuplex(10, 'Half')).toBe('legacy_10m_half');
    expect(classifyEdgeDeviceDuplex(10, 'Full')).toBe('legacy_10m_full');
    expect(classifyEdgeDeviceDuplex(100, 'Full')).toBe('ok');

    const nodes: TopologyNode[] = [makeNode('A02-SW05', '10.250.10.25', 'ANEL-02')];
    const devices: EdgeDevice[] = [
      {
        device_id: 'DEV-1',
        parent_node_id: 'A02-SW05',
        switch_port: 'Fa0/3',
        name: 'PLC-BRITADOR-01',
        ip: '10.250.50.12',
        device_type: 'PLC',
        zabbix_host: 'PLC-BRITADOR-01',
        speed_mbps: 100,
        duplex: 'Half',
        dep_nivel: 'porta',
      },
      {
        device_id: 'DEV-2',
        parent_node_id: 'A02-SW05',
        switch_port: 'Fa0/4',
        name: 'RELE-LEGADO-01',
        ip: '10.250.50.13',
        device_type: 'Rele',
        zabbix_host: 'RELE-LEGADO-01',
        speed_mbps: 10,
        duplex: 'Half',
        dep_nivel: 'porta',
      },
      {
        device_id: 'DEV-3',
        parent_node_id: 'A02-SW05',
        switch_port: 'Fa0/5',
        name: 'CAM-PATIO-01',
        ip: '10.250.50.14',
        device_type: 'Camera',
        zabbix_host: 'CAM-PATIO-01',
        speed_mbps: 100,
        duplex: 'Full',
        dep_nivel: 'porta',
      },
    ];
    const byDeviceId: Record<string, EdgeDeviceTelemetry> = {
      'DEV-1': { status: 'up', cableMovedSuspected: false },
      'DEV-2': { status: 'up', cableMovedSuspected: false },
      'DEV-3': { status: 'down', cableMovedSuspected: true },
    };

    // 1) EdgeDevicesPopover exibe sempre a barra de pesquisa (mesmo com poucos ativos), 100M Half Mismatch, 10M Legado, Cabo movido?, filtra e abre mini-topologia
    const onOpenEdgeTopology = jest.fn();
    const { unmount } = render(
      <EdgeDevicesPopover
        id="node-devices:A02-SW05"
        open
        mode="pinned"
        anchorRect={makeRect()}
        title="Dispositivos de Borda — A02-SW05"
        devices={[devices[0]]}
        byDeviceId={byDeviceId}
        tokens={DARK_TOKENS}
        onOpenEdgeTopology={onOpenEdgeTopology}
        onClose={jest.fn()}
      />
    );
    // Com apenas 1 ativo de borda, a barra de pesquisa continua visível!
    expect(screen.getByLabelText('Filtrar dispositivos de borda')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ver topologia de borda' }));
    expect(onOpenEdgeTopology).toHaveBeenCalledTimes(1);
    unmount();

    const { unmount: unmountFull } = render(
      <EdgeDevicesPopover
        id="node-devices:A02-SW05"
        open
        mode="pinned"
        anchorRect={makeRect()}
        title="Dispositivos de Borda — A02-SW05"
        devices={devices}
        byDeviceId={byDeviceId}
        tokens={DARK_TOKENS}
        onClose={jest.fn()}
      />
    );
    expect(screen.getByText('100M Half · Mismatch')).toBeTruthy();
    expect(screen.getByText('10M Half · Legado')).toBeTruthy();
    expect(screen.getByText('Cabo movido?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '100M Half (1)' }));
    expect(screen.getByText('PLC-BRITADOR-01')).toBeTruthy();
    expect(screen.queryByText('RELE-LEGADO-01')).toBeNull();
    unmountFull();

    // 2) HeaderStrip: sem aba Saúde L1; resumo clicável no topo (Switches + L1 unificado, Anéis e Borda) e Ctrl+K na borda
    const onSelectSearchEdgeDevice = jest.fn();
    const onToggleEdgeDevicesSummary = jest.fn();
    const onToggleProblemsFilter = jest.fn();
    const onClickOpenRingsCounter = jest.fn();
    const detailed = searchTopologyDetailed('BRITADOR', nodes, devices);

    render(
      <HeaderStrip
        tokens={DARK_TOKENS}
        themeMode="dark"
        visualLayer="operation"
        breadcrumbItems={buildBreadcrumbItems({
          salaTrail: ['sim-se01'],
          activeSala: 'sim-se01',
          activeRing: null,
          focusedNodeLabel: null,
        })}
        stats={baseStats}
        rings={[]}
        activeRing={null}
        focusedNodeLabel={null}
        searchQuery="BRITADOR"
        searchResults={detailed}
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={jest.fn()}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onToggleEdgeDevicesSummary={onToggleEdgeDevicesSummary}
        onToggleProblemsFilter={onToggleProblemsFilter}
        onClickOpenRingsCounter={onClickOpenRingsCounter}
        onSearchChange={jest.fn()}
        onSelectSearchEdgeDevice={onSelectSearchEdgeDevice}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={jest.fn()}
      />
    );

    // Aba Saúde L1 removida das camadas visuais
    expect(screen.queryByRole('tab', { name: /Saúde L1/i })).toBeNull();

    const searchInput = screen.getByLabelText('Buscar switch, IP ou dispositivo de borda');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(searchInput);

    fireEvent.focus(searchInput);
    fireEvent.click(screen.getByRole('option', { name: /PLC-BRITADOR-01/i }));
    expect(onSelectSearchEdgeDevice).toHaveBeenCalledWith('A02-SW05', 'PLC-BRITADOR-01');

    // Resumo clicável no topo (Switches + L1 unificado, Anéis e Borda)
    fireEvent.click(
      screen.getByTitle('Destacar switches fora, alertas e erros físicos L1 (CRC / Half-Duplex)')
    );
    expect(onToggleProblemsFilter).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle('Abrir resumo global de dispositivos de borda da sala'));
    expect(onToggleEdgeDevicesSummary).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTitle('Ir para o próximo anel aberto'));
    expect(onClickOpenRingsCounter).toHaveBeenCalledTimes(1);
  });

  it('Pré-Homologação: alerts on stale telemetry / query errors, renders Maintenance (OM), tolerates 0 edge devices, and opens Edge Device Drawer on click', () => {
    const staleMs = Date.now() - 8 * 60_000; // 8 minutos atrás (>= 5m -> alerta âmbar)
    const { rerender, unmount } = render(
      <HeaderStrip
        tokens={DARK_TOKENS}
        themeMode="dark"
        visualLayer="operation"
        breadcrumbItems={buildBreadcrumbItems({
          salaTrail: ['sim-se01'],
          activeSala: 'sim-se01',
          activeRing: null,
          focusedNodeLabel: null,
        })}
        stats={{
          ...baseStats,
          switchesMaintenance: 2,
          edgeDevicesOk: 0,
          edgeDevicesTotal: 0,
        }}
        lastUpdatedMs={staleMs}
        hasQueryError={false}
        rings={[]}
        activeRing={null}
        focusedNodeLabel={null}
        searchQuery=""
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={jest.fn()}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onSearchChange={jest.fn()}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={jest.fn()}
      />
    );

    expect(screen.getByText(/Defasado há 8m/i)).toBeTruthy();
    expect(screen.getByTitle('Equipamento(s) em Manutenção Programada (OM)')).toBeTruthy();
    const zeroBordaBtn = screen.getByTitle(
      'Nenhum dispositivo de borda cadastrado nesta sala'
    ) as HTMLButtonElement;
    expect(zeroBordaBtn.disabled).toBe(true);

    // Quando o datasource falha, o relógio sinaliza explicitamente "Erro coleta"
    rerender(
      <HeaderStrip
        tokens={DARK_TOKENS}
        themeMode="dark"
        visualLayer="operation"
        breadcrumbItems={buildBreadcrumbItems({
          salaTrail: ['sim-se01'],
          activeSala: 'sim-se01',
          activeRing: null,
          focusedNodeLabel: null,
        })}
        stats={baseStats}
        lastUpdatedMs={staleMs}
        hasQueryError={true}
        rings={[]}
        activeRing={null}
        focusedNodeLabel={null}
        searchQuery=""
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={jest.fn()}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onSearchChange={jest.fn()}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={jest.fn()}
      />
    );
    expect(screen.getByText(/Erro coleta/i)).toBeTruthy();
    unmount();

    // Clicar em um ativo no EdgeDevicesPopover dispara onSelectDevice para abrir a gaveta lateral direita
    const onSelectDevice = jest.fn();
    const dev: EdgeDevice = {
      device_id: 'DEV-DRAWER-1',
      parent_node_id: 'A02-SW05',
      switch_port: 'Fa0/8',
      name: 'IHM-OPERACAO-08',
      ip: '10.250.50.88',
      device_type: 'IHM',
      zabbix_host: 'IHM-OPERACAO-08',
      speed_mbps: 100,
      duplex: 'Full',
      dep_nivel: 'porta',
    };
    render(
      <EdgeDevicesPopover
        id="node-devices:A02-SW05"
        open
        mode="pinned"
        anchorRect={makeRect()}
        title="Dispositivos de Borda — A02-SW05"
        devices={[dev]}
        byDeviceId={{ 'DEV-DRAWER-1': { status: 'up', cableMovedSuspected: false } }}
        tokens={DARK_TOKENS}
        onSelectEdgeDevice={onSelectDevice}
        onClose={jest.fn()}
      />
    );
    fireEvent.click(screen.getByText('IHM-OPERACAO-08'));
    expect(onSelectDevice).toHaveBeenCalledWith(dev);
  });

  it('toggles ring/ramal/cascade focus off when clicking the currently active group tab again', () => {
    const onSelectRing = jest.fn();
    const { rerender } = render(
      <HeaderStrip
        tokens={DARK_TOKENS}
        themeMode="dark"
        visualLayer="operation"
        breadcrumbItems={buildBreadcrumbItems({
          salaTrail: ['sim-dc01'],
          activeSala: 'sim-dc01',
          activeRing: null,
          focusedNodeLabel: null,
        })}
        stats={baseStats}
        rings={[{ ringId: 'RAMAIS-01', nodeCount: 8, hasDownNode: false, isOpenRing: false }]}
        activeRing={null}
        focusedNodeLabel={null}
        searchQuery=""
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={onSelectRing}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onSearchChange={jest.fn()}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={jest.fn()}
      />
    );

    // 1º clique foca o grupo RAMAIS-01
    fireEvent.click(screen.getByRole('tab', { name: /RAMAIS-01/i }));
    expect(onSelectRing).toHaveBeenLastCalledWith('RAMAIS-01');

    // Quando RAMAIS-01 já está ativo, 2º clique desfoca (retorna null -> Geral)
    rerender(
      <HeaderStrip
        tokens={DARK_TOKENS}
        themeMode="dark"
        visualLayer="operation"
        breadcrumbItems={buildBreadcrumbItems({
          salaTrail: ['sim-dc01'],
          activeSala: 'sim-dc01',
          activeRing: 'RAMAIS-01',
          focusedNodeLabel: null,
        })}
        stats={baseStats}
        rings={[{ ringId: 'RAMAIS-01', nodeCount: 8, hasDownNode: false, isOpenRing: false }]}
        activeRing="RAMAIS-01"
        focusedNodeLabel={null}
        searchQuery=""
        isFullscreen={false}
        isIncidentsOpen={false}
        onSelectLayer={jest.fn()}
        onSelectRing={onSelectRing}
        onClearFocus={jest.fn()}
        onToggleIncidents={jest.fn()}
        onSearchChange={jest.fn()}
        onToggleTheme={jest.fn()}
        onToggleFullscreen={jest.fn()}
        onBreadcrumbClick={jest.fn()}
      />
    );
    fireEvent.click(screen.getByRole('tab', { name: /RAMAIS-01/i }));
    expect(onSelectRing).toHaveBeenLastCalledWith(null);
  });
});

import { TopologyNode } from '../types';

export interface BreadcrumbItem {
  id: string;
  label: string;
  kind: 'sala' | 'ring' | 'node' | 'path' | 'edge_topology';
  value: string;
  isCurrent: boolean;
}

const BREADCRUMB_STORAGE_KEY = 'vale-topology-map-panel:breadcrumb-trail';
const ACTIVE_DRILL_STATE_KEY = 'vale-topology-map-panel:active-drill-state';

function isValidTopologyIdToken(token: string): boolean {
  const t = token.trim();
  if (!t) {
    return false;
  }
  // Bloqueia expressões de tempo do Grafana (ex.: "now", "now-15m", "now-6h/h") caso vazem de parâmetros de URL
  if (/^now([-+/]|$)/i.test(t)) {
    return false;
  }
  return true;
}

/**
 * Infere um identificador de topologia dinamicamente a partir do prefixo comum dos hostnames
 * quando nem a variável `$sala` nem `meta.sala_id` estiverem preenchidos (zero hardcode).
 */
export function inferTopologyIdFromNodes(nodes: TopologyNode[]): string {
  if (nodes.length === 0) {
    return '';
  }
  const tokensList = nodes
    .map((n) => (n.hostname || n.node_id || '').trim().split(/[-_]/).filter(Boolean))
    .filter((parts) => parts.length >= 2);
  if (tokensList.length === 0) {
    return '';
  }

  const common: string[] = [];
  const maxPrefix = Math.min(2, tokensList[0].length - 1);
  for (let i = 0; i < maxPrefix; i++) {
    const candidate = tokensList[0][i];
    if (tokensList.every((parts) => parts[i]?.toLowerCase() === candidate.toLowerCase())) {
      common.push(candidate);
    } else {
      break;
    }
  }
  return common.join('-');
}

/**
 * Resolve dinamicamente o identificador da topologia ativa sem depender de nomes fixos.
 * Ordem de prioridade:
 *  1) Variável de template do Grafana (`$sala`) resolvida ao vivo (sem memo obsoleto)
 *  2) Parâmetro `var-<sala>` presente na URL atual
 *  3) Metadado `meta.sala_id` do payload JSON
 *  4) Prefixo comum inferido dos hostnames carregados
 */
export function resolveActiveTopologyId(params: {
  fixedTopologyId?: string;
  resolvedVariable?: string;
  salaVarName: string;
  urlParamValue?: string;
  metaSalaId?: string;
  nodes: TopologyNode[];
}): string {
  const { fixedTopologyId, resolvedVariable, salaVarName, urlParamValue, metaSalaId, nodes } = params;
  const fixedClean = (fixedTopologyId ?? '').trim();
  if (fixedClean && !fixedClean.startsWith('$')) {
    return fixedClean;
  }
  const literalTemplate = `\${${salaVarName}}`;

  const varClean = (resolvedVariable ?? '').trim();
  if (varClean && varClean !== literalTemplate && !varClean.startsWith('$')) {
    return varClean;
  }

  const urlClean = (urlParamValue ?? '').trim();
  if (urlClean) {
    return urlClean;
  }

  const metaClean = (metaSalaId ?? '').trim();
  if (metaClean) {
    return metaClean;
  }

  const inferred = inferTopologyIdFromNodes(nodes);
  if (inferred) {
    return inferred;
  }

  return 'TOPOLOGIA';
}

export function loadStoredSalaTrail(): string[] {
  try {
    const raw = window.sessionStorage.getItem(BREADCRUMB_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    }
  } catch {
    // sessionStorage indisponível
  }
  return [];
}

export function saveStoredSalaTrail(trail: string[]): void {
  try {
    window.sessionStorage.setItem(BREADCRUMB_STORAGE_KEY, JSON.stringify(trail));
  } catch {
    // ignora
  }
}

/**
 * Registra uma transição explícita de Drill-Through (clique no portal do switch ou no Breadcrumb)
 * vinculada ao `targetSala` de destino.
 *  - Sobrevive a redirecionamentos internos de slug do Grafana (`/d/uid` -> `/d/uid/slug`) e refreshes de 30s!
 *  - Se o operador abrir qualquer OUTRO dashboard pela pasta/menu (`activeSala !== targetSala`), é descartada na hora!
 */
export function markPendingDrillThrough(targetTrail: string[], targetSala: string): void {
  try {
    const cleanTrail = targetTrail.map((s) => s.trim()).filter(isValidTopologyIdToken);
    window.sessionStorage.setItem(
      ACTIVE_DRILL_STATE_KEY,
      JSON.stringify({
        targetSala: targetSala.trim().toLowerCase(),
        trail: cleanTrail,
        ts: Date.now(),
      })
    );
  } catch {
    // ignora
  }
}

/**
 * Resolve a trilha hierárquica ao carregar uma topologia `activeSala`:
 *  1) Se a URL trouxer `?valeFrom=sala-pai` (ignorando expressões `now-*` do Grafana), constrói e persiste `[...ancestors, activeSala]`.
 *  2) Se `ACTIVE_DRILL_STATE_KEY` apontar exatamente para `activeSala` (mesmo após redirect de slug ou refresh), mantém a trilha `SALA › MÁQUINA`.
 *  3) Caso contrário (abertura direta de outro dashboard pela pasta), limpa o estado anterior e retorna `[activeSala]`.
 */
export function resolveSalaTrailOnTopologyLoad(params: {
  activeSala: string;
  urlFromParam?: string;
}): string[] {
  const clean = (params.activeSala || '').trim();
  if (!clean || !isValidTopologyIdToken(clean)) {
    return [];
  }

  const fromRaw = (params.urlFromParam || '').trim();
  if (fromRaw) {
    const ancestors = fromRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => isValidTopologyIdToken(s) && s.toLowerCase() !== clean.toLowerCase());
    if (ancestors.length > 0) {
      const built = [...ancestors, clean];
      markPendingDrillThrough(built, clean);
      return built;
    }
  }

  try {
    const raw = window.sessionStorage.getItem(ACTIVE_DRILL_STATE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.targetSala === 'string' &&
        parsed.targetSala === clean.toLowerCase() &&
        Array.isArray(parsed.trail)
      ) {
        const validTrail = parsed.trail
          .filter((s: unknown): s is string => typeof s === 'string')
          .map((s: string) => s.trim())
          .filter(isValidTopologyIdToken);
        if (
          validTrail.length > 0 &&
          validTrail[validTrail.length - 1].toLowerCase() === clean.toLowerCase()
        ) {
          return validTrail;
        }
      }
      // Usuário abriu outro dashboard diretamente pela pasta -> descarta trilha anterior!
      window.sessionStorage.removeItem(ACTIVE_DRILL_STATE_KEY);
    }
  } catch {
    // ignora
  }

  return [clean];
}

/**
 * Atualiza a pilha hierárquica de drill-through entre topologias:
 *  - Se a sala já existir na trilha, recua até ela (navegação de volta ao pai).
 *  - Se for uma nova sala filha, empilha no final.
 */
export function updateSalaBreadcrumbTrail(prevTrail: string[], activeSala: string): string[] {
  const clean = activeSala.trim();
  if (!clean) {
    return prevTrail;
  }
  if (prevTrail.length === 0) {
    return [clean];
  }
  const existingIdx = prevTrail.findIndex((s) => s.toLowerCase() === clean.toLowerCase());
  if (existingIdx >= 0) {
    return prevTrail.slice(0, existingIdx + 1);
  }
  return [...prevTrail, clean];
}

/**
 * Monta os itens clicáveis do Breadcrumb estilo estrutura de pastas:
 *  Raiz: `SIM-SE01`
 *  Drill-through: `SIM-SE01 › SIM-MQ01`
 *  Com anel/switch: `SIM-SE01 › SIM-MQ01 › ANEL-01` ou `SIM-SE01 › SIM-MQ01 › A01-SW05`
 */
export function buildBreadcrumbItems(params: {
  salaTrail: string[];
  activeSala: string;
  activeRing: string | null;
  focusedNodeLabel: string | null;
  isolatedPathLabel?: string | null;
  edgeTopologyLabel?: string | null;
}): BreadcrumbItem[] {
  const { salaTrail, activeSala, activeRing, focusedNodeLabel, isolatedPathLabel, edgeTopologyLabel } = params;
  const effectiveTrail =
    salaTrail.length > 0 ? salaTrail : activeSala ? [activeSala] : ['TOPOLOGIA'];

  const rawItems: Array<Omit<BreadcrumbItem, 'isCurrent'>> = effectiveTrail.map((sala, idx) => ({
    id: `sala:${idx}:${sala.toLowerCase()}`,
    label: sala.toUpperCase(),
    kind: 'sala',
    value: sala,
  }));

  if (edgeTopologyLabel) {
    rawItems.push({
      id: `edge_topology:${edgeTopologyLabel}`,
      label: `${edgeTopologyLabel.toUpperCase()} (BORDA)`,
      kind: 'edge_topology',
      value: edgeTopologyLabel,
    });
  } else if (isolatedPathLabel) {
    rawItems.push({
      id: `path:${isolatedPathLabel}`,
      label: `${isolatedPathLabel.toUpperCase()} (CAMINHO)`,
      kind: 'path',
      value: isolatedPathLabel,
    });
  } else {
    if (activeRing) {
      rawItems.push({
        id: `ring:${activeRing}`,
        label: activeRing.toUpperCase(),
        kind: 'ring',
        value: activeRing,
      });
    }

    if (focusedNodeLabel) {
      rawItems.push({
        id: `node:${focusedNodeLabel}`,
        label: focusedNodeLabel.toUpperCase(),
        kind: 'node',
        value: focusedNodeLabel,
      });
    }
  }

  return rawItems.map((item, idx) => ({
    ...item,
    isCurrent: idx === rawItems.length - 1,
  }));
}

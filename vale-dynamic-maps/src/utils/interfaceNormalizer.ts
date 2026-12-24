/**
 * Normalizador de interfaces Cisco/Industrial (Gi1/0/6 <-> GigabitEthernet1/0/6 <-> 1/0/6)
 * e extrator imune a alterações em ({#IFALIAS}) conforme Seção 5 do Doc 08.
 */

const PREFIX_MAP: Array<{ regex: RegExp; canonicalPrefix: string }> = [
  { regex: /^(?:TenGigabitEthernet|TenGigE|Te)\s*/i, canonicalPrefix: 'te' },
  { regex: /^(?:GigabitEthernet|GigE|Gi)\s*/i, canonicalPrefix: 'gi' },
  { regex: /^(?:FastEthernet|Fa)\s*/i, canonicalPrefix: 'fa' },
  { regex: /^(?:TwentyFiveGigE|Twe)\s*/i, canonicalPrefix: 'twe' },
  { regex: /^(?:FortyGigabitEthernet|Fo)\s*/i, canonicalPrefix: 'fo' },
  { regex: /^(?:Port-channel|Po)\s*/i, canonicalPrefix: 'po' },
  { regex: /^(?:Ethernet|Eth|Et)\s*/i, canonicalPrefix: 'et' },
];

/**
 * Converte qualquer variação de nome de porta para formato canônico curto lowercase:
 *  - "GigabitEthernet1/0/6" -> "gi1/0/6"
 *  - "Gi1/0/6"              -> "gi1/0/6"
 *  - "FastEthernet0/1"      -> "fa0/1"
 *  - "1/0/6"                -> "1/0/6"
 */
export function normalizeInterfaceName(raw: string | undefined | null): string {
  if (!raw) {
    return '';
  }
  const trimmed = raw.trim().replace(/\s+/g, '');
  for (const { regex, canonicalPrefix } of PREFIX_MAP) {
    if (regex.test(trimmed)) {
      return trimmed.replace(regex, canonicalPrefix).toLowerCase();
    }
  }
  return trimmed.toLowerCase();
}

/**
 * Extrai apenas a porção numérica da porta (ex.: "Gi1/0/6" -> "1/0/6") para fallback
 * quando o CSV traz apenas "1/0/6" e o Zabbix traz "GigabitEthernet1/0/6".
 */
export function extractInterfaceSlotNumber(raw: string | undefined | null): string {
  const norm = normalizeInterfaceName(raw);
  const match = norm.match(/(\d+(?:\/\d+)+|\d+)$/);
  return match ? match[1] : norm;
}

/**
 * Extrai a porta normalizada a partir do nome de item do Zabbix, ignorando qualquer
 * texto dentro de parênteses `({#IFALIAS})` para ficar imune a mudanças na description.
 *
 * Exemplos suportados:
 *  - "SIM-SE01-A01-SW01: Interface GigabitEthernet1/1 (UPLINK_DIST): Bits received" -> "gi1/1"
 *  - "Interface Gi1/0/6 (DESC QUALQUER (COM PARENTESES)): Operational status"       -> "gi1/0/6"
 *  - "net.if.in[ifHCInOctets.Gi1_1]"                                                -> "gi1/1"
 */
export function extractInterfaceFromMetricName(metricName: string): string {
  if (!metricName) {
    return '';
  }

  // 1) Padrão Cisco/Zabbix: "Interface <IFNAME> (<IFALIAS>): ..."
  const ifaceMatch = metricName.match(/\bInterface\s+([^\s(:]+)/i);
  if (ifaceMatch && ifaceMatch[1]) {
    return normalizeInterfaceName(ifaceMatch[1]);
  }

  // 2) Fallback para key direta com índice sanitizado (ex.: ifHCInOctets.Gi1_0_6)
  const keyMatch = metricName.match(/\[(?:[^.\]]+\.)?([A-Za-z]{2,}\d+(?:[/_]\d+)*)\]/);
  if (keyMatch && keyMatch[1]) {
    return normalizeInterfaceName(keyMatch[1].replace(/_/g, '/'));
  }

  return '';
}

/**
 * Compara duas interfaces considerando abreviações e fallback numérico (quando uma não tem prefixo).
 */
export function interfacesMatch(a: string | undefined | null, b: string | undefined | null): boolean {
  const na = normalizeInterfaceName(a);
  const nb = normalizeInterfaceName(b);
  if (!na || !nb) {
    return false;
  }
  if (na === nb) {
    return true;
  }
  // Se um dos lados for puramente numérico (ex.: "1/0/6" vs "gi1/0/6"), compara o slot
  const aIsNumericOnly = /^\d+(?:\/\d+)*$/.test(na);
  const bIsNumericOnly = /^\d+(?:\/\d+)*$/.test(nb);
  if (aIsNumericOnly || bIsNumericOnly) {
    return extractInterfaceSlotNumber(na) === extractInterfaceSlotNumber(nb);
  }
  return false;
}

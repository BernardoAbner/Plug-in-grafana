import React, { useEffect } from 'react';
import { Combobox, Field } from '@grafana/ui';
import { StandardEditorProps } from '@grafana/data';
import { MetricSource, SimpleOptions } from '../types';
import { listMetrics, sourceKey, matchMetric } from '../metrics';

/** Selects one metric while preserving its stable data-frame identity. */
export const MetricSelectorEditor = (props: StandardEditorProps<MetricSource | undefined, { cardIndex?: number }>) => {
  const { value, onChange, context, item, settings } = props as any;
  const allAvailable = listMetrics(context?.data ?? []);

  // Extrai o índice do Card Pai (1..5) por múltiplos mecanismos seguros do Grafana
  const cardIndex =
    settings?.cardIndex ??
    item?.settings?.cardIndex ??
    item?.path?.match(/(?:parent_|mc)(\d+)_/)?.[1] ??
    item?.id?.match(/(?:parent_|mc)(\d+)_/)?.[1] ??
    item?.name?.match(/Card Pai (\d+)/)?.[1] ??
    item?.category?.[0]?.match(/Card Pai (\d+)/)?.[1] ??
    context?.path?.match(/(?:parent_|mc)(\d+)_/)?.[1];

  // Obtém a Query do Cluster configurada para este card (ex: "A", "B", etc.)
  const optionsObj = context?.options as SimpleOptions | undefined;
  const rawQueryRef = cardIndex && optionsObj
    ? (optionsObj[`parent_${cardIndex}_query_ref`] as string)
    : undefined;

  const resolveTemplate = (val?: string) =>
    val ? (context?.replaceVariables ? context.replaceVariables(val) : val) : '';

  const queryRef = rawQueryRef ? resolveTemplate(rawQueryRef).trim().toUpperCase() : undefined;

  // Se o Card Pai possui Query configurada (ex: "A"), filtra estritamente para exibir APENAS as métricas desta Query
  const available = queryRef
    ? allAvailable.filter((m) => m.source.refId?.toUpperCase() === queryRef)
    : allAvailable;

  // Verifica se o valor atualmente salvo pertence a outra query diferente da configurada
  const isFromOtherQuery = Boolean(value?.refId && queryRef && value.refId.toUpperCase() !== queryRef);

  // Se o valor salvo é de outra query, limpa automaticamente no Grafana
  useEffect(() => {
    if (isFromOtherQuery) {
      onChange(undefined);
    }
  }, [isFromOtherQuery, onChange]);

  // Encontra a métrica combinando de forma segura
  const matched = !isFromOtherQuery ? matchMetric(available, value) : undefined;
  const selectedValue = matched ? sourceKey(matched.source) : '';

  const defaultOptionLabel = queryRef
    ? available.length > 0
      ? `— Automático / Por Item (Query ${queryRef}) —`
      : `⚠️ Query ${queryRef} sem dados no período`
    : 'Não configurado';

  const options = [
    { value: '', label: defaultOptionLabel },
    ...available.map((entry) => ({
      value: sourceKey(entry.source),
      label: `${entry.frame.refId ?? ''} / ${entry.frame.name ?? ''} / ${entry.label}`,
    })),
  ];

  if (value && !matched && !isFromOtherQuery) {
    const fallbackLabel = value.frameName || value.fieldName || 'Métrica';
    options.push({
      value: sourceKey(value),
      label: `(Ausente) ${value.refId ?? ''} / ${fallbackLabel}`,
    });
  }

  return (
    <Field
      label="Campo"
      description={
        queryRef
          ? `Filtrado exclusivamente pela Query ${queryRef} deste Card. Deixe em "${defaultOptionLabel}" para usar o Nome do Item / Automático.`
          : undefined
      }
    >
      <Combobox
        aria-label="Campo"
        value={selectedValue}
        options={options}
        onChange={(entry) => {
          if (!entry.value) {
            onChange(undefined);
            return;
          }
          const found = available.find((e) => sourceKey(e.source) === entry.value)?.source;
          onChange(found || value);
        }}
      />
    </Field>
  );
};

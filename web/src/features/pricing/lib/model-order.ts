import type { PricingModel } from '../types'

/** Respect the server's catalog order and append unranked models by name. */
export function orderCatalogModels(
  models: PricingModel[],
  order: string[] = []
): PricingModel[] {
  const rank = new Map(order.map((name, index) => [name, index]))
  return [...models].sort(
    (a, b) =>
      (rank.get(a.model_name) ?? order.length) -
        (rank.get(b.model_name) ?? order.length) ||
      (a.model_name || '').localeCompare(b.model_name || '')
  )
}

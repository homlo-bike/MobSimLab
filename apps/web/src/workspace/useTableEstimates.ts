import { useCallback, useMemo, useState } from "react";
import type { Estimate as BenefitEstimate } from "../features/benefits/model";
import type { Triple } from "../features/benefits/params";
import type { Prices } from "../features/costs/economy";
import type { Estimate as CostEstimate } from "../features/costs/model";
import type { EnergyEstimate } from "../features/energy/types";
import type { FareInput } from "../features/fares/model";
import { useAppraisalFacts } from "../features/appraisal/country";

/**
 * Purpose: what the sections of the Tables tab work out and hand to each other in an open project: the cost
 * tables' estimate with its currency and country (for the benefit tables, the fares and the appraisal), the
 * benefit estimate (riders per line for the service table, boardings for the fare revenue), the fare revenue
 * table's input (for the appraisal) and the energy a year (for the calendar runs).
 * Output: the values and the callbacks the sections report them with. Nothing is saved; it is worked out again
 * when the project opens.
 */
export function useTableEstimates() {
  // The cost tables' estimate, currency and country, for the benefit tables.
  const [costInfo, setCostInfo] = useState<{
    estimate: CostEstimate;
    currency: string | null;
    country: string | null;
    /** World Bank income group of the country (HIC, UMC, LMC, LIC), or null; the appraisal's social rate. */
    income: string | null;
    rate: number;
    /** Units of the country's currency per US$ (the World Bank's exchange rate, or the project's own). */
    fx: number;
    /** Local currency units per international $ (the demand model's fares and car costs). */
    ppp: number;
    /** Units of the currency per 2023 international dollar (PPP factor × price escalation), for fares. */
    perIntl: number;
    /** Units of the currency per 2023 US$ (exchange rate × price escalation), for carbon values. */
    perUsd: number;
  } | null>(null);
  const onCostEstimate = useCallback(
    (estimate: CostEstimate, prices: Prices, country: string | null, rate: number, income: string | null) =>
      setCostInfo({
        estimate,
        currency: prices.currency,
        country,
        income,
        rate,
        fx: prices.fx,
        ppp: prices.ppp,
        perIntl: prices.ppp * prices.escalation,
        perUsd: prices.fx * prices.escalation,
      }),
    [],
  );
  // The benefit estimate: riders a weekday per line (low, medium, high) for the service table, and
  // boardings a year for the fare revenue table.
  const [benefitEst, setBenefitEst] = useState<BenefitEstimate | null>(null);
  const riders = useMemo(
    () =>
      benefitEst
        ? (Object.fromEntries(
            benefitEst.rows.filter((r) => r.scope === "line").map((r) => [r.id, r.values.ridership_daily]),
          ) as Record<string, Triple>)
        : null,
    [benefitEst],
  );
  const onBenefitEstimate = useCallback((e: BenefitEstimate | null) => setBenefitEst(e), []);
  // The fare revenue table's input, for the appraisal's fare revenue draws.
  const [fareInput, setFareInput] = useState<FareInput | null>(null);
  const appraisalCosts = useMemo(
    () =>
      costInfo
        ? {
            estimate: costInfo.estimate,
            currency: costInfo.currency,
            income: costInfo.income,
            perIntl: costInfo.perIntl,
            perUsd: costInfo.perUsd,
          }
        : null,
    [costInfo],
  );
  // What the appraisal and the energy section fit to the project's country (income, grid).
  const appraisalFacts = useAppraisalFacts(costInfo?.country ?? null);
  // The energy section's estimate (energy a year), for the calendar runs and the appraisal.
  const [energyEst, setEnergyEst] = useState<EnergyEstimate | null>(null);
  const tableFigures = useMemo(
    () => ({ estimate: costInfo?.estimate ?? null, riders, energy: energyEst }),
    [costInfo?.estimate, riders, energyEst],
  );
  const farePrices = useMemo(
    () => (costInfo ? { currency: costInfo.currency, perIntl: costInfo.perIntl } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the currency and the rate of `costInfo` are read
    [costInfo?.currency, costInfo?.perIntl],
  );
  return {
    costInfo,
    onCostEstimate,
    benefitEst,
    riders,
    onBenefitEstimate,
    fareInput,
    setFareInput,
    appraisalCosts,
    energyEst,
    setEnergyEst,
    appraisalFacts,
    tableFigures,
    farePrices,
  };
}

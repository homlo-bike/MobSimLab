// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ComponentProps,
  type Dispatch,
  type ElementType,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { networkKey, type TestArchive } from "../features/capacity/testSummary";
import type { StreetLinesDoc } from "../features/street-lines/saved";
import type { Network } from "../features/railways/types";
import type { DemandDoc } from "../features/demand/zones";
import { countryCurrency } from "../features/costs/currency";
import type { CostsDoc } from "../features/costs/CostTables";
import type { AppraisalDoc } from "../features/appraisal/model";
import type { FaresDoc } from "../features/fares/model";
import type { ScenariosDoc } from "../features/tables/scenarioModel";
import type { SchematicDoc } from "../features/schematic/Schematic";
import { useI18n } from "../i18n/i18n";
import { lazyNamed, LoadingScreen } from "../shell/lazy";
import { PluginCalculations } from "../plugins/code/PluginCalculations";
import { TablePart, TablesGo, TablesSection } from "../features/tables/sections";
import { shownPart, TablesNav } from "../features/tables/TablesNav";
import { UnroutedNotice } from "../features/tables/UnroutedNotice";
import type { Drawings } from "./useDrawings";

const BenefitTables = lazyNamed(() => import("../features/benefits/BenefitTables"), "BenefitTables");
const DemandSection = lazyNamed(() => import("../features/demand/DemandSection"), "DemandSection");
const LineDesign = lazyNamed(() => import("../features/line-design/LineDesign"), "LineDesign");
const FitSection = lazyNamed(() => import("../features/fit/FitSection"), "FitSection");
const CostTables = lazyNamed(() => import("../features/costs/CostTables"), "CostTables");
const NetworkTables = lazyNamed(() => import("../features/tables/NetworkTables"), "NetworkTables");
const TimetableTables = lazyNamed(() => import("../features/timetables/TimetableTables"), "TimetableTables");
const FareTables = lazyNamed(() => import("../features/fares/FareTables"), "FareTables");
const AppraisalSection = lazyNamed(
  () => import("../features/appraisal/AppraisalSection"),
  "AppraisalSection",
);
const Scenarios = lazyNamed(() => import("../features/tables/Scenarios"), "Scenarios");

type P<C extends ElementType> = ComponentProps<C>;

/** What the Tables tab shows: the project's drawings as last calculated and the figures its groups share. */
export type TablesTabProps = {
  project: { name: string } | null;
  drawings: Drawings;
  editable: boolean;
  /** The railway as last calculated, and whether it has been read. */
  calculated: { ready: boolean; pending: boolean; doc: P<typeof NetworkTables>["railway"] };
  /** The group of tables shown and the part shown of each group; kept by the Workspace across tab changes. */
  tablesView: string;
  tablesParts: Record<string, string>;
  setTablesView: (group: string) => void;
  setTablesParts: Dispatch<SetStateAction<Record<string, string>>>;
  streetLines: P<typeof UnroutedNotice>["streetLines"];
  /** The note above the tables while the railway is not calculated, is out of date or is being calculated. */
  railwayNotice: ReactNode;
  calcStreetLines: P<typeof NetworkTables>["streetLines"];
  calcPluginSaved: P<typeof NetworkTables>["pluginLines"];
  calcPreferences: P<typeof NetworkTables>["preferences"];
  setPreferencesInTab: P<typeof NetworkTables>["onPreferences"];
  riders: P<typeof NetworkTables>["riders"];
  /** The benefit tables' estimate: the Demand section's quick riders before a run. */
  benefitEstimate: P<typeof DemandSection>["quick"];
  setEnergyEst: P<typeof NetworkTables>["onEnergy"];
  currency: P<typeof CostTables>["currency"];
  onCostEstimate: P<typeof CostTables>["onEstimate"];
  /** The project's country (ISO alpha-2), for the price level of the costs. */
  projectCountry: P<typeof CostTables>["country"];
  results: P<typeof CostTables>["results"];
  benefitsApiOfProject: P<typeof BenefitTables>["api"];
  networkTimetable: P<typeof BenefitTables>["timetable"];
  regions: P<typeof BenefitTables>["regions"];
  benefitsDoc: P<typeof BenefitTables>["doc"];
  /** With the country's units per US$ (`fx`), for the scenarios when the project chose no currency. */
  costInfo: (NonNullable<P<typeof BenefitTables>["costs"]> & { fx?: number }) | null;
  onBenefitEstimate: P<typeof BenefitTables>["onEstimate"];
  usedRidership: P<typeof AppraisalSection>["demand"];
  accessResult: P<typeof AppraisalSection>["access"];
  /** Told what the GIS tab's map of where the benefits land needs (#315). */
  onZoneMap?: P<typeof AppraisalSection>["onZoneMap"];
  demandRuns: P<typeof DemandSection>["runs"];
  lineDesigns: P<typeof LineDesign>["designs"];
  simulatedRiders: P<typeof DemandSection>["simulated"];
  benefitEst: P<typeof FareTables>["benefits"];
  calcPluginLineList: P<typeof FareTables>["pluginLines"];
  farePrices: P<typeof FareTables>["prices"];
  setFareInput: P<typeof FareTables>["onInput"];
  appraisalCosts: P<typeof AppraisalSection>["costs"];
  fareInput: P<typeof AppraisalSection>["fares"];
  /** The energy section's estimate, for the service's own emissions in the appraisal. */
  energyEst: P<typeof AppraisalSection>["energy"];
  /** What the appraisal and the energy section fit to the project's country (income, grid). */
  appraisalFacts: P<typeof AppraisalSection>["facts"];
  /** Opens Project preferences on a section (where a value the tables use is set, such as the currency). */
  onOpenPreferences?: (section: string) => void;
  /** The full simulation each scenario reads, for Compare scenarios (`useScenarioRuns`). */
  scenarioRuns?: P<typeof Scenarios>["runs"];
  /** Shows a scenario in Sim Lab to Run it (Compare scenarios); absent for people who may not run. */
  onRunScenario?: P<typeof Scenarios>["onRun"];
};

/**
 * Purpose: the Tables tab of a project: the groups of tables (network, timetables, costs, benefits, demand,
 * fares, appraisal, scenarios), one shown at a time and all kept mounted, as the appraisal reads what the
 * others work out.
 * Inputs: the project's drawings and the values the groups share (see TablesTabProps).
 * Outputs: the tab's content.
 * Side effects: the tables save their documents and results through `drawings` and `results`.
 */
export function TablesTab({
  project,
  drawings,
  editable,
  calculated,
  tablesView,
  tablesParts,
  setTablesView,
  setTablesParts,
  streetLines,
  railwayNotice,
  calcStreetLines,
  calcPluginSaved,
  calcPreferences,
  setPreferencesInTab,
  riders,
  benefitEstimate,
  setEnergyEst,
  currency,
  onCostEstimate,
  projectCountry,
  results,
  benefitsApiOfProject,
  networkTimetable,
  regions,
  benefitsDoc,
  costInfo,
  onBenefitEstimate,
  usedRidership,
  accessResult,
  onZoneMap,
  demandRuns,
  lineDesigns,
  simulatedRiders,
  benefitEst,
  calcPluginLineList,
  farePrices,
  setFareInput,
  appraisalCosts,
  fareInput,
  energyEst,
  appraisalFacts,
  onOpenPreferences,
  scenarioRuns,
  onRunScenario,
}: TablesTabProps) {
  const { t } = useI18n();
  const scroll = useRef<HTMLDivElement>(null);
  // The system tests by network, read again whenever the tables are shown, for crowding and reliability
  // against a saved scenario (#304).
  const [archive, setArchive] = useState<TestArchive | null>(null);
  useEffect(() => {
    if (!results) return;
    let alive = true;
    results
      .load<TestArchive>("test-archive")
      .then((a) => alive && setArchive(a?.value ?? null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [results, tablesView]);
  const drawnRailway = drawings.doc<Network>("railway");
  const drawnStreet = drawings.doc<StreetLinesDoc>("street-lines");
  const scenariosDoc = drawings.doc<ScenariosDoc>("scenarios");
  const tests = useMemo(
    () => ({
      scenarios: scenariosDoc?.scenarios ?? [],
      archive,
      now: networkKey(drawnRailway, drawnStreet?.lines),
    }),
    [scenariosDoc, archive, drawnRailway, drawnStreet],
  );
  const go = (section: string, anchor?: string) => {
    const g = section.split(".")[0]!;
    setTablesView(g);
    setTablesParts((p) => ({ ...p, [g]: section }));
    // After the section is shown.
    setTimeout(() => {
      const el = anchor ? document.getElementById(anchor) : null;
      if (el) el.scrollIntoView?.({ block: "center" });
      else scroll.current?.scrollTo?.({ top: 0 });
    }, 0);
  };
  return (
    <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto bg-slate-50">
      <section aria-label={t("tables.title")} className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-10">
        <p className="text-slate-600">{t("tables.intro")}</p>
        {project && drawings.loaded && calculated.ready ? (
          <div className="mt-6 md:flex md:items-start md:gap-8">
            {/* One group of tables at a time, chosen here: a list beside them on wide screens, a row on top on
                narrow ones. Every group stays mounted (only hidden), because the appraisal reads the costs,
                benefits and fares the other groups work out. */}
            <TablesNav
              t={t}
              view={tablesView}
              parts={tablesParts}
              onGroup={(g) => {
                setTablesView(g);
                scroll.current?.scrollTo?.({ top: 0 });
              }}
              onPart={(g, part) => {
                setTablesView(g);
                setTablesParts((p) => ({ ...p, [g]: part }));
                scroll.current?.scrollTo?.({ top: 0 });
              }}
            />
            <TablesGo.Provider value={go}>
              <TablesSection.Provider value={shownPart(tablesView, tablesParts)}>
                <div className="min-w-0 flex-1">
                  {/* Every group reads the street lines' saved routes: a route with parts not found is named
                    above them all. */}
                  <UnroutedNotice streetLines={streetLines} />
                  {railwayNotice && <div className="mb-4">{railwayNotice}</div>}
                  <div
                    id="tables-network"
                    role="region"
                    aria-labelledby="tables-tab-network"
                    hidden={tablesView !== "network"}
                  >
                    <LoadingScreen>
                      <NetworkTables
                        railway={calculated.doc}
                        streetLines={calcStreetLines}
                        pluginLines={calcPluginSaved}
                        preferences={calcPreferences}
                        onPreferences={setPreferencesInTab}
                        riders={riders}
                        onEnergy={setEnergyEst}
                        countryGrid={appraisalFacts?.grid ?? null}
                        notCalculated={calculated.pending}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-timetables"
                    role="region"
                    aria-labelledby="tables-tab-timetables"
                    hidden={tablesView !== "timetables"}
                  >
                    <LoadingScreen>
                      <TimetableTables
                        projectName={project.name}
                        railway={calculated.doc}
                        streetLines={calcStreetLines}
                        pluginLines={calcPluginSaved}
                        preferences={calcPreferences}
                        onPreferences={setPreferencesInTab}
                        {...(onOpenPreferences
                          ? { onOpenCalendar: () => onOpenPreferences("calendar") }
                          : {})}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-costs"
                    role="region"
                    aria-labelledby="tables-tab-costs"
                    hidden={tablesView !== "costs"}
                  >
                    <LoadingScreen>
                      <CostTables
                        railway={calculated.doc}
                        notCalculated={calculated.pending}
                        streetLines={calcStreetLines}
                        pluginLines={calcPluginSaved}
                        preferences={calcPreferences}
                        onPreferences={setPreferencesInTab}
                        costs={drawings.doc<CostsDoc>("costs")}
                        onCosts={editable ? (d) => drawings.set("costs", d) : undefined}
                        currency={currency}
                        {...(onOpenPreferences
                          ? { onOpenCurrency: () => onOpenPreferences("currency") }
                          : {})}
                        onEstimate={onCostEstimate}
                        country={projectCountry}
                        results={results}
                        canSave={editable}
                        regions={regions}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-benefits"
                    role="region"
                    aria-labelledby="tables-tab-benefits"
                    hidden={tablesView !== "benefits"}
                  >
                    <LoadingScreen>
                      <BenefitTables
                        api={benefitsApiOfProject}
                        timetable={networkTimetable}
                        regions={regions}
                        preferences={calcPreferences}
                        onPreferences={setPreferencesInTab}
                        doc={benefitsDoc}
                        onDoc={editable ? (d) => drawings.set("benefits", d) : undefined}
                        costs={costInfo}
                        onEstimate={onBenefitEstimate}
                        ridership={usedRidership}
                        results={results}
                        canSave={editable}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-demand"
                    role="region"
                    aria-labelledby="tables-tab-demand"
                    hidden={tablesView !== "demand"}
                  >
                    <LoadingScreen>
                      <DemandSection
                        timetable={networkTimetable}
                        regions={regions}
                        preferences={calcPreferences}
                        doc={drawings.doc<DemandDoc>("demand")}
                        costs={costInfo}
                        runs={demandRuns}
                        canEdit={editable}
                        simulated={simulatedRiders}
                        quick={benefitEstimate}
                        api={benefitsApiOfProject}
                      />
                    </LoadingScreen>
                    <TablePart id="demand.results">
                      <PluginCalculations
                        data={{ timetable: networkTimetable, streetLines: streetLines?.lines ?? [] }}
                      />
                    </TablePart>
                    <TablePart id="demand.fit">
                      <LoadingScreen>
                        <FitSection
                          simulated={simulatedRiders}
                          demand={drawings.doc<DemandDoc>("demand")}
                          boardings={benefitsDoc?.boardings}
                          preferences={calcPreferences}
                          timetable={networkTimetable}
                          onDemand={editable ? (d) => drawings.set("demand", d) : undefined}
                          onBoardings={
                            editable
                              ? (b) => drawings.set("benefits", { ...(benefitsDoc ?? {}), boardings: b })
                              : undefined
                          }
                        />
                      </LoadingScreen>
                    </TablePart>
                    <TablePart id="demand.design">
                      <LoadingScreen>
                        <LineDesign
                          simulation={simulatedRiders ?? null}
                          designs={lineDesigns}
                          canRun={editable}
                          currency={currency?.code ?? null}
                          onScenariosSaved={(v) => drawings.remoteSaved("scenarios", v, null)}
                        />
                      </LoadingScreen>
                    </TablePart>
                  </div>
                  <div
                    id="tables-fares"
                    role="region"
                    aria-labelledby="tables-tab-fares"
                    hidden={tablesView !== "fares"}
                  >
                    <LoadingScreen>
                      <FareTables
                        benefits={benefitEst}
                        railway={calculated.doc}
                        streetLines={calcStreetLines}
                        pluginLines={calcPluginLineList}
                        prefs={calcPreferences?.values}
                        schematic={drawings.doc<SchematicDoc>("schematic")}
                        boardings={benefitsDoc?.boardings}
                        prices={farePrices}
                        doc={drawings.doc<FaresDoc>("fares")}
                        onDoc={editable ? (d) => drawings.set("fares", d) : undefined}
                        onInput={setFareInput}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-appraisal"
                    role="region"
                    aria-labelledby="tables-tab-appraisal"
                    hidden={tablesView !== "appraisal"}
                  >
                    <LoadingScreen>
                      <AppraisalSection
                        costs={appraisalCosts}
                        benefits={benefitEst}
                        fares={fareInput}
                        energy={energyEst}
                        facts={appraisalFacts}
                        demand={usedRidership}
                        regions={regions}
                        access={accessResult}
                        onZoneMap={onZoneMap}
                        preferences={calcPreferences}
                        onPreferences={setPreferencesInTab}
                        doc={drawings.doc<AppraisalDoc>("appraisal")}
                        onDoc={editable ? (d) => drawings.set("appraisal", d) : undefined}
                        tests={tests}
                      />
                    </LoadingScreen>
                  </div>
                  <div
                    id="tables-scenarios"
                    role="region"
                    aria-labelledby="tables-tab-scenarios"
                    hidden={tablesView !== "scenarios"}
                  >
                    <LoadingScreen>
                      <Scenarios
                        railway={calculated.doc}
                        notCalculated={calculated.pending}
                        streetLines={calcStreetLines}
                        preferences={calcPreferences}
                        doc={drawings.doc<ScenariosDoc>("scenarios")}
                        currency={currency ?? countryCurrency(costInfo?.currency, costInfo?.fx)}
                        onChange={editable ? (d) => drawings.set("scenarios", d) : undefined}
                        results={results}
                        canSave={editable}
                        runs={scenarioRuns}
                        onRun={onRunScenario}
                      />
                    </LoadingScreen>
                  </div>
                </div>
              </TablesSection.Provider>
            </TablesGo.Provider>
          </div>
        ) : (
          <p role="status" className="mt-6 text-slate-500">
            {t("common.loading")}
          </p>
        )}
      </section>
    </div>
  );
}

import { useMemo, useRef } from "react";
import { focusCommentObject } from "../comments/focus";
import { ruleOfMessage } from "../../workspace/checkRules";
import { useEngineText } from "../../i18n/engine";
import { useI18n } from "../../i18n/i18n";
import { acceptByRule, acceptGroupedCurves, groupedCurvesOf, TIGHT_CURVES_KEY } from "./acceptByRule";
import { railIssueFix } from "./railFixes";
import type { RailPanelProps as Props } from "./railPanelTypes";

/**
 * Purpose: the railway panel's checks of the drawing, each with what it is about, how to show it and how to fix
 * it, for the top bar's Checks list. Output: the checks, worked out again only when the findings or the drawing
 * change. Side effects: none; their links call the panel's actions as they are when clicked.
 */
export function useRailDrawingChecks(props: Props) {
  const { t } = useI18n();
  const issueText = useEngineText();
  const { doc, view, actions: a } = props;

  // The top bar's checks are of the drawing, not of a track half drawn (B098).
  const drawn = props.drawnIssues ?? view.issues;
  const published = [...drawn, ...(props.extraIssues ?? [])];
  // The panel's actions as they are now: the checks below are kept between renders, and their links call these.
  const latestActions = useRef(a);
  latestActions.current = a;
  // The checks with what each is about and how to fix it, worked out again only when the findings or the drawing
  // change. Worked out on every render, the 3,535 checks of the Syria railway with their fixes made hundreds of MB
  // a minute for the page to collect, and a phone browser closed the tab (phone crash, 23 Dec 2026).
  return useMemo(() => {
    // Name what a check is about, so the list says where without clicking each one.
    const about = (id: number | null): string | undefined => {
      if (id === null) return undefined;
      const st = doc.stations.find((x) => x.id === id);
      if (st) return st.name || `${t("rail.station")} ${id}`;
      const tr = doc.tracks.find((x) => x.id === id);
      if (tr) return tr.name || t("rail.trackN", { id });
      if (doc.switches.some((x) => x.id === id)) return `${t("rail.switch")} ${id}`;
      const co = doc.changeovers?.find((x) => x.id === id);
      if (co) return co.name || t("rail.changeover");
      return undefined;
    };
    // A network check's finding says which of its layers it comes from.
    const detail = (i: (typeof published)[number]): string | undefined => {
      const what = about(i.ref_id);
      if (!i.layer) return what;
      const layer = t(i.layer === 3 ? "rail.netcheck.layer3" : "rail.netcheck.layer2");
      return what ? `${layer} · ${what}` : layer;
    };
    // What to do about a check, under it in the Checks list (the fixes list, approved group by group).
    const fixOf = (i: (typeof published)[number]) => {
      const local = a.local;
      if (!local) return {};
      const f = railIssueFix(
        i,
        {
          doc,
          setDoc: (d) => latestActions.current.setDoc(d),
          select: (x) => latestActions.current.select(x),
          showIssue: (at, ref) => latestActions.current.showIssue(at, ref),
          local,
          remove: (id) => latestActions.current.remove(id),
          signals: view.signals,
          stations: view.stations,
          centreOf: (id) => {
            const tr = view.tracks.find((x) => x.id === id);
            return tr && tr.centre.length > 1 ? tr.centre.map((ll) => local(ll)) : null;
          },
        },
        {
          setRadius: (radius) => t("fix.setRadius", { radius }),
          widenAll: t("fix.widenAll"),
          showPoint: t("fix.showPoint"),
          showSteepest: t("fix.showSteepest"),
          makeElevated: t("fix.makeElevated"),
          makeUnderground: t("fix.makeUnderground"),
          adviceRampLength: t("fix.advice.rampLength"),
          adviceStationGround: t("fix.advice.stationGround"),
          setStorage: t("fix.setStorage"),
          deleteTrack: t("fix.deleteTrack"),
          selectTrack: t("fix.selectTrack"),
          removeExtraPoints: t("fix.removeExtraPoints"),
          tidyPoints: (count) => t("fix.tidyPoints", { count }),
          addChangeover: t("fix.addChangeover"),
          matchLevel: t("fix.matchLevel"),
          deleteChangeover: t("fix.deleteChangeover"),
          adviceJoinStorage: t("fix.advice.joinStorage"),
          adviceSameGauge: t("fix.advice.sameGauge"),
          lengthenPlatform: (length) => t("fix.lengthenPlatform", { length }),
          selectStation: t("fix.selectStation"),
          selectSwitch: t("fix.selectSwitch"),
          selectSignal: t("fix.selectSignal"),
          makeMainSignal: t("fix.makeMainSignal"),
          deleteSignal: t("fix.deleteSignal"),
          adviceDiamondFlat: t("fix.advice.diamondFlat"),
          resetSignals: t("rail.resetSignals"),
        },
      );
      return {
        ...(f.advice ? { advice: f.advice } : {}),
        ...(f.fixes?.length ? { fixes: f.fixes } : {}),
      };
    };
    // How many findings of each rule can still be accepted, for "accept all like this" under each of them.
    const acceptable = new Map<string, number>();
    for (const i of published)
      if (i.accept && i.accepted === undefined && i.msg?.key)
        acceptable.set(i.msg.key, (acceptable.get(i.msg.key) ?? 0) + 1);
    const acceptAllOf = (i: (typeof published)[number]) => {
      const key = i.msg?.key;
      // A track's grouped error of many tight curves: accept all its curves with one reason.
      if (a.local && key === TIGHT_CURVES_KEY && i.ref_id !== null && i.accepted === undefined) {
        const track = i.ref_id;
        const count = groupedCurvesOf(published, track).length;
        if (!count) return {};
        return {
          acceptAll: {
            count,
            run: (reason: string, inView: boolean) => {
              const box = inView ? (latestActions.current.viewBox?.() ?? null) : null;
              if (inView && !box) return 0;
              const r = acceptGroupedCurves(doc, published, track, reason, box);
              if (r.count) latestActions.current.setDoc(r.doc);
              return r.count;
            },
          },
        };
      }
      if (!a.local || !i.accept || i.accepted !== undefined || !key) return {};
      return {
        acceptAll: {
          count: acceptable.get(key) ?? 0,
          run: (reason: string, inView: boolean) => {
            const box = inView ? (latestActions.current.viewBox?.() ?? null) : null;
            if (inView && !box) return 0;
            const r = acceptByRule(doc, published, key, reason, box);
            if (r.count) latestActions.current.setDoc(r.doc);
            return r.count;
          },
        },
      };
    };
    return published.map((i, k) => ({
      severity: i.severity,
      // The drawing's own findings, which a run that builds it finds again (SIM-1).
      ...(k < drawn.length ? { drawing: true } : {}),
      text: issueText(i),
      ...(detail(i) ? { detail: detail(i) } : {}),
      ...(i.at || i.ref_id ? { onShow: () => latestActions.current.showIssue(i.at, i.ref_id) } : {}),
      // A check about a service line (trips that could not run) opens the line, as a comment on it does.
      ...(i.line !== undefined && !i.at && !i.ref_id
        ? { serviceLine: i.line, onShow: () => focusCommentObject("service-line", i.line!) }
        : {}),
      ...(ruleOfMessage(i.msg?.key) ? { rule: ruleOfMessage(i.msg?.key) } : {}),
      ...(i.accepted !== undefined ? { accepted: true } : {}),
      ...(i.grouped ? { grouped: true } : {}),
      ...(i.trips_lost ? { tripsLost: i.trips_lost } : {}),
      ...fixOf(i),
      ...acceptAllOf(i),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the findings and the drawing they are of, see above
  }, [
    view.issues,
    props.drawnIssues,
    props.extraIssues,
    doc,
    view.signals,
    view.stations,
    view.tracks,
    a.local,
    t,
    issueText,
  ]);
}

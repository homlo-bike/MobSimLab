import type { otherProjectsEn } from "./en";

/** Kiswahili: messages of the other projects shown as read-only map layers. */
export const otherProjectsSw: Record<keyof typeof otherProjectsEn, string> = {
  "otherProjects.tag": "Mradi mwingine",
  "otherProjects.unnamed": "Mradi mwingine",
  "otherProjects.add": "Onyesha mradi mwingine…",
  "otherProjects.pick": "Mradi wa kuonyesha",
  "otherProjects.choose": "Chagua mradi",
  "otherProjects.none": "Hakuna miradi mingine unayoweza kufungua",
  "otherProjects.loading": "Inapakia miradi yako…",
  "otherProjects.pickHint":
    "Mtandao wake unaonekana kama safu ya kusoma tu kwa kila mtu katika mradi huu. Ni picha ya wakati mmoja: mabadiliko yaliyofanywa huko yanaonekana hapa mtu akiisasisha.",
  "otherProjects.addThis": "Onyesha",
  "otherProjects.adding": "Inachukua picha…",
  "otherProjects.close": "Funga",
  "otherProjects.full": "Miradi mingine isiyozidi {n} inaweza kuonyeshwa.",
  "otherProjects.snapshot": "Picha ya {date}:",
  "otherProjects.counts": "Njia {lines}, vituo {stops}, stesheni {stations}, karakana {depots}.",
  "otherProjects.readOnly":
    "Kusoma tu. Bofya njia, kituo, stesheni, karakana au reli kuona ni nini. Vituo na stesheni mpya hujishikiza kwenye vituo na stesheni zake.",
  "otherProjects.show": "Onyesha",
  "otherProjects.element.lines": "Njia",
  "otherProjects.element.stops": "Vituo na stesheni",
  "otherProjects.element.depots": "Karakana",
  "otherProjects.element.tracks": "Reli",
  "otherProjects.refresh": "Sasisha picha",
  "otherProjects.refreshing": "Inasasisha…",
  "otherProjects.remove": "Ondoa",
  "otherProjects.failed": "Imeshindwa kuchukua picha ya {name}: {error}",
  "otherProjects.tooLarge": "Picha ni kubwa mno kuhifadhiwa na mradi huu. Ondoa mradi mwingine kwanza.",
  "otherProjects.kind.line": "Njia",
  "otherProjects.kind.stop": "Kituo",
  "otherProjects.kind.station": "Stesheni",
  "otherProjects.kind.depot": "Karakana",
  "otherProjects.kind.track": "Reli",
  "otherProjects.click.lines": "Njia: {lines}",
  "otherProjects.click.note": "Mradi mwingine, kusoma tu (picha ya {date})",
};

/** One section of the guide: a heading and its paragraphs (names of buttons and tabs may be **bold**). */
export interface GuideSection {
  id: string;
  title: string;
  body: string[];
}

/** The guide to the whole app, in one language. */
export type Guide = readonly GuideSection[];

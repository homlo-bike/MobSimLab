/**
 * The replay's clock for the pop-ups: the moment the replay was drawn last, read again each time it is drawn,
 * at most four times a second, so a card open while the replay plays does not render again on every frame.
 */
import { useEffect, useState } from "react";
import type { ReplayDeck } from "./replayDeck";

/** How often a pop-up follows the clock while the replay plays, ms. */
const EVERY_MS = 250;

/** Purpose: the replay's time, s after midnight (null before it is first drawn), read at most every 250 ms. */
export function useReplayClock(deck: ReplayDeck): number | null {
  const [time, setTime] = useState<number | null>(() => deck.time());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let readAt = 0;
    const read = () => {
      timer = null;
      readAt = Date.now();
      setTime(deck.time());
    };
    read();
    const stop = deck.onDraw(() => {
      if (timer !== null) return;
      timer = setTimeout(read, Math.max(0, EVERY_MS - (Date.now() - readAt)));
    });
    return () => {
      stop();
      if (timer !== null) clearTimeout(timer);
    };
  }, [deck]);
  return time;
}

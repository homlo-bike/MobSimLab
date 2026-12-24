/**
 * Fields that take the browser's saved contact details or past entries only when they say so.
 *
 * MobSimLab's text fields name things in a project (a depot, a line, a stop, a scenario), never the person, but a
 * browser guesses from a field's label: one labelled "Name" was offered names from the person's contacts. A field
 * that sets `autocomplete` itself (the sign-in, a URL, a new password) keeps its own; every other text field gets
 * `autocomplete="off"` as it is added to the page.
 */
const TEXT_TYPES = new Set(["", "text", "search", "email", "url", "tel", "number"]);

/** Purpose: turn the browser's suggestions off on an input that did not ask for them. */
export function markInput(el: Element): void {
  if (!(el instanceof HTMLInputElement) || el.hasAttribute("autocomplete")) return;
  if (!TEXT_TYPES.has((el.getAttribute("type") ?? "").toLowerCase())) return;
  el.setAttribute("autocomplete", "off");
}

/** Purpose: the inputs of a node added to the page, itself included. */
function markAll(node: Node): void {
  if (!(node instanceof Element)) return;
  markInput(node);
  node.querySelectorAll("input:not([autocomplete])").forEach(markInput);
}

/**
 * Purpose: from now on, every text input added under `root` without its own `autocomplete` gets
 * `autocomplete="off"`. Inputs: the element the app renders into. Output: what stops watching.
 * Side effects: sets the attribute on inputs; watches the page for new ones.
 */
export function stopAutofill(root: Element): () => void {
  markAll(root);
  const seen = new MutationObserver((changes) => {
    for (const c of changes) c.addedNodes.forEach(markAll);
  });
  seen.observe(root, { childList: true, subtree: true });
  return () => seen.disconnect();
}

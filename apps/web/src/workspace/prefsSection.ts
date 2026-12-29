// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The Project preferences section each project showed last, so saving the project (which draws the page anew)
 * keeps it, and so a link in another tab can open Preferences on the section it names. Its own module, so such a
 * link does not load Project preferences itself.
 */
export const lastSection = new Map<string, string>();

/**
 * Purpose: make Project preferences open on a section the next time it is shown, for a link in another tab
 * ("Change the modes" in Create). Inputs: the project's id and the section's id. Side effects: remembers it.
 */
export function showPreferencesSection(projectId: string, section: string): void {
  lastSection.set(projectId, section);
  focusOnShow.add(projectId);
}

/** Projects whose Preferences, opened from a link, give keyboard focus to the section shown. */
export const focusOnShow = new Set<string>();

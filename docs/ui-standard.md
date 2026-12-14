# UI and text standard

This standard applies to every tab, panel, dialog, menu and tool in the app. Every pull request that changes the
interface follows it.

## 1. Working rules

1. **Only build what the maintainer asked for.** No extra buttons, options, panels or behaviour. If something is
   unclear, ask first.
2. **No half-done UI.** A control ships only when it fully works (see section 6). No dead buttons, placeholders or
   "coming soon".
3. **Every text change needs the maintainer's approval, one string at a time.** Each new or rewritten text is shown
   as *current → proposed*. The maintainer approves, rejects, or writes their own. Only approved text ships.

## 2. Text

| Where | Rule |
|---|---|
| Buttons, options, menu items, tabs, column headers | Key words only: 1 to 3 words, no full sentence, no full stop. Values filled in, such as a name, time or count, are not counted. |
| Text blocks (help, descriptions, notices, empty states) | Two sentences at most. |
| Errors and warnings | What is wrong and what to do, two sentences at most. |
| Units | Shown with the number or in the header, never explained in prose. |

- Say a thing once. A heading is not repeated in the text below it.
- Prefer an icon to a sentence when the meaning is standard.
- New English text is approved first, then translated into the other languages.

## 3. Icons and hover labels

- Standard actions use an icon, not words: close, add, delete, edit, search, settings, help, play, pause, undo,
  redo, download, upload, more.
- One icon means one thing across the whole app. Icons come only from the shared icon set
  (`apps/web/src/shell/icons.tsx`).
- Every icon-only button shows a hover label after 2 seconds, and at once on keyboard focus. The label is 1 to 3
  words and matches the screen-reader label.
  The shared hover label (`apps/web/src/shell/HoverLabel.tsx`) does this for every `.icon-btn` from its
  `aria-label`, or from `data-hover-label` when the hover text adds a keyboard shortcut. Icon buttons never use
  `title`, which would show the browser's own tooltip at once.
- A hover label never holds information the user needs to complete a task.

## 4. Layout and clutter

- One main action per panel, in the same place every time.
- Common options are visible. Rarely used options sit behind one **More** toggle.
- Close sits at the top end of every dialog and panel. Confirm and cancel sit at the bottom end.
- Only the shared parts are used: buttons (`.btn`), icon buttons (`.icon-btn`), fields (`.field`), inputs
  (`.input`), segmented switches (`.seg`), dialogs and popovers. No one-off styles or colours.
- Touch targets are at least 44 px. Everything works on phone and desktop, in light and dark mode, and right to
  left.

## 5. States every control needs

Loading, empty, error, disabled and success are each designed, not left blank. A disabled control's hover label
says why in key words.

## 6. Definition of done for UI work

- [ ] The maintainer asked for it, and nothing was added beyond the ask.
- [ ] All text approved by the maintainer, string by string.
- [ ] Labels are key words, text blocks two sentences at most.
- [ ] Icon-only buttons have a 2 second hover label.
- [ ] All states from section 5 are built.
- [ ] Checked on desktop and phone, light and dark, left to right and right to left, and by keyboard.
- [ ] Desktop and phone screenshots attached to the pull request.

## 7. Automatic checks

| Check | Where |
|---|---|
| English labels longer than 3 words, and text blocks longer than two sentences | `apps/web/test/uiStandard.test.ts` |
| Icon-only buttons without a label, or with a `title` | `apps/web/test/uiStandard.test.ts` |
| Hover label timing (2 seconds, at once on focus) | `apps/web/test/hoverLabel.test.tsx` |
| Screenshot of each main tab on desktop and phone, light and dark | `apps/web/e2e/screens.spec.ts` |

Text and buttons that broke the rules before this standard are listed in
`apps/web/test/ui-standard-baseline.json`. A new breach fails the build. An entry that has been fixed but is still
listed does not, so parallel pull requests do not break each other; the list is pruned after each fix.

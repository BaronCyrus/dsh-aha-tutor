// The page's navigation: icons with their names, or icons only. Framework-
// free so it can be tested without a browser.

// Below this width of the plugin's page the names would leave the page too
// little room: the navigation shows its icons and opens over the page for
// one pick.
export const NAV_NARROW = 640

// The screens that keep the navigation to its icons, as a narrow page does:
// a lesson, whose board needs the room. Instant answers and explainer shorts
// have a board too, but the navigation itself opens them, and folding it
// there pulled it from under the pointer that had just picked them (#8): they
// keep the learner's choice, and their fold button changes it.
export const FOLDING_SCREENS = Object.freeze(['lesson'])

// What the navigation shows:
// - 'open': icons and names;
// - 'folded': icons only, each name in a bubble on hover or keyboard focus;
// - 'peek': opened over the page.
// choice is the learner's 'open' or 'folded', kept in this browser. A narrow
// page and a folding screen leave it aside, and the pages after them show it
// again.
export function navState({ choice, narrow, folding = false, peek }) {
  if (narrow || folding) return peek ? 'peek' : 'folded'
  return choice === 'folded' ? 'folded' : 'open'
}

// The fold button. On a narrow page or a folding screen it opens or closes
// the navigation over the page and keeps the learner's choice; otherwise it
// flips the choice.
export function foldNav({ choice, narrow, folding = false, peek }) {
  if (narrow || folding) return { choice, peek: !peek }
  return { choice: choice === 'folded' ? 'open' : 'folded', peek: false }
}

// Where a folded icon's name goes: beside the icon, centred on it, in the
// page's coordinates (both boxes as getBoundingClientRect gives them).
export function tipPlace(icon, page, gap = 8) {
  return { top: icon.top - page.top + icon.height / 2, left: icon.right - page.left + gap }
}

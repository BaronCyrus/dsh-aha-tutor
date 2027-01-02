// A course outline as a mind map that grows to the right: the course at the
// left, then its units, lectures and lessons, each centred on what hangs from
// it. Text sizes are estimated, not measured, so the map can be laid out
// while the outline is still being written. Pure geometry.

// Per level: widest box, font size, line height and padding, in CSS pixels.
export const MAP_LEVELS = Object.freeze([
  { maxWidth: 210, font: 16, line: 22, padX: 16, padY: 11 },
  { maxWidth: 220, font: 14.5, line: 20, padX: 14, padY: 9 },
  { maxWidth: 210, font: 13.5, line: 19, padX: 12, padY: 8 },
  { maxWidth: 250, font: 13.5, line: 19, padX: 12, padY: 7 },
])
export const MAP_GAP = Object.freeze({ x: 56, y: 10, unit: 18, meta: 20 })
// Room for borders, bold type and fonts a little wider than estimated.
const SLACK = 12

const WIDE = /[⺀-￿]/u

// How wide a line of text is drawn, in pixels at this font size.
export function textWidth(value, font) {
  let width = 0
  for (const char of String(value ?? '')) width += WIDE.test(char) ? font : char === ' ' ? font * 0.3 : font * 0.58
  return width
}

// What stands under a title, side by side: its font, the gap between two of
// them, and the border and padding of the one that is a tag (.aha-mapMeta).
const UNDER = Object.freeze({ font: 11.5, gap: 6, tag: 14 })
const underWidth = words => (words?.length ? words.reduce((sum, word) => sum + textWidth(word, UNDER.font), 0) + UNDER.gap * (words.length - 1) + UNDER.tag : 0)

function box(title, level, meta) {
  const spec = MAP_LEVELS[level]
  const inner = spec.maxWidth - spec.padX * 2 - SLACK
  const width = textWidth(title, spec.font)
  const lines = Math.max(1, Math.ceil(width / inner))
  return {
    w: Math.ceil(Math.min(spec.maxWidth, Math.max(56, Math.max(width, underWidth(meta?.words)) + spec.padX * 2 + SLACK))),
    h: Math.ceil(lines * spec.line + spec.padY * 2 + (meta ? MAP_GAP.meta : 0)),
  }
}

// Places a forest that grows to the right. Each level has a column as wide as
// its widest box; what hangs from nothing else stacks downwards, and a node
// stands at the middle of what hangs from it, never over the one above it in
// its column. roots: nodes { key, children }; sizeOf(node, level): { w, h };
// room(level): what sets a node of that level apart from the one before it,
// besides the gap. Returns places, in reading order ({ node, level, x, y, w,
// h }), links ({ from, to }, by key) and the size of it all.
export function placeForest(roots, { sizeOf, gap = MAP_GAP, room = () => 0 }) {
  const sizes = new Map()
  const columns = []
  const measure = (node, level) => {
    const size = sizeOf(node, level)
    sizes.set(node, size)
    columns[level] = Math.max(columns[level] ?? 0, size.w)
    for (const child of node.children) measure(child, level + 1)
  }
  for (const root of roots) measure(root, 0)
  const columnX = [0]
  for (let level = 1; level < columns.length; level += 1) columnX[level] = columnX[level - 1] + columns[level - 1] + gap.x

  let cursor = 0
  const bottoms = columns.map(() => -Infinity)
  const places = []
  const links = []
  const place = (node, level) => {
    const { w, h } = sizes.get(node)
    // Listed before what hangs from it, which is placed first.
    const spot = { node, level, x: columnX[level], y: 0, w, h }
    places.push(spot)
    let centre
    if (!node.children.length) {
      centre = cursor + h / 2
      cursor += h + gap.y
    } else {
      const centres = node.children.map((child, index) => {
        if (index > 0) cursor += room(level + 1)
        return place(child, level + 1)
      })
      centre = (centres[0] + centres.at(-1)) / 2
      for (const child of node.children) links.push({ from: node.key, to: child.key })
    }
    spot.y = Math.max(centre - h / 2, bottoms[level] + gap.y)
    bottoms[level] = spot.y + h
    cursor = Math.max(cursor, spot.y + h + gap.y)
    return spot.y + h / 2
  }
  roots.forEach((root, index) => {
    if (index > 0) cursor += room(0)
    place(root, 0)
  })
  // A box taller than the only one that hangs from it begins above it.
  const top = Math.min(0, ...places.map(({ y }) => y))
  for (const spot of places) spot.y -= top
  return { places, links, width: Math.max(0, ...places.map(({ x, w }) => x + w)), height: Math.max(0, ...places.map(({ y, h }) => y + h)) }
}

// tree: { title, units: [{ key, title, lectures: [{ key, title, lessons:
// [{ key, title, meta? }] }] }] }. meta: what stands under a lesson's title,
// with its words for the box to have room for them ({ words, … }). Returns
// nodes ({ key, level, x, y, w, h, title, meta }), links ({ from, to }), the
// map's size, and `last`: the key of the node written last (the newest while
// the outline grows).
export function layoutMindMap(tree) {
  const root = { key: 'root', title: tree?.title ?? '', children: (tree?.units ?? []).map(unit => ({
    key: unit.key,
    title: unit.title,
    children: (unit.lectures ?? []).map(lecture => ({
      key: lecture.key,
      title: lecture.title,
      children: (lecture.lessons ?? []).map(lesson => ({ key: lesson.key, title: lesson.title, meta: lesson.meta ?? null, children: [] })),
    })),
  })) }
  // Units are set apart.
  const { places, ...map } = placeForest([root], { sizeOf: (node, level) => box(node.title, level, node.meta), room: level => (level === 1 ? MAP_GAP.unit : 0) })
  return { ...map, nodes: places.map(({ node, ...spot }) => ({ key: node.key, ...spot, title: node.title, meta: node.meta ?? null })), last: lastKey(root) }
}

function lastKey(node) {
  let current = node
  while (current.children.length) current = current.children[current.children.length - 1]
  return current.key
}

// An outline being written (titles only) as a map tree, with keys that stay
// the same as it grows.
export function outlineTree(outline, fallbackTitle = '') {
  return {
    title: outline?.title || fallbackTitle,
    units: (outline?.units ?? []).map((unit, unitIndex) => ({
      key: `u${unitIndex}`,
      title: unit.title,
      lectures: (unit.lectures ?? []).map((lecture, lectureIndex) => ({
        key: `u${unitIndex}.${lectureIndex}`,
        title: lecture.title || '…',
        lessons: (lecture.lessons ?? []).map((lesson, lessonIndex) => ({ key: `u${unitIndex}.${lectureIndex}.${lessonIndex}`, title: typeof lesson === 'string' ? lesson : lesson?.title ?? '' })),
      })),
    })),
  }
}

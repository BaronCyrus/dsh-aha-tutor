// Vietnamese text among Latin scripts. Shared by the host (which language a
// goal or a material is in) and the board (which handwriting to write in).

// Letters only Vietnamese writes: đ ă ơ ư and the tone-marked vowels of
// Latin Extended Additional (ạ ả ấ … ỹ). Counted in composed text: a PDF
// may give a base letter and combining marks instead.
const VIETNAMESE_LETTERS = /[đĐăĂơƠưƯẠ-ỹ]/gu

export function vietnameseLetters(value) {
  return (String(value ?? '').normalize('NFC').match(VIETNAMESE_LETTERS) ?? []).length
}

// Whether Latin-script text is Vietnamese: about one letter in five carries
// a Vietnamese mark, so one in 25 is a safe line. An English text that names
// a Vietnamese place now and then stays English.
export function writesVietnamese(value) {
  const letters = vietnameseLetters(value)
  return letters > 0 && letters * 25 > (String(value ?? '').match(/[a-z]/giu) ?? []).length
}

// The bundled handwriting families a board's text is written in, to load
// before drawing it: Patrick Hand for Vietnamese (Caveat lacks its tone
// marks), Caveat otherwise, and LXGW WenKai for Chinese and symbols.
export function handFamilies(value) {
  return writesVietnamese(value) ? ['Aha Hand Vietnamese', 'Aha Hand'] : ['Aha Hand Latin', 'Aha Hand']
}

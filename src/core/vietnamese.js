// Vietnamese text among Latin scripts. Shared by the host (which language a
// goal or a material is in) and the board (which handwriting to write in).

// Romanian uses ă and Croatian uses đ. Count them toward the density only
// when at least one of the distinctive Vietnamese vowels is present.
const DISTINCTIVE_VOWELS = /[ơƠưƯẠ-ỹ]/u
const VIETNAMESE_LETTERS = /[đĐăĂơƠưƯẠ-ỹ]/gu

function countVietnameseLetters(text) {
  if (!DISTINCTIVE_VOWELS.test(text)) return 0
  return (text.match(VIETNAMESE_LETTERS) ?? []).length
}

// A PDF can supply a base letter and combining marks separately.
export function vietnameseLetters(value) {
  return countVietnameseLetters(String(value ?? '').normalize('NFC'))
}

// An occasional Vietnamese word in other Latin-script text should not
// change its language. Require more than one marked letter in 25.
export function writesVietnamese(value) {
  const text = String(value ?? '').normalize('NFC')
  const letters = countVietnameseLetters(text)
  return letters > 0 && letters * 25 > (text.match(/\p{Script=Latin}/gu) ?? []).length
}

// The bundled handwriting families a board's text is written in, to load
// before drawing it: Patrick Hand for Vietnamese (Caveat lacks its tone
// marks), Caveat otherwise, and LXGW WenKai for Chinese and symbols.
export function handFamilies(value) {
  return writesVietnamese(value) ? ['Aha Hand Vietnamese', 'Aha Hand'] : ['Aha Hand Latin', 'Aha Hand']
}

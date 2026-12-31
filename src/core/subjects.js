// What a material or a course is filed under: its subject and, for a
// material, what sort of thing it is (its genre; a material's `kind` is its
// file's). The model says so along with the brief or the outline it writes
// anyway, or for many at once (host/filing.js), and what the learner sets
// stands. Kept as `filing`: { subject, genre, own: ['subject'] }, own naming
// what the learner set. A record without a `subject` in its filing has not
// been looked at yet; null is one that fits no subject.

// The subjects the app names itself, in the order they are listed. Any other
// is kept in the words it was given in.
export const SUBJECTS = Object.freeze(['chinese', 'math', 'english', 'physics', 'chemistry', 'biology', 'science', 'politics', 'history', 'geography', 'computing', 'economics', 'law', 'medicine', 'psychology', 'philosophy', 'engineering', 'art', 'music'])
export const GENRES = Object.freeze(['textbook', 'handout', 'method', 'paper', 'exercises', 'notes', 'reference'])

// The longest name a subject of the learner's own may have.
export const SUBJECT_CHARS = 16

// Other words for the same subject, never for a part of it: a learner who
// types 线性代数 wants that, not 数学.
const ALSO = {
  chinese: ['语文', '中文', '汉语', '国文', 'chinese language'],
  math: ['数学', 'maths', 'mathematics'],
  english: ['英语', '英文', 'english language'],
  physics: ['物理', '物理学'],
  chemistry: ['化学'],
  biology: ['生物', '生物学'],
  science: ['科学', 'general science'],
  politics: ['政治', '思想政治', '思政', '道德与法治', '政治学', 'civics', 'political science'],
  history: ['历史', '历史学'],
  geography: ['地理', '地理学'],
  computing: ['计算机', '计算机科学', '信息技术', '编程', 'computer science', 'programming'],
  economics: ['经济', '经济学', '经济管理', 'economics & business', 'economics and business'],
  law: ['法律', '法学'],
  medicine: ['医学'],
  psychology: ['心理', '心理学'],
  philosophy: ['哲学'],
  engineering: ['工程', '工程学'],
  art: ['艺术', '美术', 'arts'],
  music: ['音乐'],
}
const GENRE_ALSO = {
  textbook: ['教材', '课本', '教科书'],
  handout: ['讲义', '课件', 'lecture notes', 'slides'],
  method: ['方法技巧', '方法', '技巧', 'methods'],
  paper: ['试卷', '真题', 'exam paper', 'exam papers'],
  exercises: ['习题', '练习', 'exercise', 'workbook'],
  notes: ['笔记', 'note'],
  reference: ['参考资料', '参考', 'article'],
}

const byWord = (keys, also) => new Map(keys.flatMap(key => [key, ...(also[key] ?? [])].map(word => [word, key])))
const SUBJECT_WORDS = byWord(SUBJECTS, ALSO)
const GENRE_WORDS = byWord(GENRES, GENRE_ALSO)

// What a model writes when it means none of them.
const VAGUE = new Set(['other', 'others', 'none', 'null', 'unknown', 'general', 'mixed', 'various', 'n/a', '其他', '其它', '未知', '综合', '无', '通用', '不确定'])

const tidy = value => (typeof value === 'string' ? value.normalize('NFKC').replace(/[\u0000-\u001f\u007f]/gu, ' ').replace(/\s+/gu, ' ').trim() : '')
const wordOf = value => tidy(value).toLowerCase()

// A subject as it is kept: the app's own key, or the learner's words. null
// for nothing, or for something without a letter or a digit in it.
export function cleanSubject(value) {
  const name = tidy(value)
  if (!/[\p{L}\p{N}]/u.test(name)) return null
  return SUBJECT_WORDS.get(name.toLowerCase()) ?? ([...name].slice(0, SUBJECT_CHARS).join('').trim() || null)
}

export const cleanGenre = value => GENRE_WORDS.get(wordOf(value)) ?? null
export const isOwnSubject = subject => Boolean(subject) && !SUBJECTS.includes(subject)

export const subjectOf = record => record?.filing?.subject ?? null
export const genreOf = record => record?.filing?.genre ?? null
// Whether nobody has said yet what a material or a course is about.
export const unfiled = record => record?.filing?.subject === undefined

// What a model's answer says of one thing, as far as it says anything (an
// answer without a "subject" leaves it to be asked for again). genre: whether
// it was asked for one. known: the learner's own subjects, which an answer in
// other letters ("Piano" for "piano") means.
export function saidFiling(raw, { genre = false, known = [] } = {}) {
  const said = {}
  if (raw?.subject !== undefined) {
    const word = wordOf(raw.subject)
    said.subject = VAGUE.has(word) ? null : known.find(name => wordOf(name) === word) ?? cleanSubject(raw.subject)
  }
  if (genre && raw?.genre !== undefined) said.genre = cleanGenre(raw.genre)
  return said
}

// A record filed as the model says, except where the learner had their say.
export function fileAs(record, said) {
  const own = record.filing?.own ?? []
  const news = Object.entries(said ?? {}).filter(([field]) => !own.includes(field))
  return news.length ? { ...record, filing: { ...record.filing, ...Object.fromEntries(news) } } : record
}

// A record filed by the learner ({ subject } and/or { genre }, null for none).
export function fileByLearner(record, set) {
  return { ...record, filing: { ...record.filing, ...set, own: [...new Set([...(record.filing?.own ?? []), ...Object.keys(set)])] } }
}

// A record about to be saved over `saved`: what the learner set there
// meanwhile (while a model was at work on the record) is kept.
export function keepOwnFiling(record, saved) {
  const own = saved?.filing?.own ?? []
  return own.length ? fileByLearner(record, Object.fromEntries(own.map(field => [field, saved.filing[field]]))) : record
}

// The subject all of these records that have one share, or null.
export function sharedSubject(records) {
  const subjects = new Set((records ?? []).map(subjectOf).filter(Boolean))
  return subjects.size === 1 ? [...subjects][0] : null
}

// The subject every one of these records has, or null.
export function commonSubject(records) {
  const subject = subjectOf(records?.[0])
  return records?.every(record => subjectOf(record) === subject) ? subject : null
}

// The learner's own subjects among these records, each once.
export const ownSubjects = records => [...new Set((records ?? []).map(subjectOf).filter(isOwnSubject))]

// The school subject a title names (「高中历史选择题技巧」), for something no
// model reads when it comes in: the page of a video, a photo without text.
// A title that names two, or none, says nothing.
const IN_TITLES = ['chinese', 'math', 'english', 'physics', 'chemistry', 'biology', 'politics', 'history', 'geography']
export function titleSubject(title) {
  const value = tidy(title)
  const named = IN_TITLES.filter(key => value.includes(ALSO[key][0]))
  return named.length === 1 ? named[0] : null
}

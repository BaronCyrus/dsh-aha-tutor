// Videos in the library: which web addresses are a video's page, what such
// a page says about its video, and whether what is said in the video was ever
// read. The page holds a title and a few words about it, never the words
// spoken: those come with a transcript the learner adds (core/transcript.js).

// Sites and the addresses on them that are one video, with links for sharing
// (b23.tv, v.douyin.com), which lead to one.
const VIDEO_PAGES = [
  [/(^|\.)bilibili\.com$/u, /^\/(?:video|bangumi\/play|cheese\/play|list|medialist\/play|festival)\/./u],
  [/(^|\.)b23\.tv$/u, /^\/./u],
  [/(^|\.)youtube\.com$/u, /^\/(?:watch$|(?:shorts|live|embed)\/.)/u],
  [/^youtu\.be$/u, /^\/./u],
  [/^v\.douyin\.com$/u, /^\/./u],
  [/(^|\.)douyin\.com$/u, /^\/(?:video|shipin)\/./u],
  [/(^|\.)iesdouyin\.com$/u, /^\/share\/video\/./u],
  [/^(?:vm|vt)\.tiktok\.com$/u, /^\/./u],
  [/(^|\.)tiktok\.com$/u, /\/video\/\d/u],
  [/^v\.kuaishou\.com$/u, /^\/./u],
  [/(^|\.)kuaishou\.com$/u, /^\/(?:short-video|fw\/photo)\/./u],
  [/(^|\.)ixigua\.com$/u, /^\/(?:video\/)?\d/u],
  [/^v\.qq\.com$/u, /^\/x\/(?:page|cover)\/./u],
  [/(^|\.)youku\.com$/u, /^\/v_show\/./u],
  [/(^|\.)iqiyi\.com$/u, /^\/[vw]_./u],
  [/(^|\.)mgtv\.com$/u, /^\/[bl]\/\d/u],
  [/(^|\.)acfun\.cn$/u, /^\/v\/ac/u],
  [/(^|\.)haokan\.baidu\.com$/u, /^\/v$/u],
  [/^tv\.cctv\.(?:com|cn)$/u, /^\/\d{4}\//u],
  [/^video\.weibo\.com$/u, /^\/show/u],
  [/(^|\.)weibo\.com$/u, /^\/tv\/show\//u],
  [/^open\.163\.com$/u, /^\/newview\/movie\//u],
  [/(^|\.)vimeo\.com$/u, /^\/(?:video\/)?\d/u],
  [/(^|\.)dailymotion\.com$/u, /^\/video\/./u],
]

export function isVideoUrl(value) {
  let url
  try {
    url = new URL(String(value))
  } catch {
    return false
  }
  const host = url.hostname.toLowerCase()
  return VIDEO_PAGES.some(([site, path]) => site.test(host) && path.test(url.pathname))
}

// A video's own title: what the site adds behind it goes ("…_哔哩哔哩_bilibili",
// "… - YouTube"). '' when there is only the site's name, as on a page that
// needs its scripts to say more.
const SITE_NAMES = '哔哩哔哩|bilibili|b站|youtube|抖音|抖音视频|tiktok|快手|西瓜视频|腾讯视频|优酷|优酷视频|爱奇艺|芒果tv|acfun弹幕视频网|好看视频|央视网|微博视频|网易公开课|vimeo|dailymotion'
const SITE_AFTER = new RegExp(`(?:\\s*[_\\-–—|｜·]\\s*(?:${SITE_NAMES}))+\\s*$`, 'iu')
const SITE_ALONE = new RegExp(`^(?:${SITE_NAMES})$`, 'iu')
export function videoTitle(value) {
  const title = String(value ?? '').slice(0, 1000).replace(/\s+/gu, ' ').trim().replace(SITE_AFTER, '').trim()
  return SITE_ALONE.test(title) ? '' : title
}

// "PT00H07M59S", or a plain number of seconds: how long a video runs, in
// seconds; null when that is not said.
export function videoSeconds(value) {
  const plain = Number(value)
  if (value !== '' && value !== null && Number.isFinite(plain)) return plain > 0 ? Math.round(plain) : null
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.\d+)?S)?$/iu.exec(String(value ?? '').trim())
  if (!match) return null
  const [days, hours, minutes, seconds] = match.slice(1).map(part => Number(part ?? 0))
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds || null
}

// A moment of a video as players write it: "7:59", "1:02:05".
export function clock(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0))
  const pad = value => String(value).padStart(2, '0')
  const minutes = Math.floor(whole / 60)
  return minutes < 60 ? `${minutes}:${pad(whole % 60)}` : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(whole % 60)}`
}

// Whether a material is a video's page of which only the title and the few
// words about it were read. Pages saved before the library told them apart
// are known by their address.
export function introOnly(meta) {
  return meta?.kind === 'url' && !meta.transcript && (Boolean(meta.video) || isVideoUrl(meta.url))
}

// Whether a transcript with times ends so far from the end of its video that
// it is likely another one's: { words, video } in seconds, or null.
const APART_SECONDS = 90
export function transcriptApart(meta) {
  const words = meta?.transcript?.seconds
  const video = meta?.video?.seconds
  if (!words || !video) return null
  // A talk can stop well before its video does, never go on after it.
  return words > video + APART_SECONDS || words < video * 0.4 - APART_SECONDS ? { words, video } : null
}

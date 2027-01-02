// Styles for the whole plugin page, injected once as a <style> tag. App
// chrome follows DSH's theme variables (--dsw-alias-*); the board has its
// own paper (light) and chalkboard (dark) palettes.

import { BOARD_FONT_FILES } from '../core/board-fonts.js'
import { writesVietnamese } from '../core/vietnamese.js'

// The bundled handwriting fonts first (Caveat for Latin, LXGW WenKai GB for
// Chinese, served by the host's font route); the per-OS handwriting and Kaiti
// stack covers characters outside their subsets.
export const BOARD_FONT = "'Aha Hand Latin','Aha Hand','Segoe Print','Ink Free','Bradley Hand','Chalkboard SE','Noteworthy','Comic Sans MS','LXGW WenKai','Kaiti SC','STKaiti','KaiTi','楷体',cursive"
// A board written in Vietnamese: Patrick Hand for every Latin letter, since
// Caveat lacks the tone-marked vowels and a word must not mix two hands
// (core/vietnamese.js decides, data-script=vi marks the board).
export const BOARD_FONT_VI = BOARD_FONT.replace("'Aha Hand Latin'", "'Aha Hand Vietnamese'")
export const boardFontFor = text => (writesVietnamese(text) ? BOARD_FONT_VI : BOARD_FONT)

// Relative URLs resolve against the page, like the plugin's other routes.
// Each slice downloads only when a character in its range is drawn.
const FONT_FACES = BOARD_FONT_FILES.map(entry => `@font-face{font-family:'${entry.family}';font-style:normal;font-weight:400;font-display:swap;src:url('api/aha-tutor/font?f=${entry.file}') format('woff2');unicode-range:${entry.unicodeRange}}`).join('\n')

// Text in the plugin's own pages is sized in --aha-px: 1px at DSH's default
// font size (14px) and the plugin's 标准 text size, so body text is 15px. It
// grows with DSH's font size (设置 → 通用设置 → 字号大小) and with the
// plugin's text size (data-text on .aha). The board, the mind map, exports
// and printouts keep their own sizes: the first two zoom, the others go to
// paper or files.
const px = size => `calc(${size}*var(--aha-px))`

export const STYLE = `${FONT_FACES}
.aha{container-type:inline-size;container-name:aha;--aha-text-scale:1;--aha-px:calc(var(--dsh-content-font-size,14px)/14*var(--aha-text-scale));--aha-gap:12px;--aha-radius:var(--dsw-radius-md,12px);--aha-text:var(--dsw-alias-label-primary,#1f2328);--aha-muted:var(--dsw-alias-label-tertiary,#6b7280);--aha-dim:var(--dsw-alias-label-caption,#9ca3af);--aha-border:var(--dsw-alias-border-l2,#e5e7eb);--aha-bg:var(--dsw-alias-bg-base,#fafafa);--aha-surface:var(--dsw-alias-bg-layer-1,#fff);--aha-soft:var(--dsw-alias-bg-module-platform,#f4f5f7);--aha-hover:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05));--aha-brand:var(--dsw-alias-state-business-primary,#3b6cf6);--aha-primary-bg:var(--dsw-alias-brand-primary,#111);--aha-primary-fg:var(--dsw-alias-label-primary-inverted,#fff);--aha-ok:var(--dsw-alias-state-success-primary,#1f9d55);--aha-bad:var(--dsw-alias-state-error-primary,#d64545);
  position:relative;display:flex;flex:1 1 auto;height:100%;min-height:0;overflow:hidden;background:var(--aha-bg);color:var(--aha-text);font-size:${px(15)};line-height:1.6;box-sizing:border-box}
.aha[data-text=large]{--aha-text-scale:1.15}
.aha[data-text=larger]{--aha-text-scale:1.3}
/* The board tab beside a conversation holds one thing: in the page's row, the
   classroom, a size container, would get no width at all. */
.aha-boardTab{display:block}
/* Cards below an answer. DSH keeps its text there from being selected, the
   questions of a quiz can be. */
.aha-turnCards{display:flex;flex-direction:column;gap:10px;-webkit-user-select:text;user-select:text}
/* Cards in a conversation match DSH's own text there: body text at DSH's size. */
.aha[data-text=dsh]{--aha-text-scale:calc(14/15)}
[data-platform=darwin] .aha{padding-top:var(--dsh-frame-top-clearance,0px)}
.aha *,.aha *::before,.aha *::after{box-sizing:border-box}
.aha h1,.aha h2,.aha h3,.aha h4,.aha p{margin:0}
.aha button{font:inherit}
/* The navigation (App.jsx, nav.js) is as wide as its longest name, and
   data-nav on .aha folds it to icons or opens it over the page. */
.aha-nav{flex:0 0 auto;width:max-content;min-width:188px;display:flex;flex-direction:column;gap:2px;padding:14px 10px;border-right:1px solid var(--aha-border);overflow:hidden auto}
.aha-brand{display:flex;align-items:center;gap:8px;padding:4px 10px 14px;font-weight:600;font-size:${px(16)};white-space:nowrap}
.aha-brand small{display:block;font-weight:400;color:var(--aha-muted);font-size:${px(12)};line-height:${px(15)}}
.aha-navItem{display:flex;align-items:center;gap:9px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:transparent;color:var(--aha-text);cursor:pointer;text-align:left;white-space:nowrap}
.aha-navItem:hover{background:var(--aha-hover)}.aha-navItem[data-active=true]{background:var(--aha-soft);font-weight:600}
.aha-navItem svg{flex:0 0 auto;opacity:.8}
.aha-navFold{margin-top:auto;color:var(--aha-muted)}
.aha[data-nav=folded] .aha-nav{width:56px;min-width:0}
.aha[data-nav=folded] :is(.aha-navItem span,.aha-brand small,.aha-brand span){display:none}
.aha[data-nav=folded] :is(.aha-navItem,.aha-brand){justify-content:center;padding-inline:0}
/* A narrow page or a class: the icon column stays in place and the whole navigation opens over the page, with a shade that closes it. */
.aha[data-nav=peek]{padding-left:56px}
.aha[data-nav=peek] .aha-nav{position:absolute;left:0;top:0;bottom:0;z-index:60;background:var(--aha-bg);box-shadow:8px 0 28px rgba(0,0,0,.18)}
[data-platform=darwin] .aha[data-nav=peek] .aha-nav{top:var(--dsh-frame-top-clearance,0px)}
.aha-navShade{position:absolute;inset:0;z-index:59;background:rgba(0,0,0,.28)}
/* A folded icon's name, beside it on hover or keyboard focus. */
.aha-navTip{position:absolute;z-index:70;transform:translateY(-50%);padding:4px 10px;border-radius:8px;background:var(--aha-primary-bg);color:var(--aha-primary-fg);font-size:${px(13.5)};line-height:${px(20)};white-space:nowrap;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.2)}
.aha-body{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column}
.aha-main{flex:1 1 auto;min-width:0;min-height:0;overflow:auto;position:relative}
/* "Quit and reopen DSH" after an update: above the part that scrolls. */
.aha-updated{flex:none;padding:9px 28px;border-bottom:1px solid var(--aha-border);background:color-mix(in srgb,var(--aha-ok) 12%,var(--aha-surface));font-size:${px(14.5)}}
.aha-page{max-width:1080px;margin:0 auto;padding:24px 28px 64px;display:flex;flex-direction:column;gap:18px}
.aha-page[data-wide=true]{max-width:none;padding:12px 16px 16px;height:100%}
.aha-title{font-size:${px(23.5)};line-height:${px(32)};font-weight:650}
.aha-subtitle{color:var(--aha-muted)}
.aha-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.aha-spread{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.aha-col{display:flex;flex-direction:column;gap:10px}
.aha-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr));gap:12px}
.aha-card{border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);padding:14px 16px;display:flex;flex-direction:column;gap:8px}
.aha-card[data-click=true]{cursor:pointer;transition:border-color .15s,transform .15s}.aha-card[data-click=true]:hover{border-color:var(--aha-brand)}
.aha-cardTitle{font-weight:600;font-size:${px(16)};line-height:${px(23.5)}}
.aha-hint{color:var(--aha-muted);font-size:${px(13.5)};line-height:${px(20.5)}}
/* A card's foot (progress, dates, actions) keeps to its bottom edge, so the feet of a grid row line up however long the text above them runs. */
.aha-cardFoot{margin-top:auto}
/* A course card (CourseCard.jsx): the emoji beside a title of at most two lines, a subtitle of at most three, the lessons line on one. */
.aha-courseHead{display:flex;align-items:flex-start;gap:10px}
.aha-courseEmoji{flex:none;font-size:${px(24)};line-height:${px(23.5)}}
.aha-courseTitle,.aha-courseSub{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.aha-courseTitle{flex:1 1 auto;min-width:0;-webkit-line-clamp:2}
.aha-courseSub{-webkit-line-clamp:3}
.aha-courseFoot{display:flex;flex-direction:column;gap:8px}
.aha-courseMeta{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.aha-itemHint{display:flex;gap:6px;align-items:flex-start}
.aha-readingNote{color:var(--aha-bad)}
/* Nothing went wrong with a video's page: there is only more to add. */
.aha-videoNote{color:var(--aha-text)}
.aha-aboutHead{display:flex;align-items:center;gap:12px}
.aha-aboutLogo{width:48px;height:48px;flex:0 0 auto;border-radius:12px;display:flex;align-items:center;justify-content:center;background:var(--aha-soft)}
.aha-aboutIntro{margin:2px 0 4px;line-height:${px(23.5)}}
a.aha-btn{text-decoration:none}
.aha-sponsors{display:flex;flex-wrap:wrap;justify-content:center;gap:24px;padding:8px 0 2px}
.aha-sponsors figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:8px}
.aha-sponsors img{width:180px;height:180px;padding:8px;border-radius:14px;background:#fff;box-sizing:content-box}
.aha-sponsors figcaption{font-weight:600;font-size:${px(14)}}
.aha-community{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:20px;padding:2px 0}
.aha-communityText{flex:1 1 280px;min-width:0;display:flex;flex-direction:column;gap:10px}
.aha-communityText .aha-aboutIntro{margin:0}
.aha-qqGroup{margin:0 auto;display:flex;flex-direction:column;align-items:center;gap:8px;flex:0 0 auto}
.aha-qqGroup img{display:block;width:240px;height:auto;border-radius:14px;box-shadow:0 4px 16px rgba(0,0,0,.16)}
.aha-qqGroup figcaption{font-weight:600;font-size:${px(14)};text-align:center}
.aha-error{color:var(--aha-bad);font-size:${px(14)}}
.aha-ok{color:var(--aha-ok)}
.aha-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:999px;background:var(--aha-soft);color:var(--aha-muted);font-size:${px(13)};line-height:${px(21.5)};white-space:nowrap}
.aha-tag[data-clip]{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.aha-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:32px;padding:5px 14px;border-radius:9px;border:1px solid var(--aha-border);background:var(--aha-surface);color:var(--aha-text);cursor:pointer;white-space:nowrap}
.aha-btn:hover:not(:disabled){border-color:var(--aha-brand)}.aha-btn:disabled{opacity:.5;cursor:default}
.aha-btn[data-wrap=true]{max-width:100%;white-space:normal;text-align:center}
.aha-btn[data-kind=primary]{background:var(--aha-primary-bg);border-color:var(--aha-primary-bg);color:var(--aha-primary-fg)}.aha-btn[data-kind=primary]:hover:not(:disabled){filter:brightness(1.07)}
.aha-btn[data-kind=ghost]{border-color:transparent;background:transparent}.aha-btn[data-kind=ghost]:hover:not(:disabled){background:var(--aha-soft)}
.aha-btn[data-kind=danger]{color:var(--aha-bad)}
.aha-btn[data-size=sm]{min-height:26px;padding:2px 10px;font-size:${px(13.5)};border-radius:7px}
.aha-input,.aha-textarea,.aha-select{width:100%;padding:8px 11px;border:1px solid var(--aha-border);border-radius:9px;background:var(--aha-surface);color:var(--aha-text);font:inherit;outline:none}
.aha-input:focus,.aha-textarea:focus,.aha-select:focus{border-color:var(--aha-brand)}
.aha-textarea{resize:vertical;min-height:72px;line-height:${px(22.5)}}
.aha-label{display:flex;flex-direction:column;gap:6px;font-size:${px(14)};color:var(--aha-muted)}
.aha-progress{height:6px;border-radius:999px;background:var(--aha-soft);overflow:hidden}.aha-progress>div{height:100%;background:var(--aha-brand);border-radius:inherit;transition:width .3s}
.aha-tabs{display:flex;flex:none;gap:4px;border-bottom:1px solid var(--aha-border);overflow-x:auto}
.aha-tab{padding:8px 12px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--aha-muted);cursor:pointer;white-space:nowrap}
.aha-tab[data-active=true]{color:var(--aha-text);border-bottom-color:var(--aha-brand);font-weight:600}
.aha-tab small{color:var(--aha-muted);font-size:${px(12)};font-weight:400}
.aha-chip{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;border:1px solid var(--aha-border);background:var(--aha-surface);color:var(--aha-text);cursor:pointer}
.aha-chip[data-active=true]{border-color:var(--aha-brand);color:var(--aha-brand);background:color-mix(in srgb,var(--aha-brand) 8%,transparent)}
.aha-hero{display:flex;flex-direction:column;gap:14px;padding:26px 24px;border-radius:18px;border:1px solid var(--aha-border);background:linear-gradient(135deg,color-mix(in srgb,var(--aha-brand) 9%,var(--aha-surface)),var(--aha-surface))}
.aha-heroTitle{font-size:${px(28)};line-height:${px(36.5)};font-weight:700}
.aha-composer{position:relative;display:flex;flex-direction:column;gap:10px;border:1px solid var(--aha-border);border-radius:14px;background:var(--aha-surface);padding:12px}
.aha-composer textarea{border:0;outline:none;resize:none;background:transparent;color:var(--aha-text);font:inherit;font-size:${px(16)};line-height:${px(25.5)};min-height:52px}
.aha-composer[data-over=true]{border-color:var(--aha-brand);background:color-mix(in srgb,var(--aha-brand) 6%,var(--aha-surface))}
.aha-answerBox{position:relative;min-width:0;border-radius:9px}
.aha-answerTools{gap:8px}
.aha-answerTools .aha-camera{display:none}
@media (pointer:coarse){.aha-answerTools .aha-camera{display:inline-flex}}
.aha-previousAnswer summary{color:var(--aha-muted);cursor:pointer;font-size:${px(13.5)}}
.aha-previousAnswer[open] summary{margin-bottom:8px}
.aha-dropCover{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;border:2px dashed var(--aha-brand);border-radius:inherit;background:color-mix(in srgb,var(--aha-surface) 82%,transparent);color:var(--aha-brand);font-weight:600;text-align:center;pointer-events:none}
.aha-attachRow{display:flex;flex-wrap:wrap;gap:8px}
.aha-attach{display:flex;align-items:center;gap:8px;max-width:100%;min-width:0;padding:4px;border:1px solid var(--aha-border);border-radius:10px;background:var(--aha-soft)}
.aha-attach[data-warn=true]{border-color:color-mix(in srgb,var(--aha-bad) 55%,var(--aha-border))}
.aha-attachThumb{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;flex:0 0 auto;border-radius:6px;object-fit:cover;background:var(--aha-surface)}
.aha-attachText{display:flex;flex-direction:column;min-width:0;max-width:220px}
.aha-attachText b{overflow:hidden;font-size:${px(13)};font-weight:500;line-height:${px(19)};text-overflow:ellipsis;white-space:nowrap}
.aha-attachText small{overflow:hidden;color:var(--aha-muted);font-size:${px(12.5)};line-height:${px(18)};text-overflow:ellipsis;white-space:nowrap}
.aha-attach[data-warn=true] .aha-attachText small,.aha-pictureNote[data-warn=true]{color:var(--aha-bad)}
.aha-turnPictures{display:flex;flex-wrap:wrap;gap:10px}
.aha-turnPicture{display:flex;align-items:center;gap:8px;min-width:0}
.aha-turnThumb{flex:0 0 auto;width:64px;height:64px;padding:0;overflow:hidden;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface);cursor:zoom-in}
.aha-turnThumb img{display:block;width:100%;height:100%;object-fit:cover}
.aha-pictureLarge{display:block;max-width:100%;max-height:75vh;margin:0 auto;object-fit:contain}
.aha-historyRow{display:flex;gap:4px;align-items:flex-start}
.aha-historyRow>.aha-option{flex:1;min-width:0}
.aha-option{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border:1px solid var(--aha-border);border-radius:10px;background:var(--aha-surface);cursor:pointer;text-align:left;color:var(--aha-text)}
.aha-option[data-active=true]{border-color:var(--aha-brand);box-shadow:0 0 0 1px var(--aha-brand) inset}
.aha-option small{color:var(--aha-muted);font-size:${px(13)};line-height:${px(18)}}
.aha-option[data-off=true]{opacity:.5;cursor:not-allowed}
.aha-pickCount{margin-right:auto}
.aha-tree{display:flex;flex-direction:column;gap:10px;border:0;margin:0;padding:0;min-width:0}
.aha-tree:disabled{opacity:.6}
.aha-proposal{border-color:var(--aha-brand)}
.aha-diff{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:${px(14.5)}}
.aha-diff li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.aha-diffTag{flex:0 0 auto;padding:0 6px;border-radius:6px;font-size:${px(13)};line-height:${px(19.5)};background:var(--aha-soft);color:var(--aha-muted)}
.aha-diff li[data-kind=added] .aha-diffTag{background:color-mix(in srgb,var(--aha-ok) 16%,transparent);color:var(--aha-ok)}
.aha-diff li[data-kind=removed] .aha-diffTag{background:color-mix(in srgb,var(--aha-bad) 14%,transparent);color:var(--aha-bad)}
.aha-diffGroup{display:flex;flex-direction:column;gap:4px}
.aha-diffGroup>b{font-size:${px(14.5)}}
.aha-diffGroup li:has(>.aha-diffTag){flex-wrap:nowrap}
.aha-diffGroup li{padding-left:10px;border-left:2px solid var(--aha-border)}
.aha-diffGroup li[data-kind=added]{border-left-color:var(--aha-ok)}.aha-diffGroup li[data-kind=removed]{border-left-color:var(--aha-bad)}
.aha-diffNote{flex-basis:100%;color:#b7791f;font-size:${px(13.5)}}
.aha-proposalNotes{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:${px(14.5)}}
.aha-proposalNotes li{display:flex;gap:8px;align-items:baseline}
.aha-proposalNotes li::before{flex:none;width:1em;content:"✓";color:var(--aha-ok)}
.aha-proposalNotes li[data-kind=weak]{color:#b7791f}.aha-proposalNotes li[data-kind=weak]::before{content:"⚠";color:inherit}
.aha-courseTime{gap:6px}
.aha-upForm{gap:14px}
.aha-upTime{align-items:stretch;gap:12px}.aha-upTime .aha-label{flex:1 1 200px}.aha-upTime .aha-input,.aha-upTime .aha-select{flex:1}
.aha-upExam{max-width:420px;margin-left:28px;width:calc(100% - 28px)}
.aha-upGoal{font-weight:600;overflow-wrap:anywhere}
.aha-upTable{gap:14px}
.aha-upGroup{display:flex;flex-direction:column;gap:4px}
.aha-upGroup>summary{cursor:pointer;font-weight:600}
.aha-upPoints{margin:0;padding:0;list-style:none;display:flex;flex-direction:column}
.aha-upPoint{display:flex;align-items:flex-start;gap:12px;padding:9px 0}
.aha-upPoint+.aha-upPoint{border-top:1px solid var(--aha-border)}
.aha-upWhat{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px;overflow-wrap:anywhere}
.aha-upFrom{gap:2px 12px}
.aha-upSources{display:inline-flex;flex-wrap:wrap;gap:2px 8px}
.aha-upSources a{color:var(--aha-brand);text-decoration:none}.aha-upSources a:hover{text-decoration:underline}
.aha-upSeen{color:var(--aha-ok)}
.aha-upAsk{border-color:color-mix(in srgb,var(--aha-brand) 40%,var(--aha-border))}
@container aha (max-width:520px){.aha-upPoint{flex-direction:column;gap:6px}}
.aha-timeForm{align-items:flex-end;gap:10px}
.aha-timeForm .aha-label{flex:0 1 200px}
.aha-timeHint{flex-basis:100%}
.aha-menuAnchor{position:relative;display:inline-flex}
.aha-menu{position:absolute;right:0;top:110%;z-index:20;padding:6px;gap:2px;min-width:140px}
.aha-menu .aha-btn{justify-content:flex-start}
.aha-menu .aha-btn[data-danger=true]{color:var(--aha-bad)}
.aha-unit{border:1px solid var(--aha-border);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;background:var(--aha-surface)}
.aha-lecture{margin-left:10px;padding-left:12px;border-left:2px solid var(--aha-border);display:flex;flex-direction:column;gap:4px}
.aha-lesson{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:5px 8px;border-radius:8px}
.aha-lesson:hover{background:var(--aha-soft)}
.aha-lesson input{flex:1;border:1px solid transparent;background:transparent;color:inherit;font:inherit;padding:2px 6px;border-radius:6px}
.aha-lesson input:focus{border-color:var(--aha-border);outline:none;background:var(--aha-surface)}
.aha-tag[data-tone=brand]{background:color-mix(in srgb,var(--aha-brand) 14%,transparent);color:var(--aha-brand)}
.aha-tag[data-tone=warn]{background:color-mix(in srgb,#b7791f 16%,transparent);color:#b7791f}
.aha-tag[data-tone=ok]{background:color-mix(in srgb,var(--aha-ok) 14%,transparent);color:var(--aha-ok)}
.aha-unit[data-prerequisite=true]{border-style:dashed}
.aha-stepper{display:inline-flex;align-items:center;gap:2px;flex:none;color:var(--aha-muted);font-size:${px(13.5)};white-space:nowrap}
.aha-assumed{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(220px,100%),1fr));gap:6px 14px}
.aha-assumedItem{display:flex;align-items:flex-start;gap:8px;padding:4px 2px;cursor:pointer}
.aha-assumedItem input{margin-top:3px;flex:none}
.aha-gap{flex-basis:100%;display:flex;flex-direction:column;gap:4px;padding:2px 0 2px 17px;color:#b7791f;font-size:${px(13.5)}}
.aha-dot{width:9px;height:9px;border-radius:50%;flex:0 0 auto;background:var(--aha-border)}
.aha-dot[data-state=learning]{background:#e0a21e}.aha-dot[data-state=done]{background:var(--aha-ok)}
.aha-meter{display:inline-flex;gap:2px}.aha-meter i{width:6px;height:10px;border-radius:2px;background:var(--aha-border)}.aha-meter i[data-on=true]{background:var(--aha-ok)}
.aha-empty{padding:28px;text-align:center;color:var(--aha-muted);border:1px dashed var(--aha-border);border-radius:12px}
.aha-spinner{width:16px;height:16px;border-radius:50%;border:2px solid var(--aha-border);border-top-color:var(--aha-brand);animation:aha-spin .8s linear infinite;flex:0 0 auto}
@keyframes aha-spin{to{transform:rotate(360deg)}}
.aha-modalBack{position:fixed;inset:0;background:rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;z-index:1000;padding:20px}
.aha-modal{width:min(560px,100%);max-height:86vh;overflow:auto;border-radius:16px;background:var(--aha-surface);border:1px solid var(--aha-border);padding:18px 20px;display:flex;flex-direction:column;gap:12px;box-shadow:0 18px 50px rgba(0,0,0,.25)}
/* A long title wraps beside the button that closes it. */
.aha-modal>.aha-spread:first-child{flex-wrap:nowrap;align-items:flex-start}
/* The buttons stay in sight however long the dialog is. */
.aha-modalFoot{justify-content:flex-end;position:sticky;bottom:-18px;z-index:1;margin:-6px -20px -18px;padding:6px 20px 18px;background:var(--aha-surface)}
.aha-toast{position:fixed;right:20px;bottom:20px;z-index:1001;padding:10px 14px;border-radius:10px;background:var(--aha-primary-bg);color:var(--aha-primary-fg);font-size:${px(14)};max-width:420px;box-shadow:0 8px 24px rgba(0,0,0,.2)}
/* DSH's Markdown (markdown.jsx) brings its own size and colour, its compact
   variant a caption-grey 13px; here it takes the text around it. Headings
   keep DSH's proportions. */
.aha-markdown>div{font-size:inherit;line-height:inherit;color:inherit}
.aha .aha-markdown>div:not([data-markdown-variant]) :is(h1,h2,h3,h4){line-height:1.45}
.aha .aha-markdown>div:not([data-markdown-variant]) h1{font-size:1.5em}
.aha .aha-markdown>div:not([data-markdown-variant]) h2{font-size:1.36em}
.aha .aha-markdown>div:not([data-markdown-variant]) h3{font-size:1.29em}
.aha .aha-markdown>div:not([data-markdown-variant]) h4{font-size:1em}
.aha-split{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:14px;min-height:0;height:100%}
/* One column: a page with a side list (instant answers, shorts) scrolls as a whole, the list last. Its classroom takes its natural height, with a board of about 60% of the screen, so nothing under it can squeeze the controls. */
@container aha (max-width:1060px){.aha-split{grid-template-columns:1fr;height:auto}.aha-page[data-wide=true]:has(>.aha-split){height:auto}.aha-split .aha-class{height:auto}.aha-split .aha-classMain{min-height:0}.aha-split .aha-stage{flex:0 0 auto;min-height:0;height:clamp(300px,60vh,640px)}.aha-split .aha-transcript{max-height:260px}.aha-split .aha-pageFrame{flex:0 0 auto;height:clamp(280px,52vh,560px)}}

/* ── classroom ─────────────────────────────────────────────────────────── */
.aha-class{position:relative;display:flex;flex-direction:column;gap:10px;height:100%;min-height:0;container-type:inline-size;container-name:classroom}
/* The first-run tour (ClassroomTour.jsx): one part lit, the rest dimmed. */
.aha-tour{position:absolute;inset:0;z-index:40}
.aha-tourHole{position:absolute;border-radius:14px;box-shadow:0 0 0 9999px rgba(12,14,18,.55);transition:left .3s ease,top .3s ease,width .3s ease,height .3s ease;pointer-events:none}
.aha-tourCard{position:absolute;box-sizing:border-box;width:min(330px,calc(100% - 16px));display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-radius:14px;background:var(--aha-surface);color:var(--aha-text);border:1px solid var(--aha-border);box-shadow:0 12px 32px rgba(0,0,0,.25);transition:left .3s ease,top .3s ease}
.aha-tourCard p{margin:0;font-size:${px(14.5)};line-height:${px(22.5)};color:var(--aha-muted)}
.aha-tourActions{display:flex;align-items:center;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.aha-tourActions .aha-hint{margin-right:auto}
@media (prefers-reduced-motion:reduce){.aha-tourHole,.aha-tourCard{transition:none}}
.aha-classBody{flex:1 1 auto;min-height:0;display:flex;gap:12px}
.aha-classMain{flex:1 1 auto;min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px}
.aha-panel{flex:0 0 clamp(220px,26cqi,300px);width:clamp(220px,26cqi,300px);min-height:0;display:flex;flex-direction:column;gap:10px;padding:12px;border:1px solid var(--aha-border);border-radius:16px;background:var(--aha-surface)}
.aha-panelHead{font-size:${px(14)};color:var(--aha-muted)}
.aha-goals{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.aha-goals li{display:flex;gap:8px;align-items:flex-start;font-size:${px(14)};line-height:${px(20.5)};color:var(--aha-muted)}
.aha-goals li[data-state=current],.aha-goals li[data-state=done],.aha-goals li[data-state=plain]{color:var(--aha-text)}
.aha-goals li[data-state=current]{font-weight:600}
.aha-goalMark{flex:0 0 ${px(20)};height:${px(20)};border-radius:50%;border:1.5px solid var(--aha-border);display:inline-flex;align-items:center;justify-content:center;font-size:${px(12)};line-height:1}
.aha-goals li[data-state=current] .aha-goalMark{border-color:var(--aha-brand);color:var(--aha-brand)}
.aha-goals li[data-state=done] .aha-goalMark{background:var(--aha-ok);border-color:var(--aha-ok);color:#fff}
.aha-transcript{flex:1 1 auto;min-height:80px;overflow:auto;display:flex;flex-direction:column;gap:2px}
/* A lesson's depth: how it treats its idea. */
/* Mixed with the text colour, so the hue stays readable in DSH's dark theme. */
.aha-depth{flex:none;padding:0 7px;border:1px solid color-mix(in srgb,var(--depth,var(--aha-muted)) 45%,transparent);border-radius:999px;color:color-mix(in srgb,var(--depth,var(--aha-muted)) 78%,var(--aha-text));font-size:${px(12.5)};line-height:${px(19.5)};white-space:nowrap}
.aha-depthSelect{flex:none;max-width:7.5em;padding:1px 4px;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface);color:color-mix(in srgb,var(--depth,var(--aha-muted)) 78%,var(--aha-text));font:inherit;font-size:${px(13)}}
:is(.aha-depth,.aha-depthSelect)[data-depth=intuition]{--depth:#2f9e6e}
:is(.aha-depth,.aha-depthSelect)[data-depth=definition]{--depth:#2f6fde}
:is(.aha-depth,.aha-depthSelect)[data-depth=derivation]{--depth:#7a4fd6}
:is(.aha-depth,.aha-depthSelect)[data-depth=application]{--depth:#d9822b}
:is(.aha-depth,.aha-depthSelect)[data-depth=extension]{--depth:#d64545}
.aha-lineRow{position:relative;display:flex;align-items:flex-start;min-width:0}
.aha-lineRow[data-aside=true]{margin-left:10px;border-left:2px dashed var(--aha-ok)}
.aha-line{display:flex;gap:6px;align-items:flex-start;flex:1;min-width:0;padding:6px 8px;border:0;border-radius:8px;background:transparent;color:var(--aha-muted);font:inherit;font-size:${px(14)};line-height:${px(20.5)};text-align:left;cursor:pointer}
.aha-lineRow[data-aside=true]>.aha-line{border-radius:0 8px 8px 0}
.aha-line:hover:not([aria-disabled]){background:var(--aha-hover)}
.aha-line[aria-disabled]{cursor:default}
.aha-lineQuote{margin-right:.4em;color:var(--aha-muted);font-weight:400}
.aha-line[data-current=true]{background:var(--aha-soft);color:var(--aha-text)}
.aha-line[data-kind=question],.aha-line[data-kind=reexplain],.aha-line[data-kind=correction],.aha-line[data-kind=challenge]{color:var(--aha-text);font-weight:600}
/* "Wrong?" on a transcript line: shown on hover or focus, always on touch screens. */
.aha-lineFlag{position:absolute;top:4px;right:4px;padding:0 8px;border:1px solid var(--aha-border);border-radius:999px;background:var(--aha-surface);color:var(--aha-muted);font:inherit;font-size:${px(13)};line-height:${px(21.5)};white-space:nowrap;cursor:pointer;opacity:0;transition:opacity .15s}
.aha-lineRow:hover>.aha-lineFlag,.aha-lineFlag:focus-visible{opacity:1}
.aha-lineFlag:hover{color:var(--aha-text);border-color:var(--aha-muted)}
@media (hover:none){.aha-lineFlag{position:static;align-self:center;margin:0 2px 0 4px;opacity:1}}
.aha-challengeBox{display:flex;flex-direction:column;gap:6px;align-self:center;width:min(100%,560px);padding:10px 12px;border-radius:12px;background:var(--aha-soft);border:1px solid var(--aha-border);color:var(--aha-text);font-size:${px(14)};line-height:${px(20.5)}}
.aha-challengeActions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.aha-challengeHint{flex:1 1 140px;min-width:0;color:var(--aha-muted);font-size:${px(13)}}
.aha-lineText{flex:1;min-width:0;overflow-wrap:anywhere}
.aha-panel .aha-askBox{flex-direction:column;align-items:stretch}
.aha-panel .aha-askBox .aha-askActions{align-self:flex-end}
.aha-classBar{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
.aha-crumb{color:var(--aha-muted);font-size:${px(13.5)}}
.aha-stage{position:relative;flex:1 1 auto;min-height:360px;display:flex;flex-direction:column;border-radius:16px;overflow:hidden;border:1px solid var(--aha-border)}
.aha-controls{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:center}
.aha-caption{min-height:44px;padding:8px 16px;text-align:center;font-size:${px(16)};line-height:${px(23.5)};color:var(--aha-text)}
.aha-caption .katex{font-size:1em}
/* Why the lesson went silent, above the controls; the buttons wrap under the text when narrow. */
.aha-voiceNote{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;align-self:center;width:min(100%,760px);padding:8px 10px 8px 14px;border-radius:12px;background:var(--aha-soft);border:1px solid var(--aha-border);color:var(--aha-text);font-size:${px(14)};line-height:${px(20.5)}}
.aha-voiceNoteText{flex:1 1 260px;min-width:0;overflow-wrap:anywhere}
.aha-voiceNoteActions{display:flex;align-items:center;gap:4px;margin-left:auto}
/* ── a page of a material ── */
.aha-panelTabs{flex-wrap:nowrap}
.aha-panelTabs [role=tablist]{display:inline-flex;gap:2px;padding:2px;border-radius:10px;background:var(--aha-soft);min-width:0}
.aha-panelTabs [role=tab]{padding:3px 10px;border:0;border-radius:8px;background:transparent;color:var(--aha-muted);font:inherit;font-size:${px(13.5)};line-height:${px(20.5)};white-space:nowrap;cursor:pointer}
.aha-panelTabs [role=tab][aria-selected=true]{background:var(--aha-surface);color:var(--aha-text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.12)}
.aha-panel[data-side=page]{padding:10px 10px 12px;gap:8px}
.aha-pageDivider{flex:0 0 12px;margin:0 -12px;align-self:stretch;position:relative;z-index:2;cursor:col-resize;touch-action:none;outline:none}
.aha-pageDivider::after{content:"";position:absolute;left:5px;top:50%;height:44px;width:3px;margin-top:-22px;border-radius:3px;background:var(--aha-border);transition:background .15s}
.aha-pageDivider:hover::after,.aha-pageDivider:focus-visible::after,.aha-pageDivider[data-dragging]::after{background:var(--aha-brand)}
.aha-pages{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column;gap:6px}
.aha-pagesHead{display:flex;align-items:center;gap:6px;min-width:0}
.aha-pagesBook{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:${px(14)};line-height:${px(21)}}
select.aha-pagesBook{font-weight:600;padding-block:3px}
.aha-pagesBar{display:flex;align-items:center;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
.aha-pagesTurn,.aha-pagesZoom{display:inline-flex;align-items:center;gap:2px;min-width:0}
.aha-pagesWhere{display:inline-flex;align-items:center;gap:4px;min-width:0;font-size:${px(14)};color:var(--aha-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aha-pagesNumber{width:auto;min-width:0;padding:2px 4px;text-align:center;font-variant-numeric:tabular-nums}
.aha-pagesNote{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;font-size:${px(13.5)};line-height:${px(20)};color:var(--aha-muted)}
.aha-pagesFollow{align-self:flex-start}
/* The page scrolls on its own; the room for its scroll bar is always kept, so drawing it does not change its width. */
.aha-pageFrame{position:relative;flex:1 1 auto;min-height:160px;overflow:auto;scrollbar-gutter:stable;border:1px solid var(--aha-border);border-radius:10px;background:color-mix(in srgb,var(--aha-soft) 70%,var(--aha-surface));overscroll-behavior:contain}
.aha-pageSheet{position:relative;overflow:hidden;margin:0 auto;background:#fff}
.aha-pageSheet canvas{display:block;width:100%;height:100%}
.aha-pageMark{position:absolute;background:rgba(255,214,10,.45);mix-blend-mode:multiply;border-radius:2px;pointer-events:none}
.aha-pageBusy{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;padding-top:24px;pointer-events:none}
.aha-pageBusy>*{padding:6px 12px;border-radius:999px;background:var(--aha-surface);border:1px solid var(--aha-border)}
.aha-pagePhoto{display:block;max-width:none;margin:0 auto}
.aha-pageWords{padding:12px 14px;background:var(--aha-surface);color:var(--aha-text);font-size:${px(14.5)};line-height:${px(25)};white-space:pre-wrap;overflow-wrap:anywhere}
.aha-pageWords p{margin:0}
.aha-pageWords mark{background:color-mix(in srgb,#f2c94c 55%,transparent);color:inherit;border-radius:3px;padding:0 1px}
/* The words of a page, invisible over its picture, to select and copy. pdf.js sizes them with these variables. */
.aha-pageText{position:absolute;--scale-round-x:1px;--scale-round-y:1px;--min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor)*var(--min-font-size));--min-font-size-inv:calc(1/var(--min-font-size));color-scheme:only light;text-align:initial;line-height:1;letter-spacing:normal;word-spacing:normal;text-size-adjust:none;transform-origin:0 0;user-select:text;-webkit-user-select:text}
.aha-pageText :is(span,br){position:absolute;white-space:pre;color:transparent;cursor:text;transform-origin:0 0}
.aha-pageText>:not(.markedContent),.aha-pageText .markedContent span:not(.markedContent){--font-height:0;--scale-x:1;--rotate:0deg;font-size:calc(var(--text-scale-factor)*var(--font-height));transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.aha-pageText .markedContent{display:contents}
.aha-pageText ::selection{background:rgba(47,111,222,.28);color:transparent}
.aha-pageText[data-main-rotation="90"]{transform:rotate(90deg) translateY(-100%)}
.aha-pageText[data-main-rotation="180"]{transform:rotate(180deg) translate(-100%,-100%)}
.aha-pageText[data-main-rotation="270"]{transform:rotate(270deg) translateX(-100%)}
/* Over the page around it, where there is no board to stand beside. */
.aha-pagesBack{z-index:1100}
.aha-pagesLayer{display:flex;flex-direction:column;width:min(860px,100%);height:min(1000px,100%);padding:12px 14px 14px;border-radius:16px;border:1px solid var(--aha-border);background:var(--aha-bg);box-shadow:0 18px 50px rgba(0,0,0,.25);outline:none}
@container aha (max-width:640px){.aha-pagesLayer{height:100%;border-radius:0;border:0;padding:10px 12px}}
/* The pages a line of the transcript is about, and the one that goes with a question. */
.aha-linePages{flex:1 1 100%;min-width:0;max-width:100%;display:flex;flex-wrap:wrap;gap:2px 10px;padding:0 8px 6px;font-size:${px(13)};line-height:${px(20)};color:var(--aha-muted)}
.aha-lineRow:has(>.aha-linePages){flex-wrap:wrap}
.aha-askPage{display:inline-flex;align-items:center;gap:4px;align-self:flex-start;padding:1px 4px 1px 8px;border-radius:999px;background:var(--aha-soft);color:var(--aha-muted);font-size:${px(13)};line-height:${px(20.5)};max-width:100%;min-width:0}
.aha-askPage button{flex:none;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:0 5px}
.aha-askPage button:hover{color:var(--aha-text)}
/* Asking about something selected: the buttons beside it (placed by AskLayer.jsx), or the question written there. */
.aha-askBar{position:fixed;left:0;top:0;z-index:1200;display:flex;gap:2px;padding:4px;border:1px solid var(--aha-border);border-radius:12px;background:var(--aha-surface);color:var(--aha-text);box-shadow:0 8px 28px rgba(0,0,0,.22);font-size:${px(14)};line-height:${px(20.5)};white-space:nowrap}
.aha-askBar>button{padding:5px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}
.aha-askBar>button:hover{background:var(--aha-hover)}
.aha-askBar[data-write=true]{flex-direction:column;gap:8px;width:min(340px,calc(100% - 24px));padding:10px;white-space:normal}
.aha-askBar .aha-askActions{align-self:flex-end}
.aha-askBar .aha-askQuote{padding-left:8px;border-left:3px solid color-mix(in srgb,#ffd64f 80%,transparent);color:var(--aha-muted);font-size:${px(13)};overflow-wrap:anywhere}
.aha-askQuoted .aha-askQuote{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aha-askQuoted .katex{font-size:1em}
/* What is being asked about stays marked while its question is written. */
.aha ::highlight(aha-asked){background-color:color-mix(in srgb,#ffd64f 55%,transparent)}
.aha-pageText ::highlight(aha-asked){background-color:rgba(255,214,10,.45);color:transparent}
.aha-board [data-asked=true]{outline:2.4px solid var(--accent2);outline-offset:6px;border-radius:6px}
.aha-board :is(li,tr)[data-asked=true]{outline-offset:2px;border-radius:4px}
/* Narrow: the panel goes under the board and the classroom scrolls, with the panel's header peeking in at the bottom. A page covers the board instead. */
@container classroom (max-width:900px){.aha-classBody{flex-direction:column;overflow-y:auto}.aha-classMain{flex:1 0 auto;min-height:calc(100% - 52px)}.aha-stage{min-height:300px}.aha-panel{flex:0 0 auto;width:auto}.aha-transcript{flex:0 1 auto;max-height:260px}.aha-panel[data-side=page]{position:absolute;inset:0;z-index:20;border-radius:12px}.aha-panel[data-side=page] .aha-pages .aha-pageFrame{flex:1 1 auto;height:auto}}
.aha-checkCard{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);width:min(600px,calc(100% - 28px));border-radius:14px;background:var(--aha-surface);border:1px solid var(--aha-border);box-shadow:0 14px 40px rgba(0,0,0,.22);padding:12px 14px 0;display:flex;flex-direction:column;gap:8px;z-index:5;max-height:62%;overflow:auto}
.aha-checkCard .aha-itemActions{position:sticky;bottom:0;background:var(--aha-surface);padding:8px 0 12px;margin-top:2px}
.aha-options[data-grid=true]{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.aha-checkCard .aha-feedback{scroll-margin-bottom:66px}
.aha-checkCard .aha-option{padding:7px 10px}
.aha-askBox{display:flex;gap:8px;align-items:flex-end}
.aha-askActions{display:flex;gap:6px;align-items:center}
.aha-mic{position:relative;display:inline-flex}
.aha-micBtn{gap:6px;padding-inline:9px;font-variant-numeric:tabular-nums}
.aha-micBtn[data-unavailable=true]:not([data-state=recording]){opacity:.5}
.aha-micBtn[data-state=recording]{color:var(--aha-bad);border-color:color-mix(in srgb,var(--aha-bad) 55%,var(--aha-border));background:color-mix(in srgb,var(--aha-bad) 8%,var(--aha-surface))}
.aha-micBtn[data-state=recording] svg{animation:aha-listen 1.2s ease-in-out infinite}
@keyframes aha-listen{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.aha-micBtn[data-state=recording] svg{animation:none}}
.aha-micTime{font-size:${px(13.5)}}
.aha-micNote{position:absolute;right:0;bottom:calc(100% + 8px);width:min(300px,78vw);padding:8px 26px 8px 10px;border-radius:10px;background:var(--aha-surface);border:1px solid var(--aha-border);box-shadow:0 10px 30px rgba(0,0,0,.18);color:var(--aha-text);font-size:${px(13.5)};line-height:${px(20.5)};z-index:30;text-align:left}
.aha-micNote[data-error=true]{border-color:color-mix(in srgb,var(--aha-bad) 60%,var(--aha-border))}
.aha-micClose{position:absolute;top:4px;right:6px;border:0;background:transparent;color:var(--aha-muted);cursor:pointer;font-size:${px(16)};line-height:1;padding:2px}
.aha-buildLog{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
/* The canvas of a map (MapCanvas.jsx), and the blueprint as one
   (BlueprintMap.jsx). Paddings, fonts and line heights match MAP_LEVELS in
   mindmap.js, which sizes the boxes. Only while it is being written do they
   grow in: later they come and go as the view moves. */
.aha-map{position:relative;min-width:0}
.aha-mapView{position:relative;overflow:hidden;overflow:clip;height:clamp(320px,58vh,680px);border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-soft);background-image:radial-gradient(color-mix(in srgb,var(--aha-muted) 30%,transparent) 1px,transparent 1.2px);background-size:22px 22px;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
.aha-mapView:active{cursor:grabbing}
.aha-mapWorld{position:absolute;left:0;top:0;transform-origin:0 0}
.aha-mapLinks{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.aha-mapLinks path{fill:none;stroke:color-mix(in srgb,var(--aha-muted) 60%,transparent);stroke-width:1.6}
.aha-mapNode{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;justify-content:center;gap:2px;padding:7px 12px;border:1px solid var(--aha-border);border-radius:12px;background:var(--aha-surface);color:var(--aha-text);font-size:13.5px;line-height:19px;overflow-wrap:anywhere;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.aha-map[data-live=true] :is(.aha-mapNode,.aha-mapLinks path){animation:aha-mapIn .45s ease both}
.aha-mapNode[data-level="0"]{padding:11px 16px;border:0;background:var(--aha-primary-bg);color:var(--aha-primary-fg);font-size:16px;line-height:22px;font-weight:700}
.aha-mapNode[data-level="1"]{padding:9px 14px;border:1.5px solid var(--aha-brand);font-size:14.5px;line-height:20px;font-weight:650}
.aha-mapNode[data-level="2"]{padding:8px 12px;background:var(--aha-soft);font-weight:600}
.aha-mapNode[data-pick]{cursor:pointer}
.aha-mapNode[data-pick]:hover{border-color:var(--aha-brand)}
.aha-mapMeta{display:flex;gap:6px;align-items:center;height:18px;font-size:11.5px;line-height:16px;white-space:nowrap;color:var(--aha-muted)}
.aha-mapMeta .aha-depth{font-size:11px;line-height:15px;padding:0 6px}
@keyframes aha-mapIn{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.aha-map[data-live=true] :is(.aha-mapNode,.aha-mapLinks path){animation:none}}
.aha-mapBar{position:absolute;right:10px;top:10px;display:flex;gap:4px;align-items:center;z-index:2}
.aha-mapBar button{min-width:28px;height:28px;padding:0 8px;border-radius:7px;border:1px solid var(--aha-border);background:var(--aha-surface);color:var(--aha-text);cursor:pointer;font:inherit;font-size:12.5px;line-height:1}
.aha-mapBar button:hover{border-color:var(--aha-muted)}
.aha-mapZoom{font-variant-numeric:tabular-nums;min-width:52px}
.aha-mapBar .aha-mapFollow{background:var(--aha-brand);border-color:var(--aha-brand);color:#fff;font-weight:600;padding:0 12px}
.aha-viewToggle{display:inline-flex;gap:2px;padding:2px;border-radius:9px;background:var(--aha-soft);align-self:flex-start}
.aha-viewToggle button{padding:3px 12px;border:0;border-radius:7px;background:transparent;color:var(--aha-muted);font:inherit;font-size:${px(14)};cursor:pointer}
.aha-viewToggle button[aria-pressed=true]{background:var(--aha-surface);color:var(--aha-text);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.08)}
.aha-lesson[data-flash=true],.aha-card[data-flash=true]{animation:aha-flash 1.6s ease}
/* 总导图 (Overview.jsx). On the map, paddings, fonts and line heights match
   BOXES in overview.js, which sizes its boxes; the list is text of the page. */
.aha-overview{display:flex;flex-direction:column;gap:10px;min-width:0}
.aha-page[data-map=true]{max-width:none;padding-bottom:20px}
/* The map has what the page leaves it. */
.aha-page[data-map=true]:has(.aha-overMap){height:100%;min-height:600px}
.aha-page[data-map=true]:has(.aha-overMap)>.aha-overview,.aha-overMap{flex:1 1 auto;min-height:0}
.aha-overMap{position:relative}
.aha-overMap .aha-map,.aha-overMap .aha-mapView{height:100%}
.aha-overFoot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 16px}
.aha-overFoot>.aha-hint{flex:1 1 300px}
.aha-overNode{justify-content:center;gap:0;padding:6px 10px;cursor:pointer}
.aha-overNode[data-kind=subject]{padding:9px 14px;border:0;background:var(--aha-primary-bg);color:var(--aha-primary-fg);font-size:16px;line-height:22px;font-weight:700}
.aha-overNode[data-kind=course]{padding:8px 12px;border:1.5px solid color-mix(in srgb,var(--aha-brand) 60%,var(--aha-border));font-size:14.5px;line-height:20px;font-weight:650}
.aha-overNode[data-kind=unit]{padding:7px 12px;font-weight:600}
.aha-overNode[data-kind=group]{padding:7px 12px;border:1px dashed color-mix(in srgb,var(--aha-muted) 65%,transparent);background:var(--aha-soft);font-weight:600}
.aha-overNode:hover{border-color:var(--aha-brand)}
.aha-overNode[data-pick=some]{border-color:color-mix(in srgb,var(--aha-brand) 55%,var(--aha-border))}
.aha-overNode[data-pick=all]{border-color:var(--aha-brand);background:color-mix(in srgb,var(--aha-brand) 9%,var(--aha-surface))}
.aha-overNode[data-kind=subject][data-pick=all]{background:var(--aha-primary-bg);box-shadow:0 0 0 2.5px var(--aha-brand)}
.aha-overNode[data-active=true]{box-shadow:0 0 0 2.5px var(--aha-brand)}
:is(.aha-overNode,.aha-overRow)[data-hit=true] .aha-overName>span{background:color-mix(in srgb,#f2b705 38%,transparent);border-radius:3px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
:is(.aha-overNode,.aha-overRow)[data-off=true]{opacity:.55}
.aha-overLine{display:flex;align-items:flex-start;gap:8px;min-width:0}
.aha-overLine>.aha-dot{margin-top:calc((1lh - 9px)/2)}
.aha-overLine>.aha-meter{flex:none;margin-top:calc((1lh - 10px)/2)}
/* Drawn here, so that it looks the same on every node and can be told from a
   ticked one on a white or a black one. */
.aha-check.aha-tick{appearance:none;display:inline-grid;place-content:center;width:15px;height:15px;font:inherit;border:1.5px solid color-mix(in srgb,currentColor 48%,transparent);border-radius:4px;background:transparent;color:inherit}
.aha-check.aha-tick:is(:checked,:indeterminate){border-color:var(--aha-brand);background:var(--aha-brand)}
.aha-tick:checked::before{content:"";width:8px;height:4.5px;border:solid #fff;border-width:0 0 2px 2px;transform:translateY(-1px) rotate(-45deg)}
.aha-tick:indeterminate::before{content:"";width:8px;height:2px;border-radius:1px;background:#fff}
.aha-tick:focus-visible{outline:2px solid var(--aha-brand);outline-offset:1.5px}
.aha-tick:disabled{opacity:.45}
.aha-overLine>.aha-tick{margin-top:calc((1lh - 15px)/2)}
.aha-overIcon{flex:none;font-weight:400}
.aha-overName{flex:1;min-width:0;padding:0;border:0;background:none;color:inherit;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.aha-overGo{flex:none;width:20px;height:1lh;padding:0;border:0;border-radius:5px;background:none;color:var(--aha-muted);line-height:1;cursor:pointer}
.aha-overGo:hover{background:var(--aha-hover);color:var(--aha-text)}
.aha-overMeta{display:block;height:18px;margin-top:2px;overflow:hidden;color:var(--aha-muted);font-size:12px;line-height:18px;font-weight:400;text-overflow:ellipsis;white-space:nowrap}
.aha-overMeta .aha-tag{font-size:11.5px;line-height:18px}
.aha-overNode[data-kind=subject] .aha-overMeta{color:inherit;opacity:.78}
.aha-overDue{color:#c2700f;font-weight:600}
.aha-overNode[data-kind=subject] .aha-overDue{color:inherit}
.aha-overStrip{display:flex;gap:1px;height:4px;margin-top:4px;border-radius:2px;overflow:hidden}
.aha-overStrip i{flex:1 1 0;min-width:2px}
.aha-overNode[data-kind=subject] .aha-overStrip i[data-stage=none]{background:color-mix(in srgb,currentColor 28%,transparent)}
.aha-overview i[data-stage=mastered],.aha-overview .aha-meter[data-stage=mastered] i[data-on=true]{background:var(--aha-ok)}
.aha-overview i[data-stage=proficient],.aha-overview .aha-meter[data-stage=proficient] i[data-on=true]{background:var(--aha-brand)}
.aha-overview i[data-stage=learning],.aha-overview .aha-meter[data-stage=learning] i[data-on=true]{background:#e0a21e}
.aha-overview i[data-stage=weak],.aha-overview .aha-meter[data-stage=weak] i[data-on=true]{background:var(--aha-bad)}
.aha-overview i[data-stage=none]{background:color-mix(in srgb,var(--aha-muted) 32%,transparent)}
.aha-overKnob{position:absolute;right:-12px;top:calc(50% - 11px);min-width:22px;height:22px;padding:0 5px;border:1px solid var(--aha-border);border-radius:11px;background:var(--aha-surface);color:var(--aha-text);font-size:11.5px;line-height:20px;font-weight:500;text-align:center}
.aha-overKnob[data-open=true]{color:var(--aha-muted)}
/* From afar: the colours fill the boxes, and a folded one has a thick end. */
.aha-overNode[data-far=true]{padding:0;border-width:5px;overflow:hidden}
.aha-overNode[data-far=true][data-folded=true]{border-right-width:26px}
.aha-overNode[data-far=true] .aha-overStrip{position:absolute;inset:0;height:auto;margin:0;border-radius:0}
.aha-overNode[data-stage=mastered]{background:var(--aha-ok)}
.aha-overNode[data-stage=proficient]{background:var(--aha-brand)}
.aha-overNode[data-stage=learning]{background:#e0a21e}
.aha-overNode[data-stage=weak]{background:var(--aha-bad)}
.aha-overNode[data-stage=none]{background:color-mix(in srgb,var(--aha-muted) 32%,var(--aha-surface))}
.aha-overLegend{display:flex;flex-wrap:wrap;gap:2px 10px;margin:0;padding:0;list-style:none;color:var(--aha-muted);font-size:${px(12.5)};line-height:${px(19)}}
.aha-overLegend li{display:inline-flex;align-items:center;gap:4px}
.aha-overLegend i{width:10px;height:4px;border-radius:2px}
.aha-overCard{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface)}
.aha-overMap>.aha-overCard{position:absolute;right:10px;bottom:10px;z-index:3;width:min(340px,calc(100% - 20px));max-height:calc(100% - 58px);overflow:auto;box-shadow:0 10px 30px -12px rgba(0,0,0,.45)}
.aha-overList .aha-overCard{margin:4px 0 8px}
.aha-overCardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.aha-overCardHead b{padding-top:2px}
.aha-overIdeas,.aha-overLike ul{display:flex;flex-direction:column;gap:4px;margin:0;padding:0;list-style:none}
.aha-overIdeas li{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aha-overLike{display:flex;flex-direction:column;gap:4px;padding-top:8px;border-top:1px solid var(--aha-border)}
.aha-overLike li{display:flex;align-items:center;gap:6px}
.aha-overLike li>.aha-textLink{flex:1;min-width:0;text-align:left;overflow-wrap:anywhere}
.aha-overCard .aha-level{flex:none}
.aha-overTools{display:flex;align-items:center;justify-content:space-between;gap:10px}
.aha-overTools button{flex:none;padding:2px 10px;border:1px solid var(--aha-border);border-radius:7px;background:var(--aha-surface);color:var(--aha-text);font-size:${px(13)};cursor:pointer}
.aha-overList{display:flex;flex-direction:column;min-width:0}
.aha-overRow{display:flex;align-items:flex-start;gap:2px;padding:6px;border-radius:8px;cursor:pointer}
.aha-overRow:hover{background:var(--aha-hover)}
.aha-overRow[data-pick=all]{background:color-mix(in srgb,var(--aha-brand) 9%,transparent)}
.aha-overRow[data-active=true]{box-shadow:inset 0 0 0 1.5px var(--aha-brand)}
.aha-overRow[data-kind=subject]{font-size:${px(16.5)};font-weight:700}
.aha-overRow[data-kind=course]{font-weight:650}
.aha-overRow:is([data-kind=unit],[data-kind=group]){font-weight:600}
.aha-overRow:is([data-kind=lesson],[data-kind=material],[data-kind=paper],[data-kind=method]){font-size:${px(14)}}
.aha-overRow .aha-overMeta{height:auto;font-size:${px(13)};line-height:${px(19)};white-space:normal}
.aha-overFold{flex:0 0 16px;color:var(--aha-muted);font-weight:400;text-align:center}
.aha-overBody{display:flex;flex-direction:column;flex:1;min-width:0}
.aha-pickBar{position:sticky;bottom:0;z-index:6;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 14px;border:1px solid color-mix(in srgb,var(--aha-brand) 55%,var(--aha-border));border-radius:var(--aha-radius);background:var(--aha-surface);box-shadow:0 8px 26px -14px rgba(0,0,0,.5)}
.aha-overview[data-list=true] .aha-pickBar{gap:6px;padding:8px 10px}
.aha-overview[data-list=true] .aha-pickBar .aha-hint{font-size:${px(12.5)};line-height:${px(18)}}
.aha-overview[data-list=true] .aha-pickBar .aha-btn{padding:4px 10px;font-size:${px(14)}}
.aha-pickCourse{cursor:default;gap:4px}
.aha-pickHead{display:flex;align-items:center;gap:8px}
.aha-pickHead>.aha-pickRow{display:flex;flex:1;min-width:0;cursor:inherit}
.aha-pickCourse:not([data-off=true]) .aha-pickRow{cursor:pointer}
.aha-pickHead>.aha-btn{flex:none}
.aha-pickParts,.aha-pickParts ul{display:flex;flex-direction:column;gap:2px;margin:0;padding:0 0 0 25px;list-style:none}
.aha-pickPart{display:flex;align-items:flex-start;gap:8px;padding:2px 0}
.aha-pickPart>.aha-tick{margin-top:calc((1lh - 15px)/2)}
.aha-pickPart>.aha-dot{margin-top:calc((1lh - 9px)/2)}
label.aha-pickPart{font-size:${px(14)};cursor:pointer}
.aha-pickName{flex:1;min-width:0;padding:0;border:0;background:none;color:inherit;text-align:left;cursor:pointer;overflow-wrap:anywhere}
.aha-librarySearch .aha-input{flex:1;min-width:0}
.aha-folderBar{gap:6px}
.aha-folderBar .aha-chip{padding:4px 10px}
.aha-folderBar .aha-chip small{color:var(--aha-muted);font-size:${px(12)}}
.aha-folderBar .aha-chip[data-kind=add]{border-style:dashed;color:var(--aha-muted)}
.aha-chipName{max-width:14em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aha-folderHead{padding:8px 12px;border-radius:10px;background:var(--aha-soft)}
.aha-folderName{font-size:${px(16)};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aha-moveFolder{width:auto;max-width:180px;padding:4px 8px;font-size:${px(13)}}
/* Courses to join, in the order they will stand in (MergeCourses.jsx). */
.aha-mergeOrder{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;max-height:152px;overflow:auto}
.aha-mergeOrder li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:3px 4px 3px 12px;border-radius:8px;background:var(--aha-soft)}
.aha-mergeName{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aha-mergedNote{gap:8px;background:color-mix(in srgb,var(--aha-brand) 6%,var(--aha-surface))}
/* The course the units under it came from. */
.aha-unitPart{margin:6px 0 2px;color:var(--aha-muted);font-size:${px(13.5)};font-weight:600}
/* 解题方法 (LibraryMethods.jsx): what a method says, and what was found. */
.aha-method{display:flex;flex-direction:column;gap:6px;line-height:1.6}
.aha-method ol,.aha-method ul{margin:0;padding-left:1.6em;display:flex;flex-direction:column;gap:2px}
.aha-methodPart{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}
.aha-methodPart>b{flex:none;color:var(--aha-muted);font-size:${px(13.5)};font-weight:600}
.aha-methodPart>.aha-markdown,.aha-methodPart>ul,.aha-methodPart>.aha-row{flex:1 1 16em;min-width:0}
.aha-methodDiff{flex:1 1 12em;min-width:0;overflow-wrap:anywhere}
.aha-methodFrom{display:inline}
.aha-methodFrom .aha-pageLink{white-space:normal;text-align:start}
/* The tag a method is named by where it is at work (methods.jsx), and the card
   it opens as (MethodCard.jsx), which lies over an explanation and has the
   pages it opens over itself. */
.aha-methodTags{display:flex;flex-wrap:wrap;gap:4px 6px;min-width:0}
.aha-feedback>.aha-methodTags{margin-top:6px}
.aha-methodTag{display:inline-flex;align-items:baseline;gap:5px;max-width:100%;min-width:0;overflow:hidden;padding:1px 10px;border:1px solid color-mix(in srgb,var(--aha-brand) 32%,transparent);border-radius:999px;background:color-mix(in srgb,var(--aha-brand) 9%,transparent);color:var(--aha-text);font:inherit;font-size:${px(13.5)};line-height:${px(22)};text-align:start}
button.aha-methodTag{cursor:pointer}
button.aha-methodTag:hover{border-color:var(--aha-brand)}
/* Short of room, where it is from goes before its name does. */
.aha-methodTag>b{flex:none;max-width:calc(100% - 22px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.aha-methodTagFrom{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--aha-muted)}
.aha-methodTag[data-misfit]{border-radius:13px;border-color:color-mix(in srgb,#b7791f 50%,transparent);background:color-mix(in srgb,#b7791f 12%,transparent)}
.aha-methodTag[data-misfit]>b{flex:0 1 auto;white-space:normal}
.aha-methodTag[data-misfit]>.aha-methodTagFrom{flex:none;color:#b7791f;text-decoration:underline;text-underline-offset:3px}
.aha-captionRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:0 4px;min-height:44px}
.aha-captionRow>.aha-methodTags{flex:0 1 auto;max-width:100%;padding-left:8px}
.aha-captionRow>.aha-caption{flex:1 1 auto;max-width:100%}
.aha-captionRow>.aha-methodTags+.aha-caption{flex:0 1 auto;min-height:0;padding:4px 12px}
.aha-methodLayer{position:relative;z-index:1160;outline:none}
.aha-methodAbout{display:flex;flex-direction:column;gap:2px;max-height:11em;overflow:auto;padding:8px 12px;border-radius:10px;background:var(--aha-soft)}
.aha-methodFresh{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.aha-methodHistory{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:14px}
.aha-methodHistory>li{display:flex;flex-direction:column;gap:4px;padding-left:12px;border-left:2px solid var(--aha-border)}
.aha-methodDiff del{color:var(--aha-bad);text-decoration:line-through;opacity:.85}
.aha-methodDiff ins{text-decoration:none;border-radius:3px;background:color-mix(in srgb,var(--aha-ok) 22%,transparent)}
.aha-methodOn{gap:6px;flex:none;cursor:pointer;font-size:${px(14)};color:var(--aha-muted)}
.aha-card[data-off=true]>:not(.aha-spread){opacity:.6}
.aha-found{gap:12px;border-color:color-mix(in srgb,var(--aha-brand) 45%,var(--aha-border))}
.aha-foundItem{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:1px solid var(--aha-border)}
.aha-foundItem[data-off=true]>:not(.aha-spread){opacity:.55}
.aha-foundTitle{gap:8px;flex:1 1 14em;min-width:0;flex-wrap:nowrap;cursor:pointer}
.aha-foundTitle>.aha-tag{flex:none}
.aha-textLink{padding:0;border:0;background:none;color:var(--aha-brand);font:inherit;font-size:${px(14)};cursor:pointer}.aha-textLink:hover{text-decoration:underline}
.aha-tagX{padding:0 0 0 2px;border:0;background:none;color:inherit;font:inherit;cursor:pointer}
.aha-styleIdea{padding:3px 10px;font-size:${px(13.5)}}
/* What there is to pick from, in the material picker. */
.aha-pickList{gap:6px;flex:0 1 auto;min-height:min(150px,30vh);max-height:320px;overflow:auto}
.aha-pickRow{flex-direction:row;align-items:center;gap:10px}
/* What something is filed under: a select that reads like a tag. */
.aha-tagSelect{appearance:none;field-sizing:content;max-width:14em;padding:0 19px 0 8px;border:1px solid transparent;border-radius:999px;background:linear-gradient(45deg,transparent 50%,currentColor 50%) calc(100% - 12px) 55%/4px 4px no-repeat,linear-gradient(135deg,currentColor 50%,transparent 50%) calc(100% - 8px) 55%/4px 4px no-repeat,var(--aha-soft);color:var(--aha-text);font:inherit;font-size:${px(13)};line-height:${px(21.5)};text-overflow:ellipsis;cursor:pointer;outline:none}
.aha-tagHolder{display:inline-flex}
.aha-tagSelect:hover,.aha-tagSelect:focus-visible{border-color:var(--aha-brand)}
.aha-tagSelect[data-empty]{border:1px dashed var(--aha-border);background-color:transparent;color:var(--aha-muted)}
.aha-tagSelect option{background:var(--aha-surface);color:var(--aha-text)}
.aha-filingLine{gap:8px;padding:8px 12px;border-radius:10px;background:var(--aha-soft)}
/* One web address or several: as tall as a text field until there are more,
   and on a line of its own where the button would leave it no room. */
.aha-linksField{display:block;flex:1 1 220px;width:auto;min-width:0;resize:none;line-height:${px(22.5)};min-height:0;overflow:auto}
.aha-linkList{overflow-wrap:anywhere}
/* The transcript of a video: a file to pick or drop, or text to paste. */
.aha-saidBox{display:flex;flex-direction:column;gap:10px;padding:12px;border:1px dashed var(--aha-border);border-radius:12px}
.aha-saidBox[data-over]{border-color:var(--aha-brand)}
.aha-uploadReport{border:1px solid var(--aha-border);border-radius:10px;padding:8px 12px;background:var(--aha-soft)}
.aha-folderPlan+.aha-folderPlan{border-top:1px solid var(--aha-border);padding-top:8px}
.aha-addMaterials{gap:8px;border-style:dashed}
/* A lesson's handout (Handout.jsx), on screen and on paper. */
.aha-handout{display:flex;flex-direction:column;gap:18px;padding:22px 26px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);color:var(--aha-text);font-size:${px(15.5)};line-height:${px(24.5)}}
.aha-handout h2{margin:2px 0 6px;font-size:${px(23.5)};line-height:${px(32)}}
.aha-handout h3{margin:0 0 6px;padding-bottom:4px;border-bottom:2px solid var(--aha-brand);font-size:${px(16.5)};display:inline-block}
.aha-handout p{margin:0}
.aha-handoutSummary{color:var(--aha-muted)}
.aha-handoutPoints>li>b{font-weight:650}
.aha-handout section{display:flex;flex-direction:column;gap:4px;break-inside:avoid}
.aha-handoutPoints,.aha-handoutSteps,.aha-handoutQuestions{margin:0;padding-left:1.4em;display:flex;flex-direction:column;gap:6px}
.aha-handoutOneLine{padding:2px 8px;border-left:3px solid #f2c94c;background:color-mix(in srgb,#f2c94c 14%,transparent);border-radius:0 6px 6px 0}
.aha-handoutAnswer{padding:6px 10px;border-radius:8px;background:var(--aha-soft)}
.aha-handoutMistakes{margin:0;padding-left:1.2em;display:flex;flex-direction:column;gap:4px}
.aha-handoutMistakes li{display:flex;flex-wrap:wrap;gap:4px 8px}
.aha-handoutMistakes [data-wrong=true]{text-decoration:line-through;text-decoration-color:var(--aha-bad);color:var(--aha-muted)}
.aha-handoutGlossary{margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px 18px}
.aha-handoutGlossary dt{font-weight:650}
.aha-handoutGlossary dd{margin:0;color:var(--aha-muted)}
.aha-handoutQuestions details summary{cursor:pointer;color:var(--aha-muted);font-size:${px(14)}}
@media print{.aha-handout{border:0;padding:0;font-size:12.5px;line-height:19px;color:#111;background:#fff}.aha-handout h2{font-size:22px;line-height:30px}.aha-handout h3{border-color:#555;font-size:15.5px}.aha-handoutQuestions details summary{font-size:13px}}
.aha-libraryHits{gap:4px}
.aha-libraryHit{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;padding:8px 10px;border:0;border-radius:10px;background:transparent;color:var(--aha-text);font:inherit;text-align:left;cursor:pointer}
.aha-libraryHit:hover{background:var(--aha-hover)}
.aha-libraryHitWhere{font-size:${px(14)};color:var(--aha-muted)}
.aha-libraryHitWhere b{color:var(--aha-text);font-weight:600}
.aha-pageRef[data-pdf]{text-decoration:underline dotted;text-underline-offset:3px;cursor:help}
/* A page number that opens its page: the text it stands in, underlined with dots. */
button[data-page-link]:not(.aha-btn){display:inline;margin:0;padding:0;border:0;border-radius:3px;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:inherit;white-space:inherit;text-decoration:underline dotted;text-underline-offset:.22em;cursor:pointer}
button[data-page-link]:not(.aha-btn):hover{text-decoration-style:solid;color:var(--aha-link,inherit)}
.aha-lessonSource button[data-page-link]:not(.aha-btn){text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}
.aha-markdown::highlight(aha-page-link),.aha-markdown ::highlight(aha-page-link){text-decoration:underline dotted;text-underline-offset:.22em}
@media print{button[data-page-link]:not(.aha-btn){text-decoration:none}}
@media print{.aha-markdown::highlight(aha-page-link),.aha-markdown ::highlight(aha-page-link){text-decoration:none}}
.aha-libraryHitRow{display:flex;align-items:center;gap:8px;min-width:0}
.aha-libraryHitRow .aha-libraryHit{flex:1 1 auto;min-width:0;width:auto}
.aha-libraryHitRow .aha-btn{flex:none}
.aha-outline{font-size:${px(14)}}
.aha-outline summary{cursor:pointer;color:var(--aha-text);font-weight:600}
.aha-outline summary .aha-hint{font-weight:400}
.aha-outline ol{list-style:none;margin:6px 0 0;padding:0;max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:2px}
.aha-outline li{display:flex;gap:8px;justify-content:space-between;align-items:baseline;min-width:0}
.aha-outline li[data-level="2"]{padding-left:16px}
.aha-outline li[data-level="3"]{padding-left:32px}
.aha-outline li[data-level="1"] .aha-outlineTitle{font-weight:600}
.aha-outlineTitle{min-width:0;overflow-wrap:anywhere}
.aha-outline .aha-pageRef{flex:none;color:var(--aha-muted);font-size:${px(13)}}
.aha-tocHead{display:flex;align-items:baseline;gap:8px;flex:1 1 13em;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.aha-tocHead::before{content:'▸';flex:none;color:var(--aha-muted);transition:transform .15s}
.aha-tocHead[aria-expanded=true]::before{transform:rotate(90deg)}
.aha-tocHead b{margin-right:4px}
.aha-tocHead span span{display:inline-block;text-wrap:balance}
.aha-tocWarn{color:#b7791f}
.aha-tocLine{align-self:flex-start;padding:0;border:0;background:none;font:inherit;font-size:${px(14)};text-align:left;cursor:pointer}
.aha-tocLine:hover{text-decoration:underline;text-underline-offset:3px}
.aha-toc{list-style:none;margin:0;padding:0;max-height:min(60vh,520px);overflow:auto;display:flex;flex-direction:column;gap:2px;font-size:${px(14.5)}}
.aha-toc li{display:flex;flex-wrap:wrap;align-items:center;gap:2px 8px;padding:3px 0}
.aha-toc li[data-chapter=true] .aha-tocName{font-weight:600}
.aha-toc li[data-inside=true]{padding-left:16px}
.aha-tocName{flex:1 1 14em;min-width:0;display:flex;flex-direction:column;overflow-wrap:anywhere}
.aha-toc .aha-pageRef{color:var(--aha-muted);font-size:${px(13)};white-space:nowrap}
.aha-tocSkipped summary{cursor:pointer;color:var(--aha-muted);font-size:${px(13.5)}}
.aha-lessonSource{display:inline-block;vertical-align:bottom;color:var(--aha-muted);font-size:${px(13)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;cursor:help}
.aha-lessonName{flex:1 1 0;min-width:min(120px,calc(100% - 24px));display:flex;flex-direction:column;gap:1px}
.aha-lessonName input{flex:none;width:100%;box-sizing:border-box}
.aha-lessonName input+.aha-lessonSource{padding-left:7px}
.aha-libraryHitText{font-size:${px(14.5)};line-height:${px(21.5)};overflow-wrap:anywhere}
.aha-libraryHitText mark{background:color-mix(in srgb,#f2c94c 55%,transparent);color:inherit;border-radius:3px;padding:0 1px}
@keyframes aha-flash{0%,40%{background:color-mix(in srgb,var(--aha-brand) 16%,transparent)}100%{background:transparent}}
.aha-buildLog li{display:flex;gap:10px;align-items:center;font-size:${px(15)};color:var(--aha-muted)}
.aha-buildLog li[data-state=done],.aha-buildLog li[data-state=current]{color:var(--aha-text)}
.aha-buildLog li[data-state=current]{font-weight:600}
.aha-buildMark{flex:0 0 ${px(22)};height:${px(22)};border-radius:50%;border:1.5px solid var(--aha-border);display:inline-flex;align-items:center;justify-content:center;font-size:${px(13)}}
.aha-buildLog li[data-state=done] .aha-buildMark{background:var(--aha-ok);border-color:var(--aha-ok);color:#fff}
.aha-buildLog li[data-state=current] .aha-buildMark{border-color:var(--aha-brand)}
.aha-buildMark .aha-spinner{width:12px;height:12px}
.aha-itemPrompt{font-size:${px(16)}}
.aha-itemFigure{align-self:flex-start;width:min(100%,420px);box-sizing:border-box;padding:8px;border-radius:10px;background:#fffdf8;color:#2b2b2b;border:1px solid var(--aha-border)}
.aha-itemFigure svg{display:block;width:100%;height:auto;max-height:320px}
.aha-confidence[data-nudge=true]{animation:aha-nudge .5s ease 2;border-radius:10px;outline:2px solid var(--aha-brand);outline-offset:3px}
@keyframes aha-nudge{50%{transform:translateX(3px)}}
@media (prefers-reduced-motion:reduce){.aha-confidence[data-nudge=true]{animation:none}}
.aha-streak{background:color-mix(in srgb,var(--aha-ok) 14%,transparent);color:var(--aha-ok)}
.aha-summary{gap:12px}
.aha-stars{font-size:${px(30)};letter-spacing:4px;color:#e0a21e;line-height:1}
.aha-stars span{color:var(--aha-border)}
.aha-summaryStats{gap:24px}
.aha-summaryStats span{display:flex;flex-direction:column;font-size:${px(13.5)};color:var(--aha-muted)}
.aha-summaryStats b{font-size:${px(23.5)};color:var(--aha-text)}
.aha-conceptName{flex:1 1 160px;min-width:0}
.aha-needs{display:block}
.aha-conceptMove{gap:8px;font-size:${px(14.5)};flex-wrap:wrap}
.aha-level{padding:0 8px;border-radius:999px;font-size:${px(13)};line-height:${px(21.5)};background:var(--aha-soft);color:var(--aha-muted)}
.aha-level[data-level=weak]{background:color-mix(in srgb,var(--aha-bad) 14%,transparent);color:var(--aha-bad)}
.aha-level[data-level=learning]{background:color-mix(in srgb,#e08a1e 16%,transparent);color:#b86b0c}
.aha-level[data-level=proficient]{background:color-mix(in srgb,var(--aha-brand) 14%,transparent);color:var(--aha-brand)}
.aha-level[data-level=mastered]{background:color-mix(in srgb,var(--aha-ok) 16%,transparent);color:var(--aha-ok)}
.aha-before{gap:14px;padding:20px 22px;border-color:color-mix(in srgb,var(--aha-brand) 40%,var(--aha-border))}
.aha-before>p{margin:0}
.aha-shaky{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.aha-shakyRow{display:flex;align-items:center;flex-wrap:wrap;gap:8px 16px;padding:10px 0;border-top:1px solid var(--aha-border)}
.aha-shakyRow:last-child{border-bottom:1px solid var(--aha-border)}
.aha-shakyWhat{flex:1 1 240px;min-width:0;display:flex;flex-direction:column;gap:3px}
.aha-shakyNames{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 10px;overflow-wrap:anywhere}
.aha-shakyNames .aha-level{flex:none}
.aha-resume{max-width:100%;min-width:0}
.aha-resume>span{overflow:hidden;text-overflow:ellipsis}
.aha-nextStep{flex-direction:row;align-items:center;gap:12px;flex-wrap:wrap;border-color:color-mix(in srgb,var(--aha-brand) 40%,var(--aha-border))}
.aha-mistakeBook{border-color:color-mix(in srgb,var(--aha-bad) 30%,var(--aha-border))}
.aha-mistakeList{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.aha-mistakeResolved summary{cursor:pointer;color:var(--aha-muted);font-size:${px(14)}}
.aha-mistakeResolved[open] summary{margin-bottom:6px}
.aha-mistakeResolved .aha-mistakeList{opacity:.75}
.aha-mistakeRow{display:flex;flex-direction:column;gap:4px;min-width:0;padding:10px 0 10px 10px;border-top:1px solid var(--aha-border);border-left:3px solid transparent}
.aha-mistakeRow[data-due=true]{border-left-color:var(--aha-bad)}
.aha-mistakePrompt{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere;font-size:${px(15)};line-height:${px(22)}}
.aha-mistakeAnswer{color:var(--aha-muted);font-size:${px(13.5)};line-height:${px(20)};overflow-wrap:anywhere}
.aha-mistakeMeta{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--aha-muted);font-size:${px(13)};line-height:${px(19.5)}}
.aha-mistakeMeta>span{min-width:0;overflow-wrap:anywhere}
.aha-mistakeWhen[data-due=true]{color:var(--aha-bad);font-weight:600}
.aha-sourceList{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;font-size:${px(14.5)};line-height:${px(21.5)}}
.aha-sourceList a{color:var(--aha-brand);text-decoration:none;overflow-wrap:anywhere}
.aha-sourceList a:hover{text-decoration:underline}
.aha-sourceList p{margin:2px 0 0;font-size:${px(13.5)};line-height:${px(19.5)}}
.aha-sources summary{cursor:pointer;color:var(--aha-muted);font-size:${px(14)}}
.aha-sources[open] summary{margin-bottom:6px}
.aha-planItem{display:flex;align-items:center;gap:8px;min-height:36px;flex-wrap:wrap}
.aha-planTitle{flex:1;min-width:140px}
.aha-planItem[data-checked=true] .aha-planTitle{color:var(--aha-muted);text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--aha-muted) 60%,transparent)}
.aha-check{width:18px;height:18px;margin:0;accent-color:var(--aha-ok);cursor:pointer;flex:0 0 auto}
.aha-check:disabled{cursor:default;opacity:.85}
.aha-pick{flex-wrap:nowrap;align-items:flex-start;cursor:pointer}.aha-pick .aha-check{margin-top:3px}.aha-pick[data-off=true]{color:var(--aha-muted);cursor:default}.aha-pickNote{padding-left:28px}
.aha-ankiFigure{width:420px}
.aha-calExport{padding-top:10px;border-top:1px solid var(--aha-border)}.aha-calExport>.aha-hint{flex:1;min-width:min(200px,100%)}.aha-calExport>.aha-hint[data-stale=true]{color:var(--aha-text)}
.aha-calendar{container-type:inline-size;container-name:calendar}
.aha-calGrid{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.aha-calHead{text-align:center;font-size:${px(13)};color:var(--aha-muted);padding:2px 0}
.aha-calDay{display:flex;flex-direction:column;align-items:stretch;gap:2px;min-height:${px(86)};padding:4px 5px;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface);color:var(--aha-text);font:inherit;text-align:left;cursor:pointer;overflow:hidden}
.aha-calDay:hover{background:var(--aha-hover)}
.aha-calDay[data-past=true]{background:color-mix(in srgb,var(--aha-soft) 55%,var(--aha-surface))}
.aha-calDay[data-today=true]{border-color:var(--aha-brand)}
.aha-calDay[data-selected=true]{outline:2px solid var(--aha-brand);outline-offset:-1px}
.aha-calNum{font-size:${px(13.5)};font-weight:600}
.aha-calDay[data-today=true] .aha-calNum{color:var(--aha-brand)}
.aha-calItem{font-size:${px(12.5)};line-height:${px(17)};padding:0 4px;border-radius:4px;background:color-mix(in srgb,var(--aha-brand) 12%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aha-calItem[data-kind=review]{background:color-mix(in srgb,var(--aha-ok) 14%,transparent)}
.aha-calItem[data-exam]{box-shadow:inset 3px 0 0 color-mix(in srgb,var(--aha-bad) 45%,transparent);padding-left:7px}
.aha-calItem[data-kind=exam]{background:color-mix(in srgb,var(--aha-bad) 16%,transparent)}
.aha-calItem[data-checked=true]{opacity:.55;text-decoration:line-through}
.aha-calMore{font-size:${px(12)};color:var(--aha-muted)}
@container calendar (max-width:560px){.aha-calDay{min-height:54px}.aha-calItem{font-size:0;height:5px;padding:0}.aha-calMore{font-size:${px(10.5)}}}
.aha-workPreview{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border:1px dashed var(--aha-border);border-radius:10px;background:var(--aha-soft);font-size:${px(14.5)}}
.aha-wrongStep{display:flex;flex-direction:column;gap:2px;margin-top:6px;padding:6px 10px;border-left:3px solid var(--aha-bad);border-radius:0 8px 8px 0;background:color-mix(in srgb,var(--aha-bad) 6%,transparent)}
.aha-modelAnswer{display:flex;flex-direction:column;gap:2px;margin-top:6px;padding:6px 10px;border-left:3px solid var(--aha-border);border-radius:0 8px 8px 0}
.aha-feedback{padding:8px 12px;border-radius:10px;background:var(--aha-soft);font-size:${px(14.5)}}
.aha-askBack{display:flex;flex-direction:column;gap:4px;border:1px solid color-mix(in srgb,#e08a1e 45%,transparent);background:color-mix(in srgb,#e08a1e 9%,var(--aha-surface))}
.aha-feedback[data-ok=true]{background:color-mix(in srgb,var(--aha-ok) 12%,var(--aha-surface))}
.aha-feedback[data-ok=false]{background:color-mix(in srgb,var(--aha-bad) 10%,var(--aha-surface))}
/* "Something wrong with this question?", the teacher's check of it, and a question it fixed. */
.aha-itemFlag{display:block;margin:6px 0 0 auto;padding:0 10px;border:1px solid var(--aha-border);border-radius:999px;background:var(--aha-surface);color:var(--aha-muted);font:inherit;font-size:${px(13.5)};line-height:${px(25.5)};white-space:nowrap;cursor:pointer}
.aha-itemFlag:hover{color:var(--aha-text);border-color:var(--aha-muted)}
/* An answer given by mistake, taken back: on its question, above the next one, and for flashcards. */
.aha-takenBack{display:flex;flex-direction:column;gap:2px}
.aha-slip{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}
.aha-slip .aha-itemFlag,.aha-cardUndo{margin:0}
.aha-itemFlag:disabled{opacity:.55;cursor:default}
/* 「讲这题」 beside it: stronger when the answer was not right. */
.aha-feedbackActions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-top:6px}
.aha-feedbackActions .aha-itemFlag{margin:0;max-width:100%;border-radius:13px;white-space:normal}
.aha-explainFlag[data-strong=true]{border-color:var(--aha-primary-bg);background:var(--aha-primary-bg);color:var(--aha-primary-fg)}
.aha-explainFlag[data-strong=true]:hover{color:var(--aha-primary-fg);border-color:var(--aha-primary-bg);opacity:.88}
.aha-mistakeActs{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px 6px;margin-left:auto}.aha-mistakeActs>.aha-itemFlag{margin:0;line-height:${px(22)}}
/* The board of 「讲这题」, over the page it was opened from. */
.aha-explainBack{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.35)}
.aha-explainBack[data-front=true]{z-index:1150}
.aha-explain{display:flex;flex-direction:column;gap:10px;width:min(1240px,100%);height:min(900px,100%);padding:12px 14px 14px;border-radius:16px;border:1px solid var(--aha-border);background:var(--aha-bg);box-shadow:0 18px 50px rgba(0,0,0,.25);outline:none}
.aha-explainBar{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px}
.aha-explainName{font-size:${px(15)}}
.aha-explainSaved{flex:1 1 200px;min-width:0}
.aha-explainBar .aha-btn{margin-left:auto}
.aha-explainBody{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
@container aha (max-width:640px){.aha-explainBack{padding:0}.aha-explain{height:100%;border-radius:0;border:0;padding:10px 12px}}
.aha-challengeBox.aha-itemChallenge{align-self:stretch;width:auto}
.aha-itemCheck{display:flex;flex-direction:column;gap:4px;padding:8px 12px;border:1px solid var(--aha-border);border-left:3px solid var(--aha-brand);border-radius:0 10px 10px 0;background:var(--aha-surface);font-size:${px(14.5)}}
.aha-itemCheck[data-verdict=wrong],.aha-itemCheck[data-verdict=unclear],.aha-itemCheck[data-verdict=misgraded]{border-left-color:var(--aha-ok)}
.aha-itemFixed{display:inline-block;padding:0 8px;border:1.5px solid var(--aha-bad);border-radius:999px;background:var(--aha-surface);color:var(--aha-bad);font-size:${px(13)};line-height:${px(19.5)};white-space:nowrap;transform:rotate(-2deg);cursor:help}
.aha-itemNotice{display:flex;align-items:center;gap:6px;padding:6px 6px 6px 12px;border:1px solid var(--aha-border);border-radius:10px;background:var(--aha-soft);font-size:${px(14)};line-height:${px(20.5)}}
.aha-itemNoticeText{flex:1;min-width:0;overflow-wrap:anywhere}

/* ── the board ─────────────────────────────────────────────────────────── */
.aha-board{--desk:#ecebe4;--ink:#23262f;--ink-soft:#4a4f5c;--head:#1f4fb8;--marker:rgba(255,214,79,.62);--accent:#d64545;--accent2:#2f9e6e;--paper:#fdfcf8;--grid:rgba(40,50,80,.05);--note:#fff7da;--note-line:#e9c45a;--pencil:#c98a2c;
  position:relative;flex:1 1 auto;min-height:0;container-type:inline-size;container-name:board;background:var(--paper);background-image:radial-gradient(var(--grid) 1px,transparent 1.2px);background-size:22px 22px;color:var(--ink);font-family:${BOARD_FONT};overflow:hidden}
.aha-board[data-script=vi]{font-family:${BOARD_FONT_VI}}
.aha-board[data-font=standard]{font-family:inherit}
.aha-board[data-theme=dark]{--desk:#141a17;--ink:#ecebe4;--ink-soft:#c9c8bf;--head:#9cc2ff;--marker:rgba(214,178,58,.45);--accent:#ff8a80;--accent2:#7fd6a8;--paper:#1d2622;--grid:rgba(255,255,255,.05);--note:#2a3530;--note-line:#8f7a2f;--pencil:#e7c27a}
.aha-boardScroll{position:absolute;inset:0;overflow:auto;padding:22px 30px 40px}
.aha-boardTitle{font-size:28px;line-height:38px;color:var(--head);margin:0 0 14px;font-weight:700}
.aha-boardTitle span{background:linear-gradient(transparent 62%,var(--marker) 62%,var(--marker) 92%,transparent 92%)}
.aha-cols{display:grid;grid-template-columns:1fr 1fr;gap:34px;align-items:start}
.aha-colBody{display:flex;flex-direction:column;gap:12px;min-width:0}
.aha-op{position:relative;isolation:isolate;min-width:0;font-size:19px;line-height:30px}
/* Text hugs its own width so the highlighter covers the words, not the column. */
.aha-op:is([data-t=p],[data-t=h],[data-t=list]){align-self:flex-start;max-width:100%}
.aha-op[data-now=true]::after{content:'';position:absolute;inset:-2px -6px;border-radius:9px;background:var(--marker);opacity:.42;z-index:-1;pointer-events:none;animation:aha-sweep .55s ease-out both}
.aha-op[data-now=true]:not([data-t=p],[data-t=h],[data-t=list])::after{background:transparent;box-shadow:0 0 0 3px var(--marker);opacity:1}
@keyframes aha-sweep{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0 0 0 0)}}
@media (prefers-reduced-motion:reduce){.aha-op[data-now=true]::after{animation:none}}
.aha-op-h{font-size:23px;line-height:32px;color:var(--head);font-weight:700}
.aha-op-h span{background:linear-gradient(transparent 60%,var(--marker) 60%,var(--marker) 92%,transparent 92%)}
.aha-op-p,.aha-op-note,.aha-op-h,.aha-boardTitle{white-space:pre-line}
.aha-op-p strong{font-weight:700}
.aha-op mark{background:var(--marker);color:inherit;border-radius:3px;padding:0 2px}
.aha-op-math{display:flex;justify-content:safe center;font-size:1.06em;overflow-x:auto;overflow-y:hidden;font-family:inherit}
.aha-op-math .katex{font-size:1.15em}
/* Too long for one line even at 70 %: break after =, + and → as inline math does (board/fit.js). */
.aha-op-math[data-fit=wrap] .katex-display>.katex{white-space:normal}
/* An equation number follows its formula instead of covering the formula's end. */
.aha-op-math .katex-display>.katex>.katex-html>.katex-tag{position:static;display:inline-block;margin-left:1em}
.aha-op-list{margin:0;padding-left:1.3em}.aha-op-list li{margin:2px 0}
.aha-op-note{border:2px solid var(--note-line);background:var(--note);border-radius:12px;padding:8px 12px}
.aha-op-note[data-tone=warn]{--note-line:var(--accent)}.aha-op-note[data-tone=tip]{--note-line:var(--accent2)}
.aha-op-figure{display:flex;flex-direction:column;align-items:center;gap:4px;width:100%}
.aha-op-figure>div{width:100%;display:flex;justify-content:center}
.aha-op-figure svg{width:100%;max-width:560px;height:auto;max-height:380px;overflow:visible}
.aha-figCaption{font-size:15px;color:var(--ink-soft)}
.aha-op-missing{display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;box-sizing:border-box;padding:16px 14px;border:2px dashed color-mix(in srgb,var(--ink-soft) 55%,transparent);border-radius:12px;text-align:center;color:var(--ink-soft)}
.aha-op-missingHead{display:flex;align-items:center;justify-content:center;gap:8px;font-size:15px;font-weight:600}
.aha-op-missing[data-redraw=true]{border-color:color-mix(in srgb,var(--head) 45%,transparent)}
.aha-op-missing[data-redraw=true] .aha-op-missingHead{color:var(--head)}
.aha-op-missingFormula{max-width:100%;font:12.5px/18px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--ink);opacity:.8;white-space:pre-wrap;overflow-wrap:anywhere}
.aha-plot{display:flex;flex-direction:column;align-items:center;gap:6px;width:100%}
.aha-plotSliders{display:grid;gap:4px;width:min(100%,520px);transition:opacity .3s}
.aha-plotSliders[data-written=false]{opacity:0;pointer-events:none}
.aha-plotSlider{display:grid;grid-template-columns:minmax(56px,auto) 1fr 3.4em;align-items:center;gap:10px;font-size:15px;line-height:22px;color:var(--ink);cursor:pointer}
.aha-plotSlider input{width:100%;margin:0;accent-color:var(--head);cursor:pointer}
.aha-plotValue{font-variant-numeric:tabular-nums;color:var(--ink-soft);text-align:right;white-space:nowrap}
.aha-board[data-theme=dark] .aha-op-figure svg [stroke="#2b2b2b"],.aha-board[data-theme=dark] .aha-op-figure svg [stroke="#23262f"]{stroke:#ecebe4}
.aha-board[data-theme=dark] .aha-op-figure svg [fill="#2b2b2b"],.aha-board[data-theme=dark] .aha-op-figure svg text:not([fill]){fill:#ecebe4}
.aha-op-table{border-collapse:collapse;font-size:16px;line-height:24px}
.aha-op-table th,.aha-op-table td{border:1.6px solid var(--ink-soft);padding:3px 10px;text-align:left}
.aha-op-table th{color:var(--head)}
.aha-op-code{margin:0;padding:10px 12px;border-radius:10px;background:rgba(0,0,0,.05);font:13.5px/20px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre;overflow:auto;color:var(--ink)}
.aha-board[data-theme=dark] .aha-op-code{background:rgba(255,255,255,.06)}
.aha-op-anim{width:100%;border:0;border-radius:10px;background:transparent}
.aha-op[data-aside=true]{padding-left:10px;border-left:3px dashed var(--accent2)}
/* An op the teacher corrected after the learner challenged it. */
.aha-fixed{position:absolute;top:-11px;right:-6px;z-index:2;padding:0 7px;border:1.5px solid var(--accent);border-radius:999px;background:var(--paper);color:var(--accent);font-size:12px;line-height:18px;white-space:nowrap;transform:rotate(-3deg);cursor:help}
.aha-markRing{position:absolute;inset:-6px -10px;border:2.4px solid var(--accent);border-radius:40% 45% 42% 48%;pointer-events:none;opacity:.85}
.aha-markLine{position:absolute;left:0;right:0;bottom:-2px;height:3px;background:var(--accent);border-radius:3px;pointer-events:none}
.aha-markBox{position:absolute;inset:-4px -6px;border:2.4px solid var(--accent);border-radius:6px;pointer-events:none}
.aha-pencil{position:absolute;width:26px;height:26px;pointer-events:none;transform:translate(-3px,-22px) rotate(8deg);transition:left .06s linear,top .06s linear;z-index:3;filter:drop-shadow(0 2px 2px rgba(0,0,0,.2))}
.aha-pencil[data-glide=false]{transition:none}
.aha-pager{position:absolute;right:12px;top:10px;display:flex;gap:6px;z-index:4}
.aha-pager button{width:26px;height:26px;border-radius:7px;border:1px solid var(--ink-soft);background:var(--paper);color:var(--ink);cursor:pointer;font-size:12px}
.aha-pager button[data-active=true]{background:var(--ink);color:var(--paper)}
.aha-prep{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(440px,calc(100% - 28px));display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:14px;background:var(--aha-surface);border:1px solid var(--aha-border);box-shadow:0 14px 40px rgba(0,0,0,.18);color:var(--aha-text);z-index:4}
.aha-prepStages{display:flex;gap:6px;margin:0;padding:0;list-style:none;counter-reset:prep}
.aha-prepStages li{counter-increment:prep;display:flex;align-items:center;gap:6px;flex:1;padding:4px 10px;border-radius:999px;background:var(--aha-soft);color:var(--aha-muted);font-size:${px(13.5)}}
.aha-prepStages li::before{content:counter(prep);display:inline-grid;place-items:center;width:${px(18)};height:${px(18)};border-radius:50%;background:var(--aha-border);color:var(--aha-surface);font-size:${px(12)};font-weight:600}
.aha-prepStages li[data-state=now]{background:color-mix(in srgb,var(--aha-brand) 14%,transparent);color:var(--aha-text);font-weight:600}
.aha-prepStages li[data-state=now]::before{background:var(--aha-brand)}
.aha-prepStages li[data-state=done]{color:var(--aha-text)}
.aha-prepStages li[data-state=done]::before{content:'✓';background:var(--aha-ok)}
.aha-prepNow{font-size:${px(15)};line-height:${px(23.5)}}
.aha-prepHint{font-size:${px(16)}}
.aha-prepHint[data-hand=true]{font-family:${BOARD_FONT};font-size:${px(17)}}
.aha-buffering{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:max-content;max-width:calc(100% - 28px);display:flex;align-items:center;gap:10px;padding:10px 16px;border-radius:12px;background:var(--aha-surface);border:1px solid var(--aha-border);color:var(--aha-text);font-family:inherit;z-index:4}
@container board (max-width:640px){.aha-cols{grid-template-columns:1fr}.aha-boardScroll{padding:16px}.aha-frame{padding:16px}}
/* The canvas view: every page as a frame on a desk that pans and zooms. */
.aha-board[data-view=canvas]{background:var(--desk);background-image:none}
.aha-canvas{position:absolute;inset:0;overflow:clip;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none}
.aha-canvas[data-panning=true]{cursor:grabbing}
/* Pressed on words, the mouse selects them; anywhere else it drags the canvas (overflow:clip above: a selection dragged past the edge must not scroll it). */
.aha-canvas :is(.aha-op,.aha-boardTitle){user-select:text;-webkit-user-select:text}
.aha-canvas :is(svg,.aha-plotSliders,.aha-fixed){user-select:none;-webkit-user-select:none}
.aha-canvas :is(.aha-boardTitle,.aha-op-h,.aha-op-p,.aha-op-list,.aha-op-note,.aha-op-table,.aha-figCaption) :is(span,strong,mark),.aha-canvas :is(.aha-op-code,.katex-html){cursor:text}
.aha-canvas[data-panning=true] *{cursor:inherit}
/* A selection dragged out of the board does not run on into the buttons. */
.aha-canvasBar,.aha-pager,.aha-controls{user-select:none;-webkit-user-select:none}
.aha-canvasWorld{position:absolute;left:0;top:0;transform-origin:0 0;display:flex;flex-direction:column;gap:28px;will-change:transform}
.aha-frame{position:relative;padding:22px 30px 40px;border-radius:14px;background:var(--paper);background-image:radial-gradient(var(--grid) 1px,transparent 1.2px);background-size:22px 22px;border:1px solid color-mix(in srgb,var(--ink) 9%,transparent);box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 28px rgba(0,0,0,.07)}
.aha-board[data-theme=dark] .aha-frame{box-shadow:0 1px 2px rgba(0,0,0,.4),0 10px 28px rgba(0,0,0,.35)}
.aha-canvasBar{position:absolute;right:12px;top:10px;display:flex;gap:4px;align-items:center;z-index:4;font-family:system-ui,sans-serif}
.aha-canvasBar button{min-width:28px;height:28px;padding:0 8px;border-radius:7px;border:1px solid color-mix(in srgb,var(--ink-soft) 60%,transparent);background:var(--paper);color:var(--ink);cursor:pointer;font:inherit;font-size:12.5px;line-height:1}
.aha-canvasBar button:hover{border-color:var(--ink-soft)}
.aha-canvasZoom{font-variant-numeric:tabular-nums;min-width:52px}
.aha-canvasBar .aha-canvasFollow{background:var(--head);border-color:var(--head);color:var(--paper);font-weight:600;padding:0 12px}

/* Board pages laid out off screen for PDF and PNG exports (capture.js). */
.aha-exportPages{position:fixed;left:-40000px;top:0;display:flex;flex-direction:column;align-items:flex-start;gap:24px;pointer-events:none}
.aha-board.aha-exportPage{flex:none;width:1200px;min-height:675px;padding:40px 56px 24px;display:flex;flex-direction:column;overflow:visible;box-sizing:border-box}
.aha-exportPage>.aha-cols{flex:1 0 auto}
.aha-exportPage .aha-op-math{overflow:visible}
.aha-exportPage .aha-op-code{white-space:pre-wrap;overflow-wrap:anywhere;overflow:visible}
.aha-exportFoot{display:flex;justify-content:space-between;gap:24px;margin-top:22px;font-size:13px;line-height:18px;color:var(--ink-soft);opacity:.75}

/* ── cheat sheet and print ─────────────────────────────────────────────── */
.aha-sheet{column-gap:18px;font-size:var(--sheet-size,12px);line-height:1.45}
.aha-sheetSection{break-inside:avoid;margin:0 0 10px;padding:8px 10px;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface)}
.aha-sheetSection h4{font-size:1.12em;margin:0 0 4px}
.aha-sheetItem{margin:3px 0}
.aha-sheetItem b{font-weight:650}
.aha-sheet[data-highlight=true] .aha-sheetItem[data-kind=formula],.aha-sheet[data-highlight=true] .aha-sheetItem[data-kind=definition]{background:color-mix(in srgb,#ffd64f 26%,transparent);border-radius:4px;padding:0 3px}
.aha-sheet[data-highlight=true] .aha-sheetItem[data-kind=pitfall]{color:var(--aha-bad)}
.aha-cite{color:var(--aha-muted);font-size:.85em;margin-left:4px}
.aha-cite[title]{cursor:help}
/* Printing shows only the printable part: everything else is taken out, and
   the boxes around it stop scrolling and clipping, so it flows across pages. */
@media print{body *:not(:has(.aha-printable)):not(.aha-printable):not(.aha-printable *){display:none!important}*:has(.aha-printable){display:block!important;position:static!important;overflow:visible!important;height:auto!important;min-height:0!important;max-height:none!important;width:auto!important;max-width:none!important;transform:none!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:#fff!important}.aha-printable{position:static!important;width:auto!important;padding:0 6mm}.aha-noprint{display:none!important}.aha-sheetSection{border-color:#999;background:#fff}}

/* ── flashcards ────────────────────────────────────────────────────────── */
.aha-flash{perspective:1200px;cursor:pointer}
/* Both faces share one grid cell, so the card is as tall as its longer side. */
.aha-flashInner{display:grid;min-height:${px(240)};transition:transform .5s;transform-style:preserve-3d}
.aha-flash[data-flipped=true] .aha-flashInner{transform:rotateY(180deg)}
.aha-flashFace{grid-area:1/1;min-width:0;backface-visibility:hidden;display:flex;align-items:center;justify-content:center;text-align:center;padding:26px;border:1px solid var(--aha-border);border-radius:16px;background:var(--aha-surface);font-size:${px(22)};line-height:1.5}
.aha-flashBack{transform:rotateY(180deg)}
/* ── exam prep (备考) and mock papers ── */
.aha-calItem[data-kind=mock]{background:color-mix(in srgb,var(--aha-brand) 16%,transparent)}
.aha-tag[data-exam]{background:color-mix(in srgb,var(--aha-bad) 12%,transparent);color:var(--aha-text)}
.aha-tag[data-kind=mock]{background:color-mix(in srgb,var(--aha-brand) 14%,transparent);color:var(--aha-text)}
.aha-examRow{gap:8px}
.aha-examCard{border-color:color-mix(in srgb,var(--aha-bad) 35%,var(--aha-border))}
.aha-guessed{background:color-mix(in srgb,#d98a00 18%,transparent);color:var(--aha-text);cursor:help}
.aha-structTable{display:flex;flex-direction:column;gap:6px;container-type:inline-size;container-name:structure}
.aha-structRow{display:grid;grid-template-columns:minmax(110px,1.2fr) minmax(120px,1fr) minmax(70px,.7fr) minmax(90px,.8fr) minmax(64px,.6fr) auto;gap:8px;align-items:center}
.aha-structRow>span{min-width:0}
.aha-structRow .aha-input,.aha-structRow .aha-select{width:100%;min-width:0}
.aha-structHead{font-size:${px(13)};color:var(--aha-muted)}
.aha-structRow[data-unwritten=true]{opacity:.75}
.aha-numInput{width:${px(64)};flex:0 0 auto}
.aha-structRow .aha-numInput{width:${px(58)}}
.aha-pointsInput{font-variant-numeric:tabular-nums}
@container structure (max-width:620px){.aha-structRow{grid-template-columns:1fr 1fr;padding:8px 0;border-bottom:1px solid var(--aha-border)}.aha-structHead{display:none}.aha-structRow>[data-label]::before{content:attr(data-label);display:block;flex-basis:100%;margin-bottom:2px;font-size:${px(12)};color:var(--aha-muted)}.aha-structRow>.aha-row[data-label]{flex-wrap:wrap!important}}
.aha-labelLine{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.aha-examSettings{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.aha-topic{gap:2px;padding-left:2px}
.aha-topic .aha-btn{padding:0 4px;min-height:0}
.aha-topic[data-weight="3"]{background:color-mix(in srgb,var(--aha-brand) 18%,transparent);color:var(--aha-text)}
.aha-diffList{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:2px}
.aha-paperRow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:6px 0;border-bottom:1px solid var(--aha-border)}
.aha-paperRow:last-of-type{border-bottom:0}
.aha-examMistake{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid var(--aha-border)}
.aha-examMistake .aha-mistakePrompt{flex:1;min-width:0;-webkit-line-clamp:2}
.aha-ellipsis{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.aha-modeChoice{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
.aha-modeChoice .aha-option{text-align:left;gap:4px}
.aha-paperPage{max-width:1180px;gap:12px}
.aha-paperBar{position:sticky;top:0;z-index:15;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);box-shadow:0 6px 18px -14px rgba(0,0,0,.35)}
.aha-clock{font-size:${px(24)};font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.aha-clock[data-low=true]{color:#d98a00}
.aha-clock[data-up=true]{color:var(--aha-bad);font-size:${px(18)}}
.aha-paperBody{display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:16px;align-items:start}
.aha-paperMain{display:flex;flex-direction:column;gap:16px;min-width:0}
.aha-answerSheet{position:sticky;top:76px;display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);max-height:calc(100vh - 120px);overflow:auto}
.aha-sheetGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(38px,1fr));gap:6px}
.aha-sheetCell{min-height:32px;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface);color:var(--aha-text);font-variant-numeric:tabular-nums;cursor:pointer;position:relative;font-size:${px(13)}}
.aha-sheetCell[data-answered=true]{background:color-mix(in srgb,var(--aha-brand) 22%,var(--aha-surface));border-color:color-mix(in srgb,var(--aha-brand) 50%,var(--aha-border))}
.aha-sheetCell[data-flagged=true]::after{content:'⚑';position:absolute;top:-6px;right:-3px;font-size:${px(11)};color:#d98a00}
.aha-sheetToggle{display:none}
@container aha (max-width:900px){.aha-paperBody{grid-template-columns:minmax(0,1fr)}.aha-answerSheet{display:none;position:fixed;left:12px;right:12px;bottom:12px;top:auto;z-index:30;max-height:50vh;box-shadow:0 10px 30px -10px rgba(0,0,0,.4)}.aha-answerSheet[data-open=true]{display:flex}.aha-sheetToggle{display:inline-flex}}
.aha-paperSection{display:flex;flex-direction:column;gap:12px}
.aha-paperSection h3{margin:6px 0 0;font-size:${px(17)};display:flex;flex-wrap:wrap;align-items:baseline;gap:6px}
.aha-paperSection h3 small{font-size:${px(13)};font-weight:400;color:var(--aha-muted)}
.aha-paperSection[data-unwritten=true]{opacity:.7}
.aha-passage{display:flex;flex-direction:column;gap:12px;padding:12px 14px;border-left:3px solid color-mix(in srgb,var(--aha-brand) 45%,var(--aha-border));background:color-mix(in srgb,var(--aha-soft) 50%,transparent);border-radius:0 var(--aha-radius) var(--aha-radius) 0}
.aha-passageText{line-height:1.75}
.aha-paperQuestion{display:flex;flex-direction:column;gap:10px;padding:14px 16px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);position:relative;scroll-margin-top:90px}
.aha-paperQuestion[data-compact=true]{padding:10px 14px;gap:8px}
.aha-questionHead{align-items:flex-start;flex-wrap:nowrap;gap:8px}
.aha-questionNumber{flex:0 0 auto;font-variant-numeric:tabular-nums}
.aha-questionPrompt{flex:1;min-width:0}
.aha-flag{flex:0 0 auto;color:var(--aha-muted)}
.aha-flag[data-active=true]{color:#d98a00}
.aha-letterRow{flex-wrap:wrap}
.aha-letter{min-width:44px;min-height:36px;border:1px solid var(--aha-border);border-radius:8px;background:var(--aha-surface);color:var(--aha-text);font-weight:600;cursor:pointer}
.aha-letter[data-active=true]{background:var(--aha-primary-bg);color:var(--aha-primary-fg);border-color:var(--aha-primary-bg)}
.aha-paperPaused,.aha-paperWriting{align-items:flex-start;padding:28px 24px}
.aha-reportHead{align-items:flex-start}
.aha-score{display:flex;align-items:baseline;gap:6px}
.aha-score b{font-size:${px(44)};line-height:1;font-variant-numeric:tabular-nums}
.aha-score span{font-size:${px(18)};color:var(--aha-muted)}
.aha-reportBar{display:grid;grid-template-columns:minmax(90px,180px) 1fr auto;gap:10px;align-items:center}
.aha-barTrack{height:8px;border-radius:999px;background:var(--aha-soft);overflow:hidden}
.aha-barFill{display:block;height:100%;border-radius:999px;background:var(--aha-brand)}
.aha-reviewQuestion{border-left-width:4px}
.aha-reviewQuestion .aha-btn{white-space:normal}
.aha-reviewQuestion[data-state=right]{border-left-color:var(--aha-ok)}
.aha-reviewQuestion[data-state=partial]{border-left-color:#d98a00}
.aha-reviewQuestion[data-state=wrong]{border-left-color:var(--aha-bad)}
.aha-reviewQuestion[data-state=pending]{border-left-color:var(--aha-muted)}
.aha-pointsTag[data-state=right]{background:color-mix(in srgb,var(--aha-ok) 18%,transparent);color:var(--aha-text)}
.aha-pointsTag[data-state=wrong]{background:color-mix(in srgb,var(--aha-bad) 16%,transparent);color:var(--aha-text)}
.aha-pointsTag[data-state=partial]{background:color-mix(in srgb,#d98a00 18%,transparent);color:var(--aha-text)}
.aha-reviewAnswer{display:flex;flex-direction:column;gap:2px}
.aha-scoring{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;counter-reset:scoring}
.aha-scoring li{display:flex;align-items:baseline;gap:8px;counter-increment:scoring}
.aha-scoring li::before{content:counter(scoring) '.';color:var(--aha-muted);font-variant-numeric:tabular-nums}
.aha-scoring li>.aha-markdown{flex:1;min-width:0}
.aha-scoring li>span:last-child{white-space:nowrap}
.aha-card[data-warn=true]{border-color:color-mix(in srgb,#d98a00 50%,var(--aha-border))}
.aha-regrade{padding:8px 0;border-bottom:1px solid var(--aha-border)}
.aha-printPaper{display:flex;flex-direction:column;gap:14px}
.aha-printHeader{text-align:center;display:flex;flex-direction:column;gap:4px;padding-bottom:10px;border-bottom:2px solid currentColor}
.aha-printHeader h2{margin:0;font-size:${px(22)}}
.aha-printHeader p{margin:0}
.aha-printBoxes{display:flex;justify-content:center;gap:48px;margin-top:8px}
.aha-printBoxes span{min-width:160px;text-align:left;border-bottom:1px solid currentColor;padding-bottom:2px}
.aha-printQuestion{display:flex;flex-direction:column;gap:8px;break-inside:avoid;page-break-inside:avoid}
.aha-printPoints{flex:0 0 auto;color:var(--aha-muted);font-size:${px(13)}}
.aha-printOptions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 16px;padding-left:22px}
.aha-printOption{display:flex;align-items:baseline;gap:4px;min-width:0}
.aha-optionBank{margin:0;padding:10px 12px;list-style:none;display:flex;flex-direction:column;gap:4px;border:1px dashed var(--aha-border);border-radius:var(--aha-radius)}
.aha-optionBank li{display:flex;align-items:baseline;gap:6px}
.aha-printGap{flex-direction:row;align-items:baseline;gap:8px}
.aha-printGap .aha-printBlank{flex:0 0 120px;width:auto;padding-left:0}
.aha-printQuestion .aha-itemFigure{width:min(100%,300px)}
.aha-printOptions[data-short=true]{grid-template-columns:repeat(4,minmax(0,1fr))}
.aha-printBlank{padding-left:22px;border-bottom:1px solid currentColor;width:60%;min-height:1.6em}
.aha-printLines{margin-left:22px;background-image:repeating-linear-gradient(to bottom,transparent 0,transparent calc(9mm - 1px),color-mix(in srgb,currentColor 35%,transparent) calc(9mm - 1px),color-mix(in srgb,currentColor 35%,transparent) 9mm)}
.aha-keyLine{gap:4px}
.aha-keyNote{color:var(--aha-muted);font-size:${px(13)}}
@media print{.aha-printPaper{font-size:12.5px;line-height:1.6;color:#111}.aha-printPaper .aha-paperSection h3{font-size:15px}.aha-printPaper .aha-passage{background:none;border-left:2px solid #999}.aha-printLines{background-image:repeating-linear-gradient(to bottom,transparent 0,transparent calc(9mm - 1px),#bbb calc(9mm - 1px),#bbb 9mm)}}
/* 从卷子学: a paper to learn from (screens/TestPaper.jsx) and the questions on it. */
.aha-tag[data-tone=bad]{background:color-mix(in srgb,var(--aha-bad) 14%,transparent);color:var(--aha-bad)}
.aha-link{padding:0;border:0;background:none;color:inherit;cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px;text-align:left}
.aha-link:hover{text-decoration-style:solid}
.aha-tpDrop{position:relative;width:100%;display:flex;flex-direction:column;align-items:center;gap:14px;padding:26px 22px;border:1.5px dashed var(--aha-border);border-radius:16px;background:var(--aha-surface);text-align:center}
.aha-tpDrop>span{max-width:52em}
.aha-tpDrop[data-compact=true]{padding:14px 16px;gap:10px;border-radius:12px}
.aha-tpDrop[data-over=true]{border-color:var(--aha-brand);background:color-mix(in srgb,var(--aha-brand) 6%,var(--aha-surface))}
.aha-pageNumber{width:6em}
.aha-testPaper{max-width:920px}
.aha-tpNext{border-color:color-mix(in srgb,var(--aha-brand) 40%,var(--aha-border))}
.aha-tpWays{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:8px}
.aha-tpWays .aha-option[data-first=true]{border-color:var(--aha-brand)}
.aha-tpSection{display:flex;flex-direction:column;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface);overflow:clip}
.aha-tpSectionHead{display:flex;flex-direction:column;gap:2px;padding:9px 14px;background:var(--aha-soft)}
.aha-tpQuestion+.aha-tpQuestion,.aha-tpSectionHead+.aha-tpQuestion{border-top:1px solid var(--aha-border)}
.aha-tpRow{display:flex;align-items:center;gap:10px;padding-right:12px}
.aha-tpHead{flex:1;min-width:0;display:flex;align-items:flex-start;gap:10px;padding:10px 0 10px 14px;border:0;background:none;color:inherit;text-align:left;cursor:pointer}
.aha-tpRow:hover{background:var(--aha-hover)}
.aha-tpNumber{flex:none;min-width:1.9em;font-variant-numeric:tabular-nums}
.aha-tpWords{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}
.aha-tpQuestion:not([data-open]) .aha-tpWords>:first-child{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}
.aha-tpQuestion[data-open] .aha-tpWords>:first-child{display:none}
.aha-tpState{flex:none}
.aha-tpMark{flex:none;display:inline-flex;border:1px solid var(--aha-border);border-radius:999px;overflow:hidden}
.aha-tpMark button{padding:3px 11px;border:0;background:transparent;color:var(--aha-muted);cursor:pointer;font-size:${px(13.5)};white-space:nowrap}
.aha-tpMark button+button{border-left:1px solid var(--aha-border)}
.aha-tpMark button[data-active=true]{background:color-mix(in srgb,var(--aha-brand) 14%,transparent);color:var(--aha-brand);font-weight:600}
.aha-tpOpen{display:flex;flex-direction:column;gap:10px;padding:2px 14px 14px calc(24px + 1.9em)}
.aha-tpOptions{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.aha-options .aha-markdown p,.aha-tpOptions .aha-markdown p{padding-right:3px}
.aha-tpOptions li{display:flex;gap:8px}
.aha-tpPassage{padding:8px 12px;border-radius:10px;background:var(--aha-soft)}
.aha-tpPassage summary{cursor:pointer;font-weight:600}
.aha-tpAnswer{display:flex;flex-direction:column;gap:6px}
.aha-tpKey{font-weight:600}
.aha-tpIdea{display:flex;flex-direction:column;gap:7px;padding:11px 14px;border:1px solid var(--aha-border);border-radius:var(--aha-radius);background:var(--aha-surface)}
.aha-tpChip{padding:3px 5px 3px 11px}
.aha-tpFields{gap:10px}
.aha-tpFields label{display:flex;flex-direction:column;gap:4px;flex:1 1 110px}
.aha-tpOutcomes{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:5px}
.aha-tpOutcomes li{padding-left:12px;border-left:3px solid var(--aha-border)}
.aha-tpOutcomes li[data-outcome=variant]{border-color:var(--aha-ok)}
.aha-tpOutcomes li[data-outcome=wrong]{border-color:var(--aha-bad)}
/* A stretch of a page as it is printed: always on paper, in the dark theme too. */
.aha-scans{display:flex;flex-direction:column;gap:6px;width:min(100%,560px);overflow-x:auto}
.aha-scan{display:block;position:relative;width:100%;padding:0;border:1px solid var(--aha-border);border-radius:10px;background:#fff;overflow:hidden;cursor:zoom-in}
.aha-scan img{display:block;max-width:none;transform-origin:0 0}
.aha-tpSheets{gap:14px;overflow-x:auto}
/* The pages are long: their name and the way out stay in sight. */
.aha-modal:has(>.aha-tpSheets)>.aha-spread:first-child{position:sticky;top:-18px;z-index:2;margin:-18px -20px 0;padding:14px 20px 8px;background:var(--aha-surface)}
.aha-tpSheet{margin:0;display:flex;flex-direction:column;gap:4px;align-items:center;min-width:600px}
.aha-tpSheet>div{position:relative;width:100%;background:#fff;border:1px solid var(--aha-border)}
.aha-tpSheet img{display:block;width:100%;height:auto}
.aha-tpSheetMark{position:absolute;border:2px solid var(--aha-brand);border-radius:6px;background:color-mix(in srgb,var(--aha-brand) 10%,transparent);pointer-events:none;scroll-margin-top:60px}
@container aha (max-width:640px){.aha-tpRow{flex-wrap:wrap;gap:0 10px;padding:0 12px 9px 0}.aha-tpHead{flex:1 0 100%;padding-bottom:4px}.aha-tpRow>.aha-tpState,.aha-tpRow>.aha-tpMark{margin-left:calc(24px + 1.9em)}.aha-tpOpen{padding-left:14px}}
`

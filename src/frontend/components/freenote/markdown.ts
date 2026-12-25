// FreeNote markdown pipeline — zero-dependency pure functions, testable without a DOM.
// `parseInlineMarkdown` escapes HTML because FreeShow renders text items with `{@html}`.
// `renderMarkdown` produces escaped HTML for `.html` export.

import type { Item, Line, Show } from "../../../types/Show"
import type { FreeNoteTemplate } from "./freeNote"

const HTML_ESCAPE_MAP: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
}

export function escapeHtml(value: string): string {
    return String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char])
}

// Allow only safe font family names (strips CSS/HTML injection characters).
// Normalizes double quotes to single quotes so output is safe inside style="...".
export function sanitizeFontFamily(raw: string): string {
    const trimmed = raw.trim()
    if (!trimmed) return ""
    const unquoted = trimmed.replace(/^['"]|['"]$/g, "").trim()
    if (!unquoted || !/^[a-zA-Z0-9\s_-]+(?:\s*,\s*[a-zA-Z0-9\s_-]+)*$/.test(unquoted)) return ""
    const hadQuotes = (trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))
    return hadQuotes || unquoted.includes(" ") ? `'${unquoted}'` : unquoted
}

export function extractFirstHeading(src: string): string {
    if (!src?.trim()) return ""
    for (const line of src.split("\n")) {
        const match = line.trim().match(/^#\s+(.+)$/)
        if (match) return match[1].trim()
    }
    return ""
}

// Split markdown source into one block per slide (`---` on its own line)
export function splitBlocks(src: string): string[] {
    if (typeof src !== "string") return []
    return src
        .split(/^---+$/gm)
        .map((block) => block.trim())
        .filter((block) => block.length > 0)
}

const DEFAULT_ITEM_STYLE = "top:88px;left:50px;height:904px;width:1820px;"
const HEADING_SIZES: Record<number, string> = { 1: "180px", 2: "140px", 3: "120px", 4: "105px", 5: "92px", 6: "84px" }
const V_ALIGN_CSS: Record<string, string> = { top: "align-items:flex-start;", center: "", bottom: "align-items:flex-end;" }
const H_POS_CSS: Record<string, string> = { left: "text-align:left;", center: "text-align:center;", right: "text-align:right;" }

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\*[^*\n]+\*|\[size:\d+\][^[\n]+\[\/size\]|\[font\s*:?\s*(?:'[^'\n]+'|"[^"\n]+"|[^\[\]\n]+)\][^[\n]+\[\/font\])/g

// Convert inline markdown into HTML-escaped styled text segments for FreeShow items
export function parseInlineMarkdown(text: string): { value: string; style: string }[] {
    if (!text) return []
    const segments: { value: string; style: string }[] = []

    text.split(INLINE_PATTERN).forEach((part) => {
        if (!part) return

        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
            segments.push({ value: escapeHtml(part.slice(2, -2)), style: "font-weight:bold;" })
        } else if (part.startsWith("__") && part.endsWith("__") && part.length > 4) {
            segments.push({ value: escapeHtml(part.slice(2, -2)), style: "text-decoration:underline;" })
        } else if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
            segments.push({ value: escapeHtml(part.slice(1, -1)), style: "font-family:monospace;" })
        } else if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            segments.push({ value: escapeHtml(part.slice(1, -1)), style: "font-style:italic;" })
        } else {
            const size = part.match(/^\[size:(\d+)\](.*)\[\/size\]$/)
            if (size) {
                const px = Math.min(Math.max(Number(size[1]), 1), 1000)
                parseInlineMarkdown(size[2]).forEach((seg) => {
                    seg.style = `font-size:${px}px;` + seg.style
                    segments.push(seg)
                })
                return
            }
            const font = part.match(/^\[font\s*:?\s*(['"]?)([^'"\]]+?)\1\](.*)\[\/font\]$/)
            if (font) {
                const safeFont = sanitizeFontFamily(font[1] + font[2] + font[1])
                parseInlineMarkdown(font[3]).forEach((seg) => {
                    if (safeFont) seg.style = `font-family:${safeFont};` + seg.style
                    segments.push(seg)
                })
                return
            }
            segments.push({ value: escapeHtml(part), style: "" })
        }
    })

    return segments
}

// Render inline segments to safe HTML (segment values are already escaped by parseInlineMarkdown)
function renderInlineHtml(text: string): string {
    return parseInlineMarkdown(text)
        .map(({ value, style }) => {
            if (!style) return value
            let html = value
            const extras: string[] = []
            for (const rule of style.split(";").filter(Boolean)) {
                if (rule === "font-weight:bold") html = `<strong>${html}</strong>`
                else if (rule === "font-style:italic") html = `<em>${html}</em>`
                else if (rule === "text-decoration:underline") html = `<u>${html}</u>`
                else if (rule === "font-family:monospace") html = `<code>${html}</code>`
                else extras.push(rule)
            }
            return extras.length ? `<span style="${extras.join(";")}">${html}</span>` : html
        })
        .join("")
}

// Zero-dependency HTML renderer for `.html` export. All text is escaped before wrapping.
export function renderMarkdown(src: string): string {
    if (!src?.trim()) return ""
    const blocks = splitBlocks(src)
    const renderedBlocks = blocks.map((block) => {
        const out: string[] = []
        let inList = false
        let blockFont = ""

        const closeList = () => {
            if (inList) {
                out.push("</ul>")
                inList = false
            }
        }

        block.split("\n").forEach((rawLine, index) => {
            const trimmed = rawLine.trim()
            if (index === 0 && !blockFont) {
                const fontOpen = trimmed.match(/^\[font\s*:?\s*(['"]?)([^'"\]\n]+?)\1\]$/)
                if (fontOpen) {
                    blockFont = sanitizeFontFamily(fontOpen[1] + fontOpen[2] + fontOpen[1])
                    return
                }
            }
            if (blockFont && trimmed === "[/font]") {
                blockFont = ""
                return
            }
            if (!trimmed) {
                closeList()
                return
            }

            let value = trimmed
            let alignStyle = ""
            const align = value.match(/^\[align:\s*(left|center|right)\s*\]\s*(.*)$/i)
            if (align) {
                alignStyle = `text-align:${align[1].toLowerCase()};`
                value = align[2]
            }

            const fontStyle = blockFont ? `font-family:${blockFont};` : ""
            const combinedStyle = alignStyle + fontStyle
            const styleAttr = combinedStyle ? ` style="${combinedStyle}"` : ""

            const heading = value.match(/^(#{1,6})\s+(.*)$/)
            if (heading) {
                closeList()
                const level = heading[1].length
                out.push(`<h${level}${styleAttr}>${renderInlineHtml(heading[2])}</h${level}>`)
                return
            }

            if (/^[-•*]\s+/.test(value)) {
                if (!inList) {
                    out.push("<ul>")
                    inList = true
                }
                out.push(`<li${styleAttr}>${renderInlineHtml(value.replace(/^[-•*]\s+/, ""))}</li>`)
                return
            }

            closeList()
            out.push(`<p${styleAttr}>${renderInlineHtml(value)}</p>`)
        })

        closeList()
        return out.join("\n")
    })

    return renderedBlocks.join("\n<hr>\n")
}

// Convert a single markdown block into a native FreeShow text Item (one slide)
export function blockToItem(block: string, template: FreeNoteTemplate | null = null, vertical = "", horizontal = "", defaultFont = ""): Item {
    const lines: Line[] = []
    const effectiveAlign = (horizontal && H_POS_CSS[horizontal]) || template?.textAlign || "text-align:center;"
    const boxCss = (vertical && V_ALIGN_CSS[vertical]) || ""
    const safeDefaultFont = defaultFont ? sanitizeFontFamily(defaultFont) : ""

    let blockFont = ""

    block.split("\n").forEach((rawLine, lineIndex) => {
        const trimmed = rawLine.trim()
        if (lineIndex === 0 && !blockFont) {
            const fontOpen = trimmed.match(/^\[font\s*:?\s*(['"]?)([^'"\]\n]+?)\1\]$/)
            if (fontOpen) {
                blockFont = sanitizeFontFamily(fontOpen[1] + fontOpen[2] + fontOpen[1])
                return
            }
        }
        if (blockFont && trimmed === "[/font]") {
            blockFont = ""
            return
        }

        const line = rawLine.trimEnd()
        if (!line.trim()) {
            lines.push({ align: effectiveAlign, text: [{ value: "\u00A0" }] })
            return
        }

        let value = line.trim()
        let lineStyle = ""
        let lineAlign = effectiveAlign

        const perLineAlign = value.match(/^\[align:\s*(left|center|right)\s*\]\s*(.*)$/i)
        if (perLineAlign) {
            lineAlign = `text-align:${perLineAlign[1].toLowerCase()};`
            value = perLineAlign[2]
        }

        const heading = value.match(/^(#{1,6})\s+(.*)$/)
        if (heading) {
            lineStyle += `font-size:${HEADING_SIZES[heading[1].length] || "120px"};font-weight:bold;`
            value = heading[2]
        } else if (/^[-•*]\s+/.test(value)) {
            value = "• " + value.replace(/^[-•*]\s+/, "")
        }

        const text = parseInlineMarkdown(value).filter((segment) => segment.value.trim())
        if (!text.length) return

        const inheritedFont = blockFont || safeDefaultFont
        text.forEach((segment) => {
            if (inheritedFont && !segment.style.includes("font-family:")) segment.style = `font-family:${inheritedFont};` + segment.style
            segment.style = lineStyle + segment.style
        })
        lines.push({ align: lineAlign, text })
    })

    const item: Item = {
        style: template?.itemStyle || DEFAULT_ITEM_STYLE,
        type: "text",
        textFit: "none",
        lines,
        ...(boxCss ? { align: boxCss } : {})
    }

    if (template?.textColor) item.style += `color:${template.textColor};`
    if (template?.fontSize) item.style += `font-size:${template.fontSize};`

    return item
}

// --- Reverse: existing FreeShow -> markdown source ---

export function segmentToMarkdown(segment: { value: string; style?: string }): string {
    const style = segment.style || ""
    const value = segment.value

    const size = style.match(/font-size\s*:\s*(\d+)px/)
    const bold = /font-weight\s*:\s*(bold|\d+)/.test(style)
    const italic = /font-style\s*:\s*italic/.test(style)
    const underline = /text-decoration\s*:\s*underline/.test(style)

    if (size) {
        let markdown = bold ? `**${value}**` : value
        if (italic) markdown = `*${markdown}*`
        if (underline) markdown = `__${markdown}__`
        return `[size:${size[1]}]${markdown}[/size]`
    }
    if (bold) return `**${value}**`
    if (italic) return `*${value}*`
    if (underline) return `__${value}__`
    return value
}

export function showToMarkdown(show: Show): string {
    if (!show?.slides) return ""

    const layoutId = show.settings?.activeLayout || Object.keys(show.layouts || {})[0]
    const layoutSlides = show.layouts?.[layoutId]?.slides
    const slideIds = layoutSlides?.length ? layoutSlides.map((s) => s.id) : Object.keys(show.slides)

    const blocks: string[] = []
    for (const slideId of slideIds) {
        const slide = show.slides[slideId]
        if (!slide) continue

        const blockLines: string[] = []
        for (const item of slide.items || []) {
            if (item?.type !== undefined && item.type !== "text") continue
            if (!item.lines?.length) continue
            for (const line of item.lines) {
                const markdownLine = (line.text || []).map(segmentToMarkdown).join("")
                if (markdownLine.trim()) blockLines.push(markdownLine)
            }
        }
        if (blockLines.length) blocks.push(blockLines.join("\n"))
    }

    return blocks.join("\n---\n")
}

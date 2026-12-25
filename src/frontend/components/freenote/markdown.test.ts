import { describe, expect, it } from "vitest"
import { blockToItem, escapeHtml, parseInlineMarkdown, renderMarkdown, sanitizeFontFamily, showToMarkdown, splitBlocks } from "./markdown"

describe("escapeHtml", () => {
    it("escapes HTML special characters", () => {
        expect(escapeHtml(`<script>alert("x")</script> & 'y'`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;")
    })
})

describe("sanitizeFontFamily", () => {
    it("accepts clean font names and quotes multi-word families", () => {
        expect(sanitizeFontFamily("Georgia")).toBe("Georgia")
        expect(sanitizeFontFamily("'Times New Roman'")).toBe("'Times New Roman'")
        expect(sanitizeFontFamily('"Arial"')).toBe("'Arial'")
        expect(sanitizeFontFamily("Inter, sans-serif")).toBe("'Inter, sans-serif'")
    })

    it("rejects CSS and HTML injection attempts", () => {
        expect(sanitizeFontFamily("Arial;background:url(javascript:alert(1))")).toBe("")
        expect(sanitizeFontFamily("Arial</style><script>alert(1)</script>")).toBe("")
        expect(sanitizeFontFamily("")).toBe("")
    })
})

describe("splitBlocks", () => {
    it("splits on --- separators and filters empty blocks", () => {
        expect(splitBlocks("Hello\n---\n---\nSecond slide")).toEqual(["Hello", "Second slide"])
    })

    it("returns a single block when no separator exists", () => {
        expect(splitBlocks("One\nTwo")).toEqual(["One\nTwo"])
    })

    it("handles non-string input", () => {
        expect(splitBlocks(null as unknown as string)).toEqual([])
    })
})

describe("parseInlineMarkdown", () => {
    it("parses bold, italic, underline, and code", () => {
        expect(parseInlineMarkdown("**strong**")).toEqual([{ value: "strong", style: "font-weight:bold;" }])
        expect(parseInlineMarkdown("*em*")).toEqual([{ value: "em", style: "font-style:italic;" }])
        expect(parseInlineMarkdown("__under__")).toEqual([{ value: "under", style: "text-decoration:underline;" }])
        expect(parseInlineMarkdown("`code`")).toEqual([{ value: "code", style: "font-family:monospace;" }])
    })

    it("escapes XSS payloads in plain and formatted text", () => {
        expect(parseInlineMarkdown("<script>alert(1)</script>")).toEqual([{ value: "&lt;script&gt;alert(1)&lt;/script&gt;", style: "" }])
        expect(parseInlineMarkdown("**<img src=x onerror=alert(1)>**")).toEqual([{ value: "&lt;img src=x onerror=alert(1)&gt;", style: "font-weight:bold;" }])
    })

    it("parses nested markdown inside [size] and [font] tokens", () => {
        expect(parseInlineMarkdown("[size:101]**word**[/size]")).toEqual([{ value: "word", style: "font-size:101px;font-weight:bold;" }])
        expect(parseInlineMarkdown("[font:Georgia]*em*[/font]")).toEqual([{ value: "em", style: "font-family:Georgia;font-style:italic;" }])
    })

    it("clamps extreme font sizes and drops malicious font families", () => {
        expect(parseInlineMarkdown("[size:99999]huge[/size]")).toEqual([{ value: "huge", style: "font-size:1000px;" }])
        expect(parseInlineMarkdown("[font:Arial;color:red]text[/font]")).toEqual([{ value: "text", style: "" }])
    })

    it("leaves malformed or unclosed tokens as escaped literal text", () => {
        expect(parseInlineMarkdown("[size:abc]x[/size]")).toEqual([{ value: "[size:abc]x[/size]", style: "" }])
        expect(parseInlineMarkdown("**unclosed <b>tag</b>")).toEqual([{ value: "**unclosed &lt;b&gt;tag&lt;/b&gt;", style: "" }])
    })
})

describe("renderMarkdown", () => {
    it("returns empty string for blank input", () => {
        expect(renderMarkdown("")).toBe("")
        expect(renderMarkdown("   ")).toBe("")
    })

    it("renders headings, lists, slide breaks, and inline tokens safely", () => {
        const html = renderMarkdown("# Hello **world**\n- One\n- Two\n---\n[size:140]Big[/size] [font:'Georgia']serif[/font]")
        expect(html).toContain("<h1>Hello <strong>world</strong></h1>")
        expect(html).toContain("<ul>\n<li>One</li>\n<li>Two</li>\n</ul>")
        expect(html).toContain("<hr>")
        expect(html).toContain('<span style="font-size:140px">Big</span>')
        expect(html).toContain('<span style="font-family:\'Georgia\'">serif</span>')
        expect(html).not.toContain("[size:")
        expect(html).not.toContain("[font:")
    })

    it("never emits raw script or event-handler markup", () => {
        const html = renderMarkdown('<script>alert(1)</script>\n<img src=x onerror="alert(2)">')
        expect(html).not.toContain("<script>")
        expect(html).not.toContain("<img ")
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
        expect(html).toContain("&lt;img src=x onerror=&quot;alert(2)&quot;&gt;")
    })
})

describe("blockToItem", () => {
    it("builds a full-screen text item with proportional headings", () => {
        const h1 = blockToItem("# Big")
        const h4 = blockToItem("#### Small")
        expect(h1.type).toBe("text")
        expect(h1.textFit).toBe("none")
        expect(h1.lines[0].text[0].style).toContain("font-size:180px;")
        expect(h4.lines[0].text[0].style).toContain("font-size:105px;")
    })

    it("handles per-line alignment, vertical position, and horizontal defaults", () => {
        const template = { id: "t", name: "T", backgroundColor: "", textAlign: "text-align:center;" }
        const item = blockToItem("[align:right]Special\nNormal", template, "bottom", "left")
        expect(item.align).toBe("align-items:flex-end;")
        expect(item.lines[0].align).toBe("text-align:right;")
        expect(item.lines[1].align).toBe("text-align:left;")
    })

    it("applies default and block-level fonts while allowing inline overrides", () => {
        const item = blockToItem("[font 'Bebe Neues']\nplain [font:Arial]special[/font]\n[/font]", null, "", "", "'Georgia'")
        expect(item.lines[0].text[0].style).toContain("font-family:'Bebe Neues';")
        expect(item.lines[0].text[1].style).toContain("font-family:Arial;")
    })

    it("turns list items into bullets and blank lines into spacers", () => {
        const item = blockToItem("- One\n\n- Two")
        expect(item.lines).toHaveLength(3)
        expect(item.lines[0].text[0].value).toBe("• One")
        expect(item.lines[1].text[0].value).toBe("\u00A0")
        expect(item.lines[2].text[0].value).toBe("• Two")
    })
})

describe("showToMarkdown", () => {
    it("reverses text slides into markdown blocks and skips media items", () => {
        const show: any = {
            settings: { activeLayout: "l1" },
            layouts: { l1: { slides: [{ id: "s1" }, { id: "s2" }] } },
            slides: {
                s1: { items: [{ type: "video", src: "clip.mp4" }, { type: "text", lines: [{ text: [{ value: "Headline", style: "font-size:180px;font-weight:bold;" }] }] }] },
                s2: { items: [{ type: "text", lines: [{ text: [{ value: "Bold", style: "font-weight:bold;" }] }, { text: [{ value: "Normal", style: "" }] }] }] }
            }
        }
        expect(showToMarkdown(show)).toBe("[size:180]**Headline**[/size]\n---\n**Bold**\nNormal")
    })
})

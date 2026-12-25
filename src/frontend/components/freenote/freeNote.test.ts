import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Item } from "../../../types/Show"
import { buildAllSlides, buildBlockSlides, buildTempPayload, createClockItem, createMediaItem, createTimerItem, expandBibleShortcode, exportHtmlDocument, freeNoteFont, getFreeNoteTemplate } from "./freeNote"
import { extractFirstHeading, splitBlocks } from "./markdown"

const h = vi.hoisted(() => {
    const makeWritable = <T>(initial: T) => {
        let value = initial
        const set = (v: T) => (value = v)
        const update = (fn: (a: T) => T) => (value = fn(value))
        const subscribe = (fn: (a: T) => void) => (fn(value), () => undefined)
        return { set, update, subscribe }
    }
    return {
        stores: {
            freeNoteSlides: makeWritable<any[]>([]),
            freeNoteNow: makeWritable(-1),
            freeNoteDrafts: makeWritable<any[]>([]),
            editMode: makeWritable("default"),
            activeEdit: makeWritable({ type: "show", slide: 0, items: [] }),
            outputs: makeWritable<{ [key: string]: { enabled: boolean; name?: string } }>({}),
            saved: makeWritable(true),
            shows: makeWritable<any>({}),
            showsCache: makeWritable<any>({}),
            projects: makeWritable<any>({}),
            activeProject: makeWritable(""),
            activePage: makeWritable("show"),
            activeShow: makeWritable(null),
            focusedArea: makeWritable("")
        },
        setOutput: vi.fn(),
        generateScriptureShowFromReference: vi.fn()
    }
})

vi.mock("../../stores", () => ({ ...h.stores }))
vi.mock("../../utils/request", () => ({ send: vi.fn() }))
vi.mock("../../utils/language", () => ({ translateText: (text: string) => text }))
vi.mock("../helpers/output", () => ({ setOutput: h.setOutput }))
vi.mock("../drawer/bible/scripture", () => ({ generateScriptureShowFromReference: h.generateScriptureShowFromReference }))
vi.mock("../../../types/Channels", () => ({ EXPORT: "EXPORT" }))
vi.mock("../../converters/txt", () => ({ convertText: vi.fn() }))
vi.mock("../helpers/history", () => ({ history: vi.fn() }))
vi.mock("../helpers/show", () => ({ checkName: (name: string) => name }))
vi.mock("../helpers/setShow", () => ({ loadShows: vi.fn() }))

beforeEach(() => {
    h.stores.freeNoteSlides.set([])
    h.stores.freeNoteNow.set(-1)
    h.stores.editMode.set("default")
    h.stores.freeNoteDrafts.set([])
    h.stores.outputs.set({})
    h.stores.saved.set(true)
    h.stores.activeShow.set(null)
    h.setOutput.mockClear()
    h.generateScriptureShowFromReference.mockReset()
    freeNoteFont.set("")
})

describe("buildTempPayload", () => {
    it("returns the native temp-slide payload shape", () => {
        const item: Item = { style: "top:0;", type: "text", textFit: "shrinkToFit", lines: [] }
        expect(buildTempPayload([item], { backgroundColor: "#c00000" })).toEqual({
            id: "temp",
            categoryId: "",
            tempItems: [item],
            previousSlides: [],
            nextSlides: [],
            settings: { backgroundColor: "#c00000" },
            customDynamicValues: {}
        })
    })
})

describe("getFreeNoteTemplate", () => {
    it("finds known templates and returns null for unknown ids", () => {
        expect(getFreeNoteTemplate("emergency_banner")?.name).toBe("Emergency Banner")
        expect(getFreeNoteTemplate("nope")).toBeNull()
    })
})

describe("extractFirstHeading & splitBlocks", () => {
    it("extracts the first # heading and splits blocks", () => {
        expect(extractFirstHeading("# Announcements\n\nBody")).toBe("Announcements")
        expect(extractFirstHeading("Plain")).toBe("")
        expect(splitBlocks("A\n---\nB")).toEqual(["A", "B"])
    })
})

describe("buildBlockSlides & shortcodes", () => {
    it("expands b: scripture shortcodes via native scripture pipeline", async () => {
        const scriptureItem: Item = { style: "top:0;", type: "text", textFit: "shrinkToFit", lines: [] }
        h.generateScriptureShowFromReference.mockResolvedValue({ slides: [[scriptureItem]] })
        const slides = await buildBlockSlides("b:John 3:16", 0, getFreeNoteTemplate("full_announcement"))
        expect(h.generateScriptureShowFromReference).toHaveBeenCalledWith("John 3:16")
        expect(slides).toHaveLength(1)
        expect(slides[0].items).toEqual([scriptureItem])
    })

    it("falls back to markdown text when bible reference fails or for h: shortcodes", async () => {
        h.generateScriptureShowFromReference.mockResolvedValue(null)
        const failedBible = await buildBlockSlides("b:Invalid", 0, null)
        expect(failedBible[0].items[0].type).toBe("text")

        const hymn = await buildBlockSlides("h:Amazing Grace", 0, null)
        expect(hymn[0].name).toContain("Amazing Grace")
    })

    it("applies default font and builds multiple slides", async () => {
        freeNoteFont.set("'Georgia'")
        const slides = await buildAllSlides("First\n---\nSecond", getFreeNoteTemplate("full_announcement"))
        expect(slides).toHaveLength(2)
        expect(slides[0].items[0].lines[0].text[0].style).toContain("font-family:'Georgia';")
    })

    it("returns null from expandBibleShortcode when empty", async () => {
        h.generateScriptureShowFromReference.mockResolvedValue(null)
        expect(await expandBibleShortcode("John 3:16")).toBeNull()
    })
})

describe("exportHtmlDocument", () => {
    it("escapes title and body content against XSS", () => {
        const doc = exportHtmlDocument("# <script>alert(1)</script>", `<b>Title</b>`)
        expect(doc).toContain("<title>&lt;b&gt;Title&lt;/b&gt;</title>")
        expect(doc).not.toContain("<script>alert(1)</script>")
        expect(doc).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
    })
})

describe("media items", () => {
    it("creates full-screen media, timer, and clock items", () => {
        expect(createMediaItem("/img.png")).toMatchObject({ type: "media", src: "/img.png", fit: "contain" })
        expect(createTimerItem().type).toBe("timer")
        expect(createClockItem().clock?.showTime).toBe(true)
    })
})

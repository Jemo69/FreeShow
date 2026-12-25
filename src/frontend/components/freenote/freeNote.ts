// FreeNote — lightweight Markdown quick-slide composer synced with a real FreeShow show.

import { get, writable } from "svelte/store"
import { uid } from "uid"
import { EXPORT } from "../../../types/Channels"
import type { Item } from "../../../types/Show"
import { convertText } from "../../converters/txt"
import { activeEdit, activePage, activeProject, activeShow, editMode, focusedArea, freeNoteDrafts, freeNoteNow, freeNoteSlides, outputs, projects, saved, shows, showsCache } from "../../stores"
import { translateText } from "../../utils/language"
import { send } from "../../utils/request"
import { generateScriptureShowFromReference } from "../drawer/bible/scripture"
import { history } from "../helpers/history"
import { setOutput } from "../helpers/output"
import { loadShows } from "../helpers/setShow"
import { checkName } from "../helpers/show"
import { blockToItem, escapeHtml, extractFirstHeading, renderMarkdown, splitBlocks } from "./markdown"

export type FreeNoteTemplate = {
    id: string
    name: string
    backgroundColor: string
    itemStyle?: string
    textAlign?: string
    textColor?: string
    fontSize?: string
}

export type FreeNoteSlide = {
    id: string
    blockIndex: number
    name: string
    summary: string
    src: string
    items: Item[]
    settings: { backgroundColor?: string }
    outputId: string
}

export type FreeNoteDraft = {
    id: string
    src: string
    updated: number
}

export const freeNoteOpenShow = writable("")
export const freeNoteResetToken = writable(0)
export const freeNoteVertical = writable("")
export const freeNoteHorizontal = writable("")
export const freeNoteFont = writable("")

export const FREENOTE_VERTICALS = ["top", "center", "bottom"] as const
export const FREENOTE_HORIZONTALS = ["left", "center", "right"] as const

export const freeNoteTemplates: FreeNoteTemplate[] = [
    {
        id: "full_announcement",
        name: "Full Announcement",
        backgroundColor: "",
        textAlign: "text-align:center;"
    },
    {
        id: "center_verse",
        name: "Center Verse",
        backgroundColor: "",
        textAlign: "text-align:center;",
        textColor: "#ffffff"
    },
    {
        id: "lower_third",
        name: "Lower Third",
        backgroundColor: "#00000000",
        itemStyle: "top:620px;left:50px;height:460px;width:1820px;",
        textAlign: "text-align:center;"
    },
    {
        id: "emergency_banner",
        name: "Emergency Banner",
        backgroundColor: "#c00000",
        itemStyle: "top:0px;left:0px;height:1080px;width:1920px;",
        textAlign: "text-align:center;",
        textColor: "#ffffff",
        fontSize: "2.2em"
    }
]

let freeNoteShowId: string | null = null
let freeNoteShowCategory: string | null = null

export function createNewFreeNote() {
    freeNoteShowId = null
    freeNoteResetToken.update((a) => a + 1)
    activeEdit.set({ type: "show", slide: 0, items: [] } as any)
    activePage.set("edit")
    editMode.set("freenote")
    setTimeout(() => focusedArea.set("free_note"))
}

export function getFreeNoteTemplate(id: string | null): FreeNoteTemplate | null {
    return freeNoteTemplates.find((a) => a.id === id) || null
}

export function buildTempPayload(items: Item[], settings: { backgroundColor?: string } = {}) {
    return {
        id: "temp",
        categoryId: "",
        tempItems: items,
        previousSlides: [],
        nextSlides: [],
        settings,
        customDynamicValues: {}
    }
}

export async function expandBibleShortcode(reference: string): Promise<Item[][] | null> {
    const show = await generateScriptureShowFromReference(reference)
    if (!show?.slides?.length) return null
    return show.slides
}

function getFirstTextLine(items: Item[]): string {
    for (const item of items) {
        for (const line of item.lines || []) {
            const value = (line.text || []).map((a) => a.value).join("")
            if (value.trim()) return value.trim()
        }
    }
    return ""
}

function createSlide(items: Item[], blockIndex: number, block: string, template: FreeNoteTemplate | null, outputId = "", index = 0): FreeNoteSlide {
    const settings = template?.backgroundColor ? { backgroundColor: template.backgroundColor } : {}
    const firstText = getFirstTextLine(items)
    const name = firstText.slice(0, 40) || `Slide ${blockIndex + 1}`
    const summary = block
        .split("\n")
        .map((a) => a.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(" · ")
        .slice(0, 120)

    return {
        id: uid(6),
        blockIndex,
        name: index > 0 ? `${name} (${index + 1})` : name,
        summary,
        src: block,
        items,
        settings,
        outputId
    }
}

export async function buildBlockSlides(block: string, blockIndex: number, template: FreeNoteTemplate | null, outputId = "", vertical = get(freeNoteVertical), horizontal = get(freeNoteHorizontal), defaultFont = get(freeNoteFont)): Promise<FreeNoteSlide[]> {
    const trimmed = block.trim()
    const shortcode = trimmed.match(/^([bh]):(.+)$/i)

    if (shortcode && shortcode[1].toLowerCase() === "b") {
        const scriptureSlides = await expandBibleShortcode(shortcode[2].trim())
        if (scriptureSlides?.length) {
            return scriptureSlides.map((items, i) => createSlide(items, blockIndex, block, template, outputId, i))
        }
    }

    const item = blockToItem(trimmed, template, vertical, horizontal, defaultFont)
    return [createSlide([item], blockIndex, block, template, outputId, 0)]
}

export async function buildAllSlides(src: string, template: FreeNoteTemplate | null, outputId = "", vertical = get(freeNoteVertical), horizontal = get(freeNoteHorizontal), defaultFont = get(freeNoteFont)): Promise<FreeNoteSlide[]> {
    const blocks = splitBlocks(src)
    const slides: FreeNoteSlide[] = []
    for (let i = 0; i < blocks.length; i++) {
        slides.push(...(await buildBlockSlides(blocks[i], i, template, outputId, vertical, horizontal, defaultFont)))
    }
    return slides
}

async function ensureFreeNoteShow(title: string): Promise<void> {
    if (freeNoteShowId && get(shows)[freeNoteShowId]) return

    const safeTitle = checkName(title || "FreeNote")
    const { id: showId, show } = convertText({
        name: safeTitle,
        category: freeNoteShowCategory,
        text: "",
        origin: "freenote",
        returnData: true
    })

    freeNoteShowId = showId
    freeNoteShowCategory = show.category

    const projectId = get(activeProject) || ""
    const index = get(projects)[projectId]?.shows?.length ?? 0
    history({
        id: "UPDATE",
        newData: { data: show, remember: { project: projectId, index } },
        oldData: { id: showId },
        location: { page: "show", id: "show" }
    })

    activeShow.set({ id: showId, type: "show", index })
    await loadShows([showId])
}

async function commitSlidesToShow(slides: FreeNoteSlide[], title: string): Promise<void> {
    if (!slides.length) {
        freeNoteSlides.set([])
        return
    }

    await ensureFreeNoteShow(title)

    const showId = freeNoteShowId!
    showsCache.update((cache) => {
        const show = cache[showId]
        const layoutId = show && Object.keys(show.layouts)[0]
        if (!show || !layoutId) return cache

        const newSlides: { [key: string]: any } = {}
        const layoutSlides: { id: string }[] = []
        slides.forEach((slide) => {
            const slideId = uid()
            newSlides[slideId] = { id: slideId, group: null, color: null, settings: slide.settings, notes: "", items: slide.items }
            layoutSlides.push({ id: slideId })
        })
        show.slides = newSlides
        show.layouts[layoutId].slides = layoutSlides
        if (show.timestamps) show.timestamps.modified = Date.now()
        return cache
    })

    saved.set(false)
    freeNoteSlides.set(slides)
}

export async function syncFreeNoteSlides(src: string, template: FreeNoteTemplate | null, outputId = "", vertical = get(freeNoteVertical), horizontal = get(freeNoteHorizontal), defaultFont = get(freeNoteFont)): Promise<FreeNoteSlide[]> {
    const slides = await buildAllSlides(src, template, outputId, vertical, horizontal, defaultFont)
    await commitSlidesToShow(slides, extractFirstHeading(src))
    return slides
}

export function saveFreeNoteShow(): boolean {
    if (!freeNoteShowId || !get(shows)[freeNoteShowId]) return false
    saved.set(false)
    return true
}

export function setFreeNoteShow(id: string) {
    freeNoteShowId = id
    const show = get(showsCache)[id]
    freeNoteShowCategory = (show as any)?.category ?? null
}

export function showSlideAtIndex(slideIndex: number, outputId = ""): void {
    if (!freeNoteShowId) return
    const show = get(showsCache)[freeNoteShowId]
    if (!show) return

    const layoutId = Object.keys(show.layouts)[0]
    const slideId = show.layouts[layoutId]?.slides?.[slideIndex]?.id
    const slide = slideId ? show.slides[slideId] : null
    if (!slide) return

    freeNoteNow.set(slideIndex)
    setOutput("slide", buildTempPayload(slide.items, slide.settings), false, outputId)
}

// Hot-refresh the currently broadcast slide after edits
let airSrc: string | null = null
let airTemplateId: string | null = null
let airOutputId = ""
let hotRefreshTimer: ReturnType<typeof setTimeout> | null = null

export function scheduleHotRefresh(src: string, templateId: string | null, outputId = "") {
    airSrc = src
    airTemplateId = templateId
    airOutputId = outputId
    if (hotRefreshTimer) clearTimeout(hotRefreshTimer)
    hotRefreshTimer = setTimeout(() => refreshAirSlide(), 250)
}

export async function refreshAirSlide() {
    const showIndex = get(freeNoteNow)
    if (showIndex < 0 || airSrc === null) return

    const blocks = splitBlocks(airSrc)
    if (showIndex >= blocks.length) return

    const template = getFreeNoteTemplate(airTemplateId)
    const rebuilt = (await buildBlockSlides(blocks[showIndex], showIndex, template, airOutputId))[0]
    if (!rebuilt) return

    if (freeNoteShowId) {
        showsCache.update((cache) => {
            const show = cache[freeNoteShowId!]
            if (!show) return cache
            const layoutId = Object.keys(show.layouts)[0]
            const slideId = show.layouts[layoutId]?.slides?.[showIndex]?.id
            if (slideId && show.slides[slideId]) {
                show.slides[slideId] = { ...show.slides[slideId], items: rebuilt.items, settings: rebuilt.settings }
                if (show.timestamps) show.timestamps.modified = Date.now()
            }
            return cache
        })
        saved.set(false)
    }

    freeNoteSlides.update((arr) => arr.map((s, i) => (i === showIndex ? { ...rebuilt, id: s.id } : s)))
    setOutput("slide", buildTempPayload(rebuilt.items, rebuilt.settings), false, airOutputId)
}

// Persistence (localStorage)
const STORAGE_KEY = "freeshow_freenote"
const DRAFT_KEY = "freeshow_freenote_draft"

export function persist() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ slides: get(freeNoteSlides), font: get(freeNoteFont) }))
    } catch (err) {
        console.error("Error persisting FreeNote state:", err)
    }
}

export function restore() {
    try {
        const stored = localStorage.getItem(STORAGE_KEY)
        if (stored) {
            const data = JSON.parse(stored)
            if (Array.isArray(data?.slides)) freeNoteSlides.set(data.slides)
            if (typeof data?.font === "string") freeNoteFont.set(data.font)
        }
        const draft = localStorage.getItem(DRAFT_KEY)
        if (draft) {
            const data = JSON.parse(draft)
            if (typeof data?.src === "string" && data.src) {
                freeNoteDrafts.set([{ id: data.id || uid(6), src: data.src, updated: data.updated || Date.now() }])
            }
        }
    } catch (err) {
        console.error("Error restoring FreeNote state:", err)
    }
}

let draftTimer: ReturnType<typeof setTimeout> | null = null
export function saveDraft(src: string) {
    if (draftTimer) clearTimeout(draftTimer)
    draftTimer = setTimeout(() => {
        try {
            const current = get(freeNoteDrafts)[0]
            const draft: FreeNoteDraft = { id: current?.id || uid(6), src, updated: Date.now() }
            freeNoteDrafts.set([draft])
            localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
        } catch (err) {
            console.error("Error saving FreeNote draft:", err)
        }
    }, 400)
}

export function deleteDraft() {
    freeNoteDrafts.set([])
    try {
        localStorage.removeItem(DRAFT_KEY)
    } catch (err) {
        console.error("Error removing FreeNote draft:", err)
    }
}

// Export
function getExportFileName(): string {
    const first = get(freeNoteSlides)[0]?.name || "FreeNote"
    return first.replace(/[\\/:*?"<>|]/g, "").slice(0, 60) || "FreeNote"
}

export function exportMarkdown(src: string) {
    send(EXPORT, ["TEXT"], { content: src, name: getExportFileName(), extension: ".md" })
}

export function exportHtmlDocument(src: string, title = getExportFileName()): string {
    const body = renderMarkdown(src)
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
    body { background: #101014; color: #f0f0f5; font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 40px; }
    main { max-width: 900px; margin: 0 auto; font-size: 1.5em; line-height: 1.5; }
    h1, h2, h3 { color: #ffffff; }
    hr { border: none; border-top: 2px solid #f0008c; margin: 36px 0; }
    code { background: rgba(255,255,255,0.08); border-radius: 4px; padding: 2px 6px; }
    li { margin: 4px 0; }
</style>
</head>
<body>
<main>${body}</main>
</body>
</html>`
}

export function exportHtml(src: string) {
    const name = getExportFileName()
    send(EXPORT, ["TEXT"], { content: exportHtmlDocument(src, name), name, extension: ".html" })
}

// Outputs
export function getFreeNoteOutputs() {
    return Object.entries(get(outputs))
        .filter(([, output]) => output.enabled)
        .map(([id, output]) => ({ id, name: output.name || id }))
}

export function outputLabel(id: string, outputsList: { id: string; name: string }[]) {
    if (!id) return translateText("freenote.all_outputs")
    return outputsList.find((a) => a.id === id)?.name || id
}

// Media helpers
const FULLSCREEN_ITEM_STYLE = "top:0px;left:0px;height:1080px;width:1920px;"

export function createMediaItem(path: string): Item {
    return { style: FULLSCREEN_ITEM_STYLE, type: "media", src: path, fit: "contain", textFit: "none" }
}

export function createTimerItem(): Item {
    return { style: FULLSCREEN_ITEM_STYLE, type: "timer", timer: { id: uid(6), name: "Counter", type: "counter", start: 300, end: 0 }, textFit: "none" }
}

export function createClockItem(): Item {
    return { style: FULLSCREEN_ITEM_STYLE, type: "clock", clock: { type: "digital", dateFormat: "none", showTime: true, seconds: false }, textFit: "none" }
}

export function createWebItem(): Item {
    return { style: FULLSCREEN_ITEM_STYLE, type: "web", web: { url: "" }, textFit: "none" }
}

export function createCameraItem(): Item {
    return { style: FULLSCREEN_ITEM_STYLE, type: "camera", textFit: "none" }
}

export function addMediaItem(item: Item) {
    const showIndex = get(freeNoteNow)
    if (showIndex < 0 || !freeNoteShowId) return

    showsCache.update((cache) => {
        const show = cache[freeNoteShowId!]
        const layoutId = show && Object.keys(show.layouts)[0]
        const slideId = layoutId ? show.layouts[layoutId]?.slides?.[showIndex]?.id : null
        if (!show || !slideId || !show.slides[slideId]) return cache

        show.slides[slideId] = {
            ...show.slides[slideId],
            items: [...(show.slides[slideId].items || []), item]
        }
        if (show.timestamps) show.timestamps.modified = Date.now()
        return cache
    })

    saved.set(false)
    freeNoteSlides.update((arr) => arr.map((s, i) => (i === showIndex ? { ...s, items: [...(s.items || []), item] } : s)))

    const show = get(showsCache)[freeNoteShowId]
    if (show) {
        const layoutId = Object.keys(show.layouts || {})[0]
        const slideId = layoutId ? show.layouts[layoutId]?.slides?.[showIndex]?.id : null
        const slide = slideId ? show.slides[slideId] : null
        if (slide) setOutput("slide", buildTempPayload(slide.items, slide.settings), false, "")
    }
}

export function resetFreeNoteSession() {
    freeNoteShowId = null
    freeNoteShowCategory = null
    freeNoteNow.set(-1)
    freeNoteSlides.set([])
}

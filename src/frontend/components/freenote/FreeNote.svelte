<!-- FreeNote — native Markdown writing tab inside Edit (alongside Slide, Chords, Text edit). -->

<script lang="ts">
    import { onMount } from "svelte"
    import { activeShow, dictionary, focusedArea, freeNoteDrafts, freeNoteNow, freeNoteSlides, shows, showsCache } from "../../stores"
    import { translateText } from "../../utils/language"
    import { getSystemFontsList } from "../helpers/fonts"
    import Icon from "../helpers/Icon.svelte"
    import { getResolution } from "../helpers/output"
    import { loadShows } from "../helpers/setShow"
    import MaterialButton from "../inputs/MaterialButton.svelte"
    import MaterialDropdown from "../inputs/MaterialDropdown.svelte"
    import SlideItems from "../slide/SlideItems.svelte"
    import Textbox from "../slide/Textbox.svelte"
    import {
        addMediaItem,
        createCameraItem,
        createClockItem,
        createMediaItem,
        createTimerItem,
        createWebItem,
        deleteDraft,
        exportHtml,
        exportMarkdown,
        FREENOTE_HORIZONTALS,
        FREENOTE_VERTICALS,
        freeNoteFont,
        freeNoteHorizontal,
        freeNoteOpenShow,
        freeNoteResetToken,
        freeNoteTemplates,
        freeNoteVertical,
        getFreeNoteOutputs,
        getFreeNoteTemplate,
        outputLabel,
        resetFreeNoteSession,
        restore,
        saveDraft,
        saveFreeNoteShow,
        scheduleHotRefresh,
        setFreeNoteShow,
        showSlideAtIndex,
        syncFreeNoteSlides
    } from "./freeNote"
    import { showToMarkdown } from "./markdown"

    let src = ""
    let templateId = "full_announcement"
    let outputId = ""
    let openShowId = ""
    let optionsOpen = false
    let editorEl: HTMLTextAreaElement
    let sizeInput = 100

    let imageInput: HTMLInputElement
    let videoInput: HTMLInputElement
    let audioInput: HTMLInputElement

    let fontList: { label: string; value: string }[] = []
    let statusMessage = ""
    let statusTimer: ReturnType<typeof setTimeout> | null = null

    $: templateOptions = freeNoteTemplates.map((t) => ({ label: translateText(`freenote.template_${t.id}`, $dictionary), value: t.id }))
    $: outputsList = getFreeNoteOutputs()
    $: showOptions = Object.entries($shows)
        .map(([id, show]) => ({ label: show?.name || id, value: id }))
        .sort((a, b) => a.label.localeCompare(b.label))

    let railWidth = 0
    $: resolution = getResolution(null, null, false, outputId)
    $: slideW = resolution?.width || 1920
    $: slideH = resolution?.height || 1080
    // Fit each filmstrip card inside the right rail without cropping or horizontal overflow.
    $: cardW = railWidth > 0 ? Math.max(180, Math.min(railWidth - 56, 360)) : 280
    $: ratio = cardW / slideW
    $: cardH = Math.round(slideH * ratio)
    $: activeSlideIndex = $freeNoteNow >= 0 ? $freeNoteNow : 0
    $: slideCount = $freeNoteSlides.length

    let buildTimer: ReturnType<typeof setTimeout> | null = null
    let dirty = true

    async function buildSlides(value: string) {
        const template = getFreeNoteTemplate(templateId)
        const slides = await syncFreeNoteSlides(value, template, outputId)
        if ($freeNoteNow >= slides.length) freeNoteNow.set(slides.length - 1)
        dirty = false
    }

    function scheduleBuild(value: string) {
        dirty = true
        if (buildTimer) clearTimeout(buildTimer)
        buildTimer = setTimeout(() => buildSlides(value), 220)
    }

    function rebuild() {
        scheduleBuild(src)
    }

    let lastResetToken = $freeNoteResetToken
    let hydratedShowId = ""

    onMount(() => {
        restore()
        getSystemFontsList()
            .then((fonts) => {
                if (fonts?.length) fontList = fonts.map((f) => ({ label: f.label, value: f.value }))
            })
            .catch(() => {})

        const pending = $freeNoteOpenShow
        freeNoteOpenShow.set("")
        if (pending) {
            openShow(pending)
        } else if ($activeShow?.id && $showsCache[$activeShow.id]) {
            hydrateFromActiveShow($activeShow.id)
        } else if ($freeNoteDrafts[0]?.src) {
            src = $freeNoteDrafts[0].src
            buildSlides(src)
        }

        editorEl?.focus()
    })

    function hydrateFromActiveShow(id: string) {
        if (!id || id === hydratedShowId) return
        const show = $showsCache[id]
        if (!show) return
        hydratedShowId = id
        setFreeNoteShow(id)
        src = showToMarkdown(show) || ""
        freeNoteNow.set(-1)
        buildSlides(src)
    }

    $: if ($freeNoteOpenShow) {
        const target = $freeNoteOpenShow
        freeNoteOpenShow.set("")
        openShow(target)
    }

    $: if ($freeNoteResetToken !== lastResetToken) {
        lastResetToken = $freeNoteResetToken
        hydratedShowId = ""
        src = ""
        freeNoteNow.set(-1)
        scheduleBuild("")
        editorEl?.focus()
    }

    $: if ($focusedArea === "free_note") {
        editorEl?.focus()
    }

    async function openShow(id: string) {
        if (!id) return
        if (!$showsCache[id]) await loadShows([id])
        const show = $showsCache[id]
        if (!show) return
        hydratedShowId = id
        setFreeNoteShow(id)
        src = showToMarkdown(show) || ""
        freeNoteNow.set(-1)
        await buildSlides(src)
        saveDraft(src)
    }

    function handleInput() {
        scheduleBuild(src)
        scheduleHotRefresh(src, templateId, outputId)
        saveDraft(src)
    }

    function afterEdit(start: number, end: number) {
        handleInput()
        requestAnimationFrame(() => {
            if (!editorEl) return
            editorEl.focus()
            editorEl.setSelectionRange(start, end)
        })
    }

    function wrap(open: string, close: string) {
        if (!editorEl) return
        const start = editorEl.selectionStart
        const end = editorEl.selectionEnd
        const selected = src.slice(start, end)
        src = src.slice(0, start) + open + selected + close + src.slice(end)
        afterEdit(start + open.length, end + open.length)
    }

    function insertPrefix(prefix: string) {
        if (!editorEl) return
        const start = editorEl.selectionStart
        const lineStart = src.lastIndexOf("\n", start - 1) + 1
        src = src.slice(0, lineStart) + prefix + src.slice(lineStart)
        afterEdit(start + prefix.length, start + prefix.length)
    }

    function insertSlideBreak() {
        if (!editorEl) return
        const start = editorEl.selectionStart
        const before = src.slice(0, start)
        const after = src.slice(editorEl.selectionEnd)
        const lead = before.length && !before.endsWith("\n") ? "\n" : ""
        const insertion = `${lead}---\n`
        src = before + insertion + after
        const pos = before.length + insertion.length
        afterEdit(pos, pos)
    }

    function applySize(px: number) {
        const clamped = Math.max(1, Math.min(1000, Math.round(Number(px) || 100)))
        sizeInput = clamped
        wrap(`[size:${clamped}]`, "[/size]")
    }

    function onEditorKeydown(e: KeyboardEvent) {
        const mod = e.ctrlKey || e.metaKey
        if (!mod) return

        const key = e.key.toLowerCase()
        if (key === "enter") {
            e.preventDefault()
            onShowNext()
        } else if (key === "b" && !e.shiftKey) {
            e.preventDefault()
            wrap("**", "**")
        } else if (key === "i") {
            e.preventDefault()
            wrap("*", "*")
        } else if (key === "u") {
            e.preventDefault()
            wrap("__", "__")
        }
    }

    function handleFiles(files: FileList | null, type: "image" | "video" | "audio") {
        if (!files?.length) return
        for (const file of Array.from(files)) {
            const path = (file as any).path || file.name
            addMediaItem(createMediaItem(type, path))
        }
    }

    function onDrop(e: DragEvent) {
        const files = e.dataTransfer?.files
        if (!files?.length) return
        e.preventDefault()
        for (const file of Array.from(files)) {
            const mime = file.type || ""
            const type = mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "image"
            const path = (file as any).path || file.name
            addMediaItem(createMediaItem(type, path))
        }
    }

    function onPaste(e: ClipboardEvent) {
        const files = e.clipboardData?.files
        if (!files?.length) return
        const file = files[0]
        if (!file.type.startsWith("image/")) return
        e.preventDefault()
        const path = (file as any).path || file.name
        addMediaItem(createMediaItem("image", path))
    }

    function flash(key: string) {
        statusMessage = translateText(key, $dictionary)
        if (statusTimer) clearTimeout(statusTimer)
        statusTimer = setTimeout(() => (statusMessage = ""), 2200)
    }

    async function onSave() {
        if (buildTimer) clearTimeout(buildTimer)
        await buildSlides(src)
        saveDraft(src)
        if (saveFreeNoteShow()) flash("freenote.saved")
    }

    async function onShowNext() {
        if (dirty || !$freeNoteSlides.length) {
            if (buildTimer) clearTimeout(buildTimer)
            await buildSlides(src)
        }
        if (!$freeNoteSlides.length) return
        const next = $freeNoteNow + 1
        showSlideAtIndex(next >= $freeNoteSlides.length ? 0 : next, outputId)
    }

    function onPickSlide(index: number) {
        showSlideAtIndex(index, outputId)
    }

    function onClearDraft() {
        deleteDraft()
        resetFreeNoteSession()
        hydratedShowId = ""
        src = ""
        scheduleBuild("")
        flash("freenote.cleared")
    }
</script>

<div class="freenote-pane" on:drop={onDrop} on:dragover|preventDefault on:paste={onPaste}>
    <!-- Single-line flat toolbar -->
    <div class="fn-toolbar">
        <div class="fmt-group" role="toolbar" aria-label={translateText("freenote.title", $dictionary)}>
            <button class="fmt-btn" title={translateText("freenote.bold", $dictionary)} on:click={() => wrap("**", "**")}><strong>B</strong></button>
            <button class="fmt-btn" title={translateText("freenote.italic", $dictionary)} on:click={() => wrap("*", "*")}><em>I</em></button>
            <button class="fmt-btn" title={translateText("freenote.underline", $dictionary)} on:click={() => wrap("__", "__")}><u>U</u></button>
            <span class="bar-sep" aria-hidden="true" />
            <button class="fmt-btn" title={translateText("freenote.heading", $dictionary)} on:click={() => insertPrefix("# ")}>H1</button>
            <button class="fmt-btn" title={translateText("freenote.bullet_list", $dictionary)} on:click={() => insertPrefix("- ")}>•</button>
            <button class="fmt-btn" title={translateText("freenote.slide_break", $dictionary)} on:click={insertSlideBreak}>---</button>
            <button class="fmt-btn" title={translateText("freenote.bible_shortcode", $dictionary)} on:click={() => insertPrefix("b:")}>b:</button>
        </div>

        <div class="toolbar-right">
            <select class="tpl-select" aria-label={translateText("freenote.template", $dictionary)} bind:value={templateId} on:change={rebuild}>
                {#each templateOptions as option}
                    <option value={option.value}>{option.label}</option>
                {/each}
            </select>

            <button class="options-toggle" class:active={optionsOpen} on:click={() => (optionsOpen = !optionsOpen)} aria-expanded={optionsOpen}>
                <Icon id="options" size={0.95} white={optionsOpen} />
                <span>{translateText("freenote.options", $dictionary)}</span>
            </button>
        </div>
    </div>

    <!-- Collapsible secondary controls (closed by default) -->
    {#if optionsOpen}
        <div class="options-panel">
            <div class="opt-row">
                <span class="opt-label">{translateText("freenote.font_size", $dictionary)}</span>
                <div class="opt-controls">
                    <input class="size-input" type="number" min="1" max="1000" bind:value={sizeInput} on:keydown={(e) => e.key === "Enter" && applySize(sizeInput)} />
                    <MaterialButton small on:click={() => applySize(sizeInput)}>{translateText("freenote.apply_size", $dictionary)}</MaterialButton>
                    <select class="tpl-select" aria-label={translateText("freenote.default_font", $dictionary)} value={$freeNoteFont} on:change={(e) => { $freeNoteFont = e.currentTarget.value; rebuild() }}>
                        <option value="">{translateText("freenote.default_font_default", $dictionary)}</option>
                        {#each fontList as f}
                            <option value={f.value}>{f.label}</option>
                        {/each}
                    </select>
                </div>
            </div>

            <div class="opt-row">
                <span class="opt-label">{translateText("freenote.vertical", $dictionary)}</span>
                <div class="opt-controls">
                    {#each FREENOTE_VERTICALS as v}
                        <MaterialButton small isActive={$freeNoteVertical === v} on:click={() => { $freeNoteVertical = $freeNoteVertical === v ? "" : v; rebuild() }}>
                            {translateText(`freenote.vertical_${v}`, $dictionary)}
                        </MaterialButton>
                    {/each}
                    <span class="bar-sep" aria-hidden="true" />
                    {#each FREENOTE_HORIZONTALS as h}
                        <MaterialButton small isActive={$freeNoteHorizontal === h} on:click={() => { $freeNoteHorizontal = $freeNoteHorizontal === h ? "" : h; rebuild() }}>
                            {translateText(`freenote.horizontal_${h}`, $dictionary)}
                        </MaterialButton>
                    {/each}
                </div>
            </div>

            <div class="opt-row">
                <span class="opt-label">{translateText("freenote.outputs", $dictionary)}</span>
                <div class="opt-controls">
                    <MaterialButton small isActive={outputId === ""} on:click={() => { outputId = ""; rebuild() }}>
                        {translateText("freenote.all_outputs", $dictionary)}
                    </MaterialButton>
                    {#each outputsList as output}
                        <MaterialButton small isActive={outputId === output.id} on:click={() => { outputId = output.id; rebuild() }}>
                            {outputLabel(output.id, outputsList)}
                        </MaterialButton>
                    {/each}
                </div>
            </div>

            <div class="opt-row">
                <span class="opt-label">{translateText("freenote.media", $dictionary)}</span>
                <div class="opt-controls">
                    <MaterialButton small icon="image" on:click={() => imageInput?.click()}>{translateText("freenote.image", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="video" on:click={() => videoInput?.click()}>{translateText("freenote.video", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="audio" on:click={() => audioInput?.click()}>{translateText("freenote.audio", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="camera" on:click={() => addMediaItem(createCameraItem())}>{translateText("freenote.camera", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="web" on:click={() => addMediaItem(createWebItem())}>{translateText("freenote.web", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="timer" on:click={() => addMediaItem(createTimerItem())}>{translateText("freenote.timer", $dictionary)}</MaterialButton>
                    <MaterialButton small icon="clock" on:click={() => addMediaItem(createClockItem())}>{translateText("freenote.clock", $dictionary)}</MaterialButton>
                </div>
            </div>

            <div class="opt-row">
                <span class="opt-label">{translateText("freenote.open_show", $dictionary)}</span>
                <div class="opt-controls opt-spread">
                    <div class="show-select">
                        <MaterialDropdown label="freenote.open_show" options={showOptions} value={openShowId} on:change={(e) => { openShow(e.detail); openShowId = "" }} />
                    </div>
                    <div class="opt-controls">
                        <MaterialButton small icon="save" on:click={onSave}>{translateText("freenote.save", $dictionary)}</MaterialButton>
                        <MaterialButton small icon="export" on:click={() => { exportMarkdown(src); flash("freenote.exported") }}>{translateText("freenote.export_md", $dictionary)}</MaterialButton>
                        <MaterialButton small icon="export" on:click={() => { exportHtml(src); flash("freenote.exported") }}>{translateText("freenote.export_html", $dictionary)}</MaterialButton>
                        {#if $freeNoteDrafts.length}
                            <MaterialButton small on:click={onClearDraft}>{translateText("freenote.clear_draft", $dictionary)}</MaterialButton>
                        {/if}
                    </div>
                </div>
            </div>
        </div>
    {/if}

    <!-- Main integrated surface: writing sheet | live 16:9 slide filmstrip -->
    <div class="fn-workspace">
        <div class="sheet-pane">
            <textarea
                id="freenote-input"
                class="sheet-input edit"
                bind:this={editorEl}
                bind:value={src}
                on:input={handleInput}
                on:keydown={onEditorKeydown}
                placeholder={translateText("freenote.type_markdown", $dictionary)}
                spellcheck="false"
            />
        </div>

        <aside class="filmstrip-rail" bind:clientWidth={railWidth} aria-label={translateText("freenote.slides", $dictionary)}>
            {#if slideCount}
                {#each $freeNoteSlides as slide, i}
                    <button class="film-card" class:live={i === activeSlideIndex} on:click={() => onPickSlide(i)} title={slide.name || `Slide ${i + 1}`}>
                        <span class="film-index">{i + 1}</span>
                        <span class="film-frame" style="width: {cardW}px; height: {cardH}px;">
                            <span class="film-canvas" style="width: {slideW}px; height: {slideH}px; background-color: {slide.settings?.backgroundColor || '#000'}; transform: scale({ratio});">
                                {#each slide.items || [] as item, j}
                                    {#if item.type === "text" || item.type === undefined || ["events", "list"].includes(item.type || "")}
                                        <Textbox {item} itemIndex={j} {ratio} {outputId} slideIndex={i} preview ref={{ type: "show", id: "freenote", showId: "freenote", slideId: slide.id || `fn-${i}` }} />
                                    {:else}
                                        <SlideItems {item} {ratio} {outputId} slideIndex={i} preview ref={{ type: "show", id: "freenote", showId: "freenote", slideId: slide.id || `fn-${i}` }} />
                                    {/if}
                                {/each}
                            </span>
                        </span>
                    </button>
                {/each}
            {:else}
                <p class="film-empty">{translateText("freenote.empty_preview", $dictionary)}</p>
            {/if}
        </aside>
    </div>

    <!-- Quiet flat bottom bar with single primary action -->
    <div class="fn-statusbar">
        <div class="status-meta">
            <span class="tabular">{slideCount} {translateText("freenote.slides", $dictionary).toLowerCase()}</span>
            <span class="meta-dot" aria-hidden="true">·</span>
            <span class="tabular">{slideW}×{slideH}</span>
            {#if statusMessage}
                <span class="meta-dot" aria-hidden="true">·</span>
                <span class="status-flash">{statusMessage}</span>
            {/if}
        </div>

        <div class="status-actions">
            <span class="shortcut-hint">Ctrl+Enter</span>
            <button class="primary-cta" on:click={onShowNext} disabled={!slideCount && !src.trim()}>
                <Icon id="play" size={0.85} white />
                <span>{translateText("freenote.show_next", $dictionary)}</span>
            </button>
        </div>
    </div>

    <input bind:this={imageInput} type="file" accept="image/*" multiple hidden on:change={(e) => { handleFiles(e.currentTarget.files, "image"); e.currentTarget.value = "" }} />
    <input bind:this={videoInput} type="file" accept="video/*" multiple hidden on:change={(e) => { handleFiles(e.currentTarget.files, "video"); e.currentTarget.value = "" }} />
    <input bind:this={audioInput} type="file" accept="audio/*" multiple hidden on:change={(e) => { handleFiles(e.currentTarget.files, "audio"); e.currentTarget.value = "" }} />
</div>

<style>
    .freenote-pane {
        position: relative;
        flex: 1;
        min-height: 0;
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        background: var(--primary-darker);
        color: var(--text);
        overflow: hidden;
    }

    .fn-toolbar {
        flex-shrink: 0;
        min-height: 40px;
        padding: 6px 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px 12px;
        background: var(--primary-darker);
        border-bottom: 1px solid var(--primary-lighter);
    }

    .fmt-group {
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
    }

    .fmt-btn {
        min-width: 28px;
        height: 28px;
        padding: 0 7px;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--text);
        opacity: 0.84;
        font-family: inherit;
        font-size: 13px;
        cursor: pointer;
        transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .fmt-btn:hover {
        background: var(--hover);
        opacity: 1;
    }

    .fmt-btn:focus-visible,
    .options-toggle:focus-visible,
    .tpl-select:focus-visible,
    .film-card:focus-visible,
    .primary-cta:focus-visible {
        outline: 2px solid var(--secondary);
        outline-offset: -2px;
    }

    .bar-sep {
        width: 1px;
        height: 16px;
        margin: 0 4px;
        background: var(--primary-lighter);
        flex-shrink: 0;
    }

    .toolbar-right {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }

    .tpl-select {
        height: 28px;
        padding: 0 8px;
        border: none;
        border-radius: 4px;
        background: var(--primary);
        color: var(--text);
        font-family: inherit;
        font-size: 13px;
        cursor: pointer;
        transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .tpl-select:hover {
        background: var(--primary-lighter);
    }

    .options-toggle {
        height: 28px;
        padding: 0 10px;
        border: none;
        border-radius: 4px;
        background: transparent;
        color: var(--text);
        opacity: 0.84;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-family: inherit;
        font-size: 13px;
        cursor: pointer;
        transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1), color 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .options-toggle:hover,
    .options-toggle.active {
        background: var(--hover);
        opacity: 1;
    }

    .options-toggle.active {
        color: var(--secondary);
    }

    .options-panel {
        flex-shrink: 0;
        padding: 10px 16px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        background: var(--primary);
        border-bottom: 1px solid var(--primary-lighter);
    }

    .opt-row {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
    }

    .opt-label {
        width: 112px;
        flex-shrink: 0;
        font-size: 13px;
        opacity: 0.72;
    }

    .opt-controls {
        flex: 1;
        min-width: 0;
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
    }

    .opt-spread {
        justify-content: space-between;
    }

    .size-input {
        width: 72px;
        height: 28px;
        padding: 0 8px;
        border: none;
        border-radius: 4px;
        background: var(--primary-darkest);
        color: var(--text);
        font-family: inherit;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
    }

    .show-select {
        min-width: 200px;
        flex: 1;
        max-width: 300px;
    }

    .fn-workspace {
        flex: 1;
        min-height: 0;
        display: flex;
        overflow: hidden;
    }

    .sheet-pane {
        flex: 1.2;
        min-width: 0;
        min-height: 0;
        display: flex;
        justify-content: center;
        background: var(--primary-darker);
        overflow: hidden;
    }

    .sheet-input {
        width: 100%;
        max-width: 68ch;
        height: 100%;
        padding: 28px 32px;
        border: none;
        background: transparent;
        color: var(--text);
        font-family: var(--font-family);
        font-size: 15px;
        line-height: 1.65;
        resize: none;
        outline: none;
        user-select: text;
        overflow-y: auto;
    }

    .sheet-input::placeholder {
        color: var(--text);
        opacity: 0.36;
    }

    .filmstrip-rail {
        flex: 1;
        min-width: 240px;
        max-width: 410px;
        min-height: 0;
        padding: 16px 14px;
        display: flex;
        flex-direction: column;
        gap: 14px;
        background: var(--primary-darkest);
        border-left: 1px solid var(--primary-lighter);
        overflow-y: auto;
    }

    .film-card {
        position: relative;
        width: 100%;
        padding: 4px 4px 4px 0;
        border: none;
        border-left: 2px solid transparent;
        background: transparent;
        color: var(--text);
        display: flex;
        align-items: flex-start;
        gap: 10px;
        cursor: pointer;
        text-align: left;
        flex-shrink: 0;
        transition: border-color 160ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .film-card:hover {
        border-left-color: var(--primary-lighter);
    }

    .film-card.live {
        border-left-color: var(--secondary);
    }

    .film-index {
        width: 22px;
        flex-shrink: 0;
        padding-top: 2px;
        text-align: right;
        font-size: 13px;
        font-variant-numeric: tabular-nums;
        opacity: 0.52;
    }

    .film-card.live .film-index {
        color: var(--secondary);
        opacity: 1;
        font-weight: 600;
    }

    .film-frame {
        position: relative;
        flex-shrink: 0;
        overflow: hidden;
        background: #000;
        border-radius: 3px;
        outline: 1px solid rgb(255 255 255 / 0.1);
        transition: outline-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .film-card.live .film-frame {
        outline-color: var(--secondary);
    }

    .film-canvas {
        position: absolute;
        top: 0;
        left: 0;
        transform-origin: top left;
        overflow: hidden;
    }

    .film-canvas :global(.item) {
        position: absolute;
        color: #fff;
        font-size: 100px;
        line-height: 1.15;
    }

    .film-empty {
        margin: auto;
        padding: 20px;
        font-size: 13px;
        opacity: 0.45;
        text-align: center;
    }

    .fn-statusbar {
        flex-shrink: 0;
        height: 44px;
        padding: 0 14px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        background: var(--primary-darker);
        border-top: 1px solid var(--primary-lighter);
    }

    .status-meta {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13px;
        opacity: 0.72;
        min-width: 0;
    }

    .tabular {
        font-variant-numeric: tabular-nums;
    }

    .meta-dot {
        opacity: 0.4;
    }

    .status-flash {
        color: var(--secondary);
        opacity: 1;
    }

    .status-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
    }

    .shortcut-hint {
        font-size: 13px;
        opacity: 0.5;
        font-variant-numeric: tabular-nums;
    }

    .primary-cta {
        height: 30px;
        padding: 0 14px;
        border: none;
        border-radius: 4px;
        background: var(--secondary);
        color: var(--secondary-text);
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-family: inherit;
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        transition: opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .primary-cta:hover:not(:disabled) {
        opacity: 0.92;
    }

    .primary-cta:active:not(:disabled) {
        transform: translateY(1px);
    }

    .primary-cta:disabled {
        opacity: 0.4;
        cursor: default;
    }

    @media (max-width: 720px) {
        .fn-workspace {
            flex-direction: column;
        }

        .filmstrip-rail {
            max-width: none;
            min-width: 0;
            max-height: 220px;
            flex-direction: row;
            border-left: none;
            border-top: 1px solid var(--primary-lighter);
            overflow-x: auto;
            overflow-y: hidden;
        }

        .film-card {
            width: 240px;
            flex-direction: column;
            border-left: none;
            border-top: 2px solid transparent;
            padding: 6px 0 2px;
            gap: 4px;
        }

        .film-index {
            width: auto;
            text-align: left;
        }

        .film-card.live {
            border-top-color: var(--secondary);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .fmt-btn,
        .tpl-select,
        .options-toggle,
        .film-card,
        .film-frame,
        .primary-cta {
            transition: none;
        }
    }
</style>

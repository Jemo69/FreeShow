import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { activeTimers, timers } from "../../stores"
import { send } from "../../utils/request"
import { editTimer } from "./apiHelper"

vi.mock("../../utils/popup", () => ({ confirmCustom: vi.fn(), openPopup: vi.fn() }))
vi.mock("../drawer/audio/metronome", () => ({}))
vi.mock("../../audio/audioPlayer", () => ({ AudioPlayer: {} }))
vi.mock("../../audio/audioPlaylist", () => ({ AudioPlaylist: {} }))
vi.mock("../../audio/audioFading", () => ({ clearAudio: vi.fn() }))
vi.mock("../helpers/historyHelpers", () => ({ setDrawerTabData: vi.fn() }))
vi.mock("../helpers/media", () => ({ encodeFilePath: (s: string) => s, getExtension: () => "", getFileName: () => "", getMediaLayerType: () => "", getMediaStyle: () => "", getMediaType: () => "", removeExtension: (s: string) => s }))
vi.mock("../../utils/startup", () => ({}))
vi.mock("../context/menuClick", () => ({ menuClick: vi.fn() }))
vi.mock("../helpers/output", () => ({ getActiveOutputs: () => [], getAllActiveOutputs: () => [], getAllEnabledOutputs: () => [], getCurrentStyle: () => ({}), getFirstActiveOutput: () => null, isOutCleared: () => false, setOutput: vi.fn() }))
vi.mock("../show/tools/groups", () => ({ getSlideGroups: () => [] }))
vi.mock("../show/getTextEditor", () => ({ getPlainEditorText: () => "" }))
vi.mock("../output/clear", () => ({ clearBackground: vi.fn(), clearSlide: vi.fn() }))
vi.mock("@soundtouchjs/audio-worklet", () => ({ SoundTouchNode: class {} }))
vi.mock("pdfjs-dist", () => ({ getDocument: vi.fn(), GlobalWorkerOptions: {} }))
vi.mock("../../utils/common", () => ({ newToast: vi.fn(), wait: vi.fn() }))
vi.mock("../../utils/request", () => ({ send: vi.fn() }))
vi.mock("../actions/actions", () => ({ customActionActivation: vi.fn(), runAction: vi.fn() }))
vi.mock("../helpers/shows", () => ({ _show: vi.fn() }))
vi.mock("../edit/scripts/itemHelpers", () => ({ getDynamicValue: vi.fn() }))
vi.mock("../../utils/language", () => ({ translateText: (text: string) => text }))

describe("editTimer schedule reconciliation", () => {
    beforeEach(() => {
        timers.set({
            first: { name: "First", type: "counter", start: 300, end: 0 },
            second: { name: "Second", type: "counter", start: 120, end: 0 },
            sched: { name: "Service", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.set([])
        vi.mocked(send).mockClear()
    })

    it("stops active entries when an active schedule's type changes", () => {
        activeTimers.set([
            { ...get(timers).sched, id: "sched", scheduleIndex: 0, paused: false },
            { ...get(timers).first, id: "first", currentTime: 300, paused: false }
        ])

        editTimer({ id: "sched", key: "type", value: "counter" })

        expect(get(activeTimers)).toEqual([])
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("reconciles a running schedule when its child list changes", () => {
        activeTimers.set([
            { ...get(timers).sched, id: "sched", scheduleIndex: 0, paused: false },
            { ...get(timers).first, id: "first", currentTime: 250, paused: false }
        ])

        editTimer({ id: "sched", key: "timers", value: ["second"] })

        expect(get(activeTimers).find((a) => a.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((a) => a.id === "second")?.currentTime).toBe(120)
        expect(get(activeTimers).find((a) => a.id === "sched")?.scheduleIndex).toBe(0)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })
})

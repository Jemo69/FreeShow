import { get } from "svelte/store"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { activeTimers, timers } from "../../../stores"
import { deleteTimer, getCurrentTimerValue, isTimerPlaying, nextSchedule, pauseScheduleTimer, playPauseGlobal, reconcileSchedule, resetTimer } from "./timers"
import { tickActiveTimers } from "../../helpers/timerTick"
import { send } from "../../../utils/request"
import { customActionActivation } from "../../actions/actions"

// peripherals pull in the whole app (actions, shows, item helpers); the schedule
// logic under test only needs customActionActivation to be a no-op
vi.mock("../../actions/actions", () => ({ customActionActivation: vi.fn(), runAction: vi.fn() }))
vi.mock("../../helpers/shows", () => ({ _show: vi.fn() }))
vi.mock("../../edit/scripts/itemHelpers", () => ({ getDynamicValue: vi.fn() }))
vi.mock("../../../utils/language", () => ({ translateText: (text: string) => text }))
// schedule mutations broadcast ACTIVE_TIMERS to the stage over this
vi.mock("../../../utils/request", () => ({ send: vi.fn() }))
// timerTick's import graph reaches app-only modules
vi.mock("../../actions/apiHelper", () => ({ sortByClosestMatch: () => [] }))
vi.mock("../../helpers/showActions", () => ({ checkNextAfterMedia: vi.fn() }))
vi.mock("../../helpers/setShow", () => ({ loadShows: vi.fn() }))
vi.mock("../../../utils/pcoLiveSync", () => ({ initPcoLiveSync: vi.fn() }))
vi.mock("../../../utils/common", () => ({ isMainWindow: () => true, newToast: vi.fn() }))

const SCHEDULE = "schedule1"

function setup() {
    // stored timer defs carry no id field (ids live in the store keys only)
    timers.set({
        first: { name: "First", type: "counter", start: 300, end: 0 },
        second: { name: "Second", type: "counter", start: 120, end: 0 },
        clocker: { name: "Clock", type: "clock", time: "12:00" },
        [SCHEDULE]: { name: "Service", type: "schedule", timers: ["first", "second"] }
    })
    activeTimers.set([])
    vi.mocked(send).mockClear()
}

beforeEach(setup)

describe("schedule timers", () => {
    it("starts on its first timer when played", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        const active = get(activeTimers)
        expect(active.find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(0)
        expect(active.find((t) => t.id === "first")?.currentTime).toBe(300)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(300)
    })

    it("shows the first timer's value before it is played", () => {
        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(300)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)
    })

    it("advances to the next timer only when next is pressed", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        // nothing moves on its own
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(0)

        nextSchedule(SCHEDULE)

        const active = get(activeTimers)
        expect(active.find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(1)
        expect(active.find((t) => t.id === "first")).toBeUndefined()
        expect(active.find((t) => t.id === "second")?.currentTime).toBe(120)
        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(120)
        // still playing after the advance
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("advances the active schedule when no id is given", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        nextSchedule()

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(1)
    })

    it("stops after the last timer", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        nextSchedule(SCHEDULE)
        nextSchedule(SCHEDULE)

        expect(get(activeTimers)).toEqual([])
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)
    })

    it("does nothing when the schedule is not running", () => {
        nextSchedule(SCHEDULE)

        expect(get(activeTimers)).toEqual([])
    })

    it("pauses and resumes the current timer", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])

        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(true)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)

        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("keeps the schedule cursor's paused flag in step with its child", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        // forced pause, like pauseTimerById delegates
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(true)

        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
    })

    it("reports an inactive schedule as not playing even with a clock child", () => {
        timers.set({ ...get(timers), clk: { name: "Clk", type: "schedule", timers: ["clocker"] } })

        expect(isTimerPlaying(get(timers).clk, "clk")).toBe(false)

        playPauseGlobal("clk", get(timers).clk, true)
        // clock children can't be paused, the schedule counts as playing while active
        expect(isTimerPlaying(get(timers).clk, "clk")).toBe(true)
    })

    it("stopping the schedule stops the current timer", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        resetTimer(SCHEDULE)

        expect(get(activeTimers)).toEqual([])
    })

    it("deleting an active schedule stops its current timer", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        deleteTimer(SCHEDULE)

        expect(get(activeTimers)).toEqual([])
        expect(get(timers)[SCHEDULE]).toBeUndefined()
    })

    it("deleting an earlier child keeps the running schedule on the same child", () => {
        timers.set({
            ...get(timers),
            s4: { name: "S4", type: "schedule", timers: ["first", "second"] }
        })
        // start on "second" directly by seeding the cursor on s4
        activeTimers.update((a) => [...a, { id: "s4", type: "schedule", scheduleIndex: 1 }])
        playPauseGlobal("second", get(timers).second, true)
        expect(getCurrentTimerValue(get(timers).s4, { id: "s4" }, new Date())).toBe(120)
        expect(get(activeTimers).find((t) => t.id === "s4")?.scheduleIndex).toBe(1)

        // delete "first" (earlier than cursor) -> cursor decrements, "second" stays current
        deleteTimer("first")

        expect(get(timers).s4.timers).toEqual(["second"])
        expect(get(activeTimers).find((t) => t.id === "s4")?.scheduleIndex).toBe(0)
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(120)
        expect(isTimerPlaying(get(timers).s4, "s4")).toBe(true)
    })

    it("deleting the current child starts the next one in the same schedule", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        expect(get(activeTimers).find((t) => t.id === "first")?.currentTime).toBe(300)

        deleteTimer("first")

        expect(get(timers)[SCHEDULE].timers).toEqual(["second"])
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(0)
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(120)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("clamps a past non-overflow schedule child to zero and honors child overflow", () => {
        timers.set({
            ...get(timers),
            over: { name: "Over", type: "counter", start: 10, end: 0, overflow: true },
            under: { name: "Under", type: "counter", start: 10, end: 0 },
            [SCHEDULE]: { name: "Service", type: "schedule", timers: ["over", "under"] }
        })
        // over is current (cursor 0) with overflow, under is next (cursor 1) without
        activeTimers.set([
            { ...get(timers)[SCHEDULE], id: SCHEDULE, scheduleIndex: 0, paused: false },
            { ...get(timers).over, id: "over", currentTime: -5, paused: false },
            { ...get(timers).under, id: "under", currentTime: -5, paused: false }
        ])

        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(-5)
        activeTimers.update((a) => {
            const entry = a.find((t) => t.id === SCHEDULE)
            if (entry) entry.scheduleIndex = 1
            return a
        })
        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(0)
    })

    it("uses the child's overflow setting when the schedule reports its value", () => {
        timers.set({
            ...get(timers),
            over: { name: "Over", type: "counter", start: 10, end: 0, overflow: true },
            [SCHEDULE]: { name: "Service", type: "schedule", timers: ["over", "first"] }
        })
        activeTimers.set([{ id: "over", type: "counter", currentTime: -5, paused: false }])

        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(-5)
    })

    it("deleting the last current child stops the schedule instead of restarting earlier ones", () => {
        timers.set({
            ...get(timers),
            s5: { name: "S5", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.update((a) => [...a, { id: "s5", type: "schedule", scheduleIndex: 1 }, { ...get(timers).second, id: "second", currentTime: 120, paused: false }])

        deleteTimer("second")

        expect(get(timers).s5.timers).toEqual(["first"])
        // no successor existed at the deleted slot, so the schedule stops after the last timer
        expect(get(activeTimers).find((t) => t.id === "s5")).toBeUndefined()
    })

    it("deleting a child does not force-play a different paused schedule", () => {
        timers.set({
            ...get(timers),
            third: { name: "Third", type: "counter", start: 90, end: 0 },
            pausedSched: { name: "Other", type: "schedule", timers: ["second", "third"] }
        })
        // first schedule running "first"; other schedule's cursor is paused on "third"
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        activeTimers.update((a) => [...a, { id: "pausedSched", name: "Other", type: "schedule", scheduleIndex: 1, paused: true }, { ...get(timers).third, id: "third", currentTime: 60, paused: true }])

        expect(get(activeTimers).find((t) => t.id === "pausedSched")?.paused).toBe(true)
        deleteTimer("first")

        expect(get(activeTimers).find((t) => t.id === "pausedSched")?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "third")?.paused).toBe(true)
    })

    it("stopping one schedule does not kill a child shared with another active schedule", () => {
        timers.set({ ...get(timers), s13: { name: "S13", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal("s13", get(timers).s13, true)

        resetTimer(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s13")?.paused).toBe(false)
    })

    it("preserves the running child when removing a dangling prefix", () => {
        timers.set({ ...get(timers), s14: { name: "S14", type: "schedule", timers: ["ghost", "first"] } })
        activeTimers.update((x) => [...x, { id: "s14", type: "schedule", scheduleIndex: 0 }, { ...get(timers).first, id: "first", currentTime: 250, paused: false }])

        timers.update((x) => ({ ...x, s14: { ...x.s14, timers: ["first"] } }))
        reconcileSchedule("s14", ["ghost", "first"])

        expect(get(activeTimers).find((t) => t.id === "first")?.currentTime).toBe(250)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s14")?.scheduleIndex).toBe(0)
    })

    it("keeps a shared replacement child running for an active schedule when a paused schedule also uses it", () => {
        timers.set({
            ...get(timers),
            pausedSched: { name: "Other", type: "schedule", timers: ["first", "second"] }
        })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        activeTimers.update((a) => [...a, { id: "pausedSched", name: "Other", type: "schedule", scheduleIndex: 1, paused: true }, { ...get(timers).second, id: "second", currentTime: 100, paused: true }])

        deleteTimer("first")

        expect(get(activeTimers).find((t) => t.id === "pausedSched")?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
    })

    it("reconcileSchedule stops the orphan when the current child is removed", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        // simulate removing "first" from the schedule while it is still the active child
        timers.update((a) => ({ ...a, [SCHEDULE]: { ...a[SCHEDULE], timers: ["second"] } }))

        reconcileSchedule(SCHEDULE, ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("clears the cursor paused flag when advancing onto a non-counter child", () => {
        timers.set({
            ...get(timers),
            [SCHEDULE]: { name: "Service", type: "schedule", timers: ["first", "clocker"] }
        })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        // child auto-paused at end
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)

        nextSchedule(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("stopping an inactive schedule does not stop its first child if played standalone", () => {
        timers.set({ ...get(timers), standby: { name: "Standby", type: "schedule", timers: ["first"] } })
        playPauseGlobal("first", get(timers).first, true)

        resetTimer("standby")

        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
    })

    it("reconcileSchedule keeps a paused schedule paused", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)
        timers.update((a) => ({ ...a, [SCHEDULE]: { ...a[SCHEDULE], timers: ["second"] } }))

        reconcileSchedule(SCHEDULE, ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(true)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)
    })

    it("pausing or resuming one schedule does not toggle a shared child used by another schedule", () => {
        timers.set({ ...get(timers), s20: { name: "S20", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal("s20", get(timers).s20, true)

        // pause SCHEDULE while s20 keeps running the shared "first"
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "s20")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)

        // toggling SCHEDULE's own cursor works even though the child is shared
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s20")?.paused).toBe(false)

        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "s20")?.paused).toBe(false)
    })

    it("API pause of one schedule does not pause a shared child used by another schedule", () => {
        timers.set({ ...get(timers), s21: { name: "S21", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal("s21", get(timers).s21, true)

        pauseScheduleTimer(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === "s21")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
    })

    it("stops a shared child when the only other schedule referencing it is paused", () => {
        timers.set({ ...get(timers), s22: { name: "S22", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        activeTimers.update((a) => [...a, { id: "s22", type: "schedule", scheduleIndex: 0, paused: true }])
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)

        resetTimer(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "s22")?.paused).toBe(true)
    })

    it("resuming one of two paused schedules sharing a child resumes that child", () => {
        timers.set({ ...get(timers), s23: { name: "S23", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal("s23", get(timers).s23, true)
        activeTimers.update((a) => a.map((t) => (t.type === "schedule" ? { ...t, paused: true } : t.id === "first" ? { ...t, paused: true } : t)))

        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE])

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s23")?.paused).toBe(true)
    })

    it("preserves pause when advancing to the next timer", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)

        nextSchedule(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(1)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)
    })

    it("pausing or deleting an inactive schedule leaves a standalone child running", () => {
        timers.set({ ...get(timers), standby: { name: "Standby", type: "schedule", timers: ["first"] } })
        playPauseGlobal("first", get(timers).first, true)

        pauseScheduleTimer("standby")
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)

        deleteTimer("standby")
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
    })

    it("broadcasts when deleting an active paused schedule", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)
        vi.mocked(send).mockClear()

        deleteTimer(SCHEDULE)

        expect(get(activeTimers).filter((a) => a.id === SCHEDULE || a.id === "first")).toEqual([])
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("stops the old child when a running schedule is emptied by an edit", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        timers.update((a) => ({ ...a, [SCHEDULE]: { ...a[SCHEDULE], timers: [] } }))

        reconcileSchedule(SCHEDULE, ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)).toBeUndefined()
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("stops a running schedule when deleting its current child leaves only dangling ids", () => {
        timers.set({
            ...get(timers),
            s6: { name: "S6", type: "schedule", timers: ["first", "ghost"] }
        })
        activeTimers.update((a) => [...a, { id: "s6", type: "schedule", scheduleIndex: 0, paused: false }, { ...get(timers).first, id: "first", currentTime: 200, paused: false }])

        deleteTimer("first")

        expect(get(activeTimers).find((t) => t.id === "s6")).toBeUndefined()
    })

    it("broadcasts stage state when advancing onto a non-counter child", () => {
        timers.set({
            ...get(timers),
            [SCHEDULE]: { name: "Service", type: "schedule", timers: ["first", "clocker"] }
        })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        vi.mocked(send).mockClear()

        nextSchedule(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.scheduleIndex).toBe(1)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("fires timer_start once when a schedule starts", () => {
        vi.mocked(customActionActivation).mockClear()
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        expect(vi.mocked(customActionActivation).mock.calls.filter(([id]) => id === "timer_start")).toHaveLength(1)
    })

    it("strips a deleted child from every schedule", () => {
        deleteTimer("first")

        expect(get(timers)[SCHEDULE].timers).toEqual(["second"])
        expect(getCurrentTimerValue(get(timers)[SCHEDULE], { id: SCHEDULE }, new Date())).toBe(120)
    })

    it("walks past a dangling id that was not stripped", () => {
        timers.set({ ...get(timers), s3: { name: "S3", type: "schedule", timers: ["ghost", "first", "second"] } })

        // display resolves to the first existing child
        expect(getCurrentTimerValue(get(timers).s3, { id: "s3" }, new Date())).toBe(300)

        playPauseGlobal("s3", get(timers).s3, true)
        // the cursor normalizes to the resolved child on start
        expect(get(activeTimers).find((t) => t.id === "s3")?.scheduleIndex).toBe(1)
        expect(get(activeTimers).find((t) => t.id === "first")?.currentTime).toBe(300)

        nextSchedule("s3")
        // and next advances past it instead of restarting the same child
        expect(get(activeTimers).find((t) => t.id === "s3")?.scheduleIndex).toBe(2)
        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(120)
    })

    it("broadcasts active timers to the stage on start and advance", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))

        vi.mocked(send).mockClear()
        nextSchedule(SCHEDULE)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("pausing a schedule through the API pauses its child, mirrors the cursor and broadcasts", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        vi.mocked(send).mockClear()

        pauseScheduleTimer(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(false)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("broadcasts when stopping a child pauses an active schedule cursor", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        vi.mocked(send).mockClear()

        // stopping the child directly (as the drawer Stop button / stopTimerById do)
        resetTimer("first")

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))
    })

    it("never activates a schedule whose ids are all missing", () => {
        timers.set({ ...get(timers), broken: { name: "Broken", type: "schedule", timers: ["ghost1", "ghost2"] } })

        playPauseGlobal("broken", get(timers).broken, true)

        expect(get(activeTimers)).toEqual([])
        expect(isTimerPlaying(get(timers).broken, "broken")).toBe(false)
    })

    it("treats a naturally ended child as finished, not an operator pause, so Next plays", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)

        // counting down to its end (end: 0)
        activeTimers.update((a) => {
            const child = a.find((t) => t.id === "first")
            if (child) child.currentTime = 0
            return a
        })

        tickActiveTimers()

        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(true)
        // cursor stays unpaused: natural end is not an operator pause
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        expect(vi.mocked(send)).toHaveBeenCalledWith("STAGE", ["ACTIVE_TIMERS"], expect.any(Array))

        nextSchedule(SCHEDULE)

        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
    })

    it("stops the schedule when editing removes its current last child", () => {
        timers.set({
            ...get(timers),
            s12: { name: "S12", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.update((x) => [...x, { id: "s12", type: "schedule", scheduleIndex: 1 }, { ...get(timers).second, id: "second", currentTime: 120, paused: false }])

        timers.update((x) => ({ ...x, s12: { ...x.s12, timers: ["first"] } }))
        reconcileSchedule("s12", ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "second")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "s12")).toBeUndefined()
    })

    it("unpauses the cursor when a paused child is resumed directly", () => {
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], false, true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(true)

        // operator resumes the child directly from the drawer
        playPauseGlobal("first", get(timers).first)

        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
        nextSchedule(SCHEDULE)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
    })

    it("advances twice through a 3-item schedule without pausing the next segment", () => {
        timers.set({
            ...get(timers),
            a: { name: "A", type: "counter", start: 60, end: 0 },
            b: { name: "B", type: "counter", start: 90, end: 0 },
            c: { name: "C", type: "counter", start: 120, end: 0 },
            s15: { name: "S15", type: "schedule", timers: ["a", "b", "c"] }
        })
        playPauseGlobal("s15", get(timers).s15, true)

        nextSchedule("s15")
        expect(get(activeTimers).find((t) => t.id === "s15")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "b")?.paused).toBe(false)

        nextSchedule("s15")
        expect(get(activeTimers).find((t) => t.id === "s15")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "c")?.paused).toBe(false)
        expect(isTimerPlaying(get(timers).s15, "s15")).toBe(true)
    })

    it("keeps a paused schedule paused when another schedule's child ends naturally", () => {
        timers.set({ ...get(timers), s16: { name: "S16", type: "schedule", timers: ["first", "second"] } })
        activeTimers.set([
            { ...get(timers)[SCHEDULE], id: SCHEDULE, scheduleIndex: 0, paused: false },
            { ...get(timers).first, id: "first", currentTime: 0, paused: false },
            { ...get(timers).s16, id: "s16", scheduleIndex: 0, paused: true }
        ])

        tickActiveTimers()

        expect(get(activeTimers).find((t) => t.id === "s16")?.paused).toBe(true)
        expect(get(activeTimers).find((t) => t.id === SCHEDULE)?.paused).toBe(false)
    })

    it("delete-current-then-next plays the following segment", () => {
        timers.set({
            ...get(timers),
            a: { name: "A", type: "counter", start: 60, end: 0 },
            b: { name: "B", type: "counter", start: 90, end: 0 },
            c: { name: "C", type: "counter", start: 120, end: 0 },
            s17: { name: "S17", type: "schedule", timers: ["a", "b", "c"] }
        })
        playPauseGlobal("s17", get(timers).s17, true)
        deleteTimer("a")

        expect(get(activeTimers).find((t) => t.id === "s17")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "b")?.paused).toBe(false)

        nextSchedule("s17")

        expect(get(activeTimers).find((t) => t.id === "c")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s17")?.paused).toBe(false)
    })

    it("reports a paused schedule as not playing even when its child runs in another schedule", () => {
        timers.set({ ...get(timers), s18: { name: "S18", type: "schedule", timers: ["first"] } })
        playPauseGlobal(SCHEDULE, get(timers)[SCHEDULE], true)
        activeTimers.update((a) => [...a, { id: "s18", type: "schedule", scheduleIndex: 0, paused: true }])

        expect(isTimerPlaying(get(timers)[SCHEDULE], SCHEDULE)).toBe(true)
        expect(isTimerPlaying(get(timers).s18, "s18")).toBe(false)
    })

    it("removing the current last child does not stop an unrelated standalone earlier item", () => {
        timers.set({ ...get(timers), s19: { name: "S19", type: "schedule", timers: ["first", "second"] } })
        activeTimers.update((a) => [...a, { id: "s19", type: "schedule", scheduleIndex: 1 }, { ...get(timers).first, id: "first", currentTime: 200, paused: false }, { ...get(timers).second, id: "second", currentTime: 120, paused: false }])

        timers.update((a) => ({ ...a, s19: { ...a.s19, timers: ["first"] } }))
        reconcileSchedule("s19", ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "s19")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "second")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
    })

    it("keeps elapsed progress when an item before the running child is removed", () => {
        timers.set({
            ...get(timers),
            s10: { name: "S10", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.update((x) => [...x, { id: "s10", type: "schedule", scheduleIndex: 1 }, { ...get(timers).second, id: "second", currentTime: 95, paused: false }])

        timers.update((x) => ({ ...x, s10: { ...x.s10, timers: ["second"] } }))
        reconcileSchedule("s10", ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "s10")?.scheduleIndex).toBe(0)
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(95)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
    })

    it("does not restart a paused child when appending an item after it", () => {
        timers.set({ ...get(timers), s11: { name: "S11", type: "schedule", timers: ["first"] } })
        playPauseGlobal("s11", get(timers).s11, true)
        playPauseGlobal("s11", get(timers).s11, false, true)
        activeTimers.update((a) => a.map((t) => (t.id === "first" ? { ...t, currentTime: 123 } : t)))

        timers.update((x) => ({ ...x, s11: { ...x.s11, timers: ["first", "second"] } }))
        reconcileSchedule("s11", ["first"])

        expect(get(activeTimers).find((t) => t.id === "first")?.currentTime).toBe(123)
        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(true)
    })

    it("nextSchedule ignores an active counter id", () => {
        playPauseGlobal("first", get(timers).first, true)

        nextSchedule("first")

        expect(get(activeTimers).find((t) => t.id === "first")?.paused).toBe(false)
    })

    it("keeps the current child when deleting an earlier item from a 3-item schedule", () => {
        timers.set({
            ...get(timers),
            a: { name: "A", type: "counter", start: 60, end: 0 },
            b: { name: "B", type: "counter", start: 90, end: 0 },
            c: { name: "C", type: "counter", start: 120, end: 0 },
            s9: { name: "S9", type: "schedule", timers: ["a", "b", "c"] }
        })
        activeTimers.update((x) => [...x, { id: "s9", type: "schedule", scheduleIndex: 2 }, { ...get(timers).c, id: "c", currentTime: 120, paused: false }])

        deleteTimer("a")

        expect(get(timers).s9.timers).toEqual(["b", "c"])
        expect(get(activeTimers).find((t) => t.id === "s9")?.scheduleIndex).toBe(1)
        expect(get(activeTimers).find((t) => t.id === "c")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "b")).toBeUndefined()
    })

    it("preserves the active child by id when items before it are removed", () => {
        timers.set({
            ...get(timers),
            s7: { name: "S7", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.update((a) => [...a, { id: "s7", type: "schedule", scheduleIndex: 1 }, { ...get(timers).second, id: "second", currentTime: 120, paused: false }])

        // remove "first" before the active cursor
        timers.update((a) => ({ ...a, s7: { ...a.s7, timers: ["second"] } }))
        reconcileSchedule("s7", ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "s7")?.scheduleIndex).toBe(0)
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(120)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
    })

    it("restarts a stale paused child when reconciling onto it", () => {
        timers.set({
            ...get(timers),
            s8: { name: "S8", type: "schedule", timers: ["first", "second"] }
        })
        activeTimers.update((a) => [...a, { id: "s8", type: "schedule", scheduleIndex: 0 }, { ...get(timers).first, id: "first", currentTime: 200, paused: false }, { ...get(timers).second, id: "second", currentTime: 10, paused: true }])

        // edit the list so the resolved child changes to the stale paused "second"
        timers.update((a) => ({ ...a, s8: { ...a.s8, timers: ["second"] } }))
        reconcileSchedule("s8", ["first", "second"])

        expect(get(activeTimers).find((t) => t.id === "first")).toBeUndefined()
        expect(get(activeTimers).find((t) => t.id === "second")?.currentTime).toBe(120)
        expect(get(activeTimers).find((t) => t.id === "second")?.paused).toBe(false)
        expect(get(activeTimers).find((t) => t.id === "s8")?.paused).toBe(false)
    })
})

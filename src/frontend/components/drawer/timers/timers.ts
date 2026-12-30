import { get } from "svelte/store"
import { uid } from "uid"
import { STAGE } from "../../../../types/Channels"
import type { Timer } from "../../../../types/Show"
import { activeTimers, events, timers } from "../../../stores"
import { send } from "../../../utils/request"
import { clone, keysToID, sortByName } from "../../helpers/array"
import { _show } from "../../helpers/shows"
import { showsCache } from "./../../../stores"
import { customActionActivation } from "../../actions/actions"
import { joinTimeBig } from "../../helpers/time"
import { getDynamicValue } from "../../edit/scripts/itemHelpers"

const typeOrder = { counter: 1, clock: 2, event: 3, pco_live: 4, schedule: 5 }
export function getSortedTimers(updater = get(timers), options: { showHours?: boolean; firstActive?: boolean }) {
    const today = new Date()

    let timersList = sortByName(keysToID(updater), "name", true)
        .sort((a, b) => typeOrder[a.type] - typeOrder[b.type])
        .map((a) => {
            const currentTime = getCurrentTimerValue(a, { id: a.id }, today)
            const timeValue = joinTimeBig(typeof currentTime === "number" ? currentTime : 0, options.showHours)
            return { id: a.id, name: a.name, extraInfo: timeValue }
        })
    if (options.firstActive) timersList = [{ id: "", name: "stage.first_active_timer", extraInfo: "" }, ...timersList]

    return timersList
}

export function getTimer(ref: any) {
    let timer: any = {}
    if (!ref.id) return timer

    if (ref.showId) {
        timer =
            _show(ref.showId)
                .slides()
                .items()
                .get()
                .flat()
                .find((a) => a.timer?.id === ref.id)?.timer || {}
        // && a.type === "timer"

        // older versions (pre 0.5.3)
        if ((timer.type as string) === "countdown") timer.type = "counter"
    } else {
        timer = get(timers)[ref.id]
    }

    return clone(timer || {})
}

export function createGlobalTimerFromLocalTimer(showId: string | undefined) {
    if (!showId) return

    const currentShow = _show(showId).get()
    if (!currentShow?.slides) return

    let timerCreated = false

    Object.keys(currentShow.slides).forEach(checkSlide)
    function checkSlide(slideId) {
        const items: any[] = currentShow.slides[slideId]?.items
        if (!Array.isArray(items)) return

        // TODO: "backup" global timer to show item.timer

        let timerIndex = items.findIndex((a) => !a?.timerId && a?.timer && !a?.timer?.id)
        while (timerIndex >= 0) {
            timerCreated = true
            const globalTimerId = uid()
            currentShow.slides[slideId].items[timerIndex].timerId = globalTimerId

            timers.update((t) => {
                const globalTimer = clone(currentShow.slides[slideId].items[timerIndex].timer)
                globalTimer.name = currentShow.name
                delete globalTimer.id

                // pre 0.5.3
                if (globalTimer.type === "countdown") globalTimer.type = "counter"

                t[globalTimerId] = globalTimer
                return t
            })

            timerIndex = items.findIndex((a) => !a.timerId && a.timer)
        }
    }

    if (!timerCreated) return

    showsCache.update((a) => {
        a[showId] = currentShow
        return a
    })
}

const ONE_HOUR = 3600000 // 60 * 60 * 1000
export function getCurrentTimerValue(timer: Timer, ref: any, today: Date, updater = get(activeTimers), _updater: any = null) {
    let currentTime = 0
    if (!timer) return currentTime

    if (timer.type === "schedule") {
        const childId = getScheduleChildId(timer, ref, updater)
        const child = childId ? get(timers)[childId] : undefined
        // use the resolved id: stored timer defs don't carry an id field
        if (child && childId) return getCurrentTimerValue(child, { id: childId }, today, updater)
        return 0
    } else if (timer.type === "counter" || timer.type === "pco_live") {
        currentTime = updater.filter((a) => a.id === ref.id)[0]?.currentTime
        if (typeof currentTime !== "number") {
            currentTime = timer.type === "pco_live" ? 0 : timer.startDynamic !== undefined ? (getTimerDynamicValue(timer.startDynamic) ?? 0) : timer.start || 0
        }
    } else if (timer.type === "clock") {
        currentTime = getTimeUntilClock(timer.time!, today)
    } else if (timer.type === "event") {
        let currentEvent = get(events)[timer.event || ""] || {}
        // if repeating event & has passed more than an hour ago
        if (currentEvent.group && (new Date(currentEvent.from)?.getTime() || 0) < today.getTime() - ONE_HOUR) {
            const newEvent = getClosestUpcommingEvent(currentEvent.group)
            if (newEvent) currentEvent = newEvent
        }

        const eventTime = new Date(currentEvent.from)?.getTime() || 0
        currentTime = (eventTime - today.getTime()) / 1000
    }

    if (currentTime < 0 && !timer.overflow) currentTime = 0

    return currentTime
}

export function getTimerDynamicValue(val: string | undefined, _updater: any = null) {
    if (val === undefined || val === "") return null

    if (val.startsWith("{")) val = getDynamicValue(val)
    if (val.startsWith("{")) return 0

    try {
        val = new Function(`return ${val}`)()
    } catch {
        // invalid expression
        return isNaN(Number(val)) ? 0 : Number(val)
    }

    return isNaN(Number(val)) ? 0 : Number(val)
}

function getClosestUpcommingEvent(eventGroup: string) {
    const eventsList = keysToID(get(events)).filter((a) => a.group === eventGroup)
    if (!eventsList.length) return null

    const today = Date.now()

    let closestTime = 0
    let closestId = ""
    eventsList.forEach((a) => {
        const currentTime = new Date(a?.from)?.getTime() || 0
        if (currentTime > today && (!closestTime || currentTime < closestTime)) {
            closestTime = currentTime
            closestId = a.id
        }
    })

    return get(events)[closestId]
}

export function getTimeUntilClock(time: string, today: Date = new Date(), _updater: any = null) {
    const todayTime = new Date([today.getMonth() + 1, today.getDate(), today.getFullYear(), time].join(" "))
    return (todayTime.getTime() - today.getTime()) / 1000
}

// ACTIONS

export function pauseAllTimers() {
    activeTimers.update((active) => {
        active.forEach((a) => {
            // non-counter schedule children can't be paused; keep their cursor unpaused
            const schedule = a.type === "schedule" ? get(timers)[a.id] : null
            const child = schedule ? getActiveScheduleChild(a.id, active) : null
            if (schedule && child && child.type !== "counter") return
            a.paused = true
        })
        return active
    })
}

export function playPauseGlobal(id: any, timer: any, forcePlay = false, pausedState: boolean | null = null, isChildStart = false) {
    const timerType = get(timers)[id]?.type
    if (timerType === "schedule") {
        playPauseSchedule(id, forcePlay, pausedState)
        return
    }
    if (timerType !== "counter") return
    const index = get(activeTimers).findIndex((a) => a.id === id)
    const wasPausedBeforeToggle = index >= 0 ? get(activeTimers)[index]?.paused === true : false

    activeTimers.update((a) => {
        let startTime = timer?.start || 0
        if (timer.startDynamic !== undefined) startTime = getTimerDynamicValue(timer.startDynamic) ?? 0

        if (index < 0) a.push({ ...timer, id, currentTime: startTime, paused: pausedState === null ? false : pausedState })
        else {
            if (pausedState === null) a[index].paused = forcePlay ? false : !a[index].paused
            else a[index].paused = pausedState
            delete a[index].startTime
        }

        return a
    })

    const toggledToPlaying = index >= 0 && pausedState === null && !forcePlay && wasPausedBeforeToggle
    syncScheduleCursor(id, false, !isChildStart && (toggledToPlaying || pausedState === false || forcePlay))

    if (index < 0 && !isChildStart) customActionActivation("timer_start", id)

    // send(OUTPUT, ["ACTIVE_TIMERS"], get(activeTimers))
}

export function createNewTimer(name = "") {
    const timerId = uid()

    timers.update((a) => {
        a[timerId] = { name, type: "counter" }
        return a
    })

    return timerId
}

export function resetTimer(id: string) {
    const timer = get(timers)[id]
    const isScheduleActive = get(activeTimers).some((a) => a.id === id)
    if (timer?.type === "schedule" && isScheduleActive) {
        const childId = getScheduleChildId(timer, { id })
        const child = childId ? get(timers)[childId] : null
        // pco_live entries are global/always-active, never owned by a schedule cursor
        if (childId && child?.type === "counter" && !isChildSharedWithSchedule(childId, id)) resetTimer(childId)
    }

    activeTimers.set(get(activeTimers).filter((a: any) => a.id !== id))
    // a stopped/removed child may have been a schedule's current one
    if (timer && timer.type !== "schedule") syncScheduleCursor(id, true)
    if (timer?.type === "schedule") broadcastActiveTimers()
    // send(OUTPUT, ["ACTIVE_TIMERS"], get(activeTimers))
}

// SCHEDULE — an ordered array of timers, stepped through manually with "next"

export function broadcastActiveTimers() {
    send(STAGE, ["ACTIVE_TIMERS"], get(activeTimers))
}

/** Keep a schedule cursor's paused flag in step with its current child (a removed child counts as paused). */
export function syncScheduleCursor(childId: string, childRemoved = false, forceUnpause = false, naturalEnd = false) {
    const childActive = get(activeTimers).find((a) => a.id === childId)
    const childPaused = childRemoved ? true : childActive?.paused !== false
    let changed = false
    activeTimers.update((a) => {
        a.forEach((entry) => {
            // paused schedule's child must stay paused (even if another schedule runs the same timer)
            if (entry.type !== "schedule") return
            const schedule = get(timers)[entry.id]
            if (!schedule || getScheduleChildId(schedule, { id: entry.id }) !== childId) return
            if (entry.paused === true && childRemoved === false && childPaused === false && !forceUnpause) return
            const nextPaused = naturalEnd ? entry.paused === true : childPaused
            if (entry.paused !== nextPaused) {
                entry.paused = nextPaused
                changed = true
            }
        })
        return a
    })
    if (changed || childRemoved) broadcastActiveTimers()
}

/** The index of the child a schedule is currently showing: the cursor index while active, skipping deleted ids, otherwise the first child. -1 when no child exists. */
function getScheduleChildIndex(timer: Timer, ref: any, updater: any[] = get(activeTimers)): number {
    const ids = timer.timers || []
    if (!ids.length) return -1

    const start = Math.min(updater.find((a) => a.id === ref.id)?.scheduleIndex ?? 0, ids.length - 1)
    // skip ids that were deleted since being added to the schedule
    for (let i = Math.max(start, 0); i < ids.length; i++) {
        const childId = ids[i]
        const child = childId ? get(timers)[childId] : null
        // schedules can't nest
        if (child && child.type !== "schedule") return i
    }
    return -1
}

export function getActiveScheduleChild(id: string, updater: any[] = get(activeTimers)): Timer | undefined {
    const schedule = get(timers)[id]
    if (schedule?.type !== "schedule") return undefined
    const childId = getScheduleChildId(schedule, { id }, updater)
    return childId ? get(timers)[childId] : undefined
}

/** The child timer a schedule is currently showing (see getScheduleChildIndex). */
export function getScheduleChildId(timer: Timer, ref: any, updater: any[] = get(activeTimers)): string | null {
    const index = getScheduleChildIndex(timer, ref, updater)
    return index < 0 ? null : timer.timers![index]
}

function startScheduleChild(id: string, paused = false) {
    const schedule = get(timers)[id]
    const childId = getScheduleChildId(schedule, { id })
    const child = childId ? get(timers)[childId] : null
    if (child?.type === "counter" && childId) {
        const shared = isChildSharedWithSchedule(childId, id)
        // a segment always starts fresh unless another active schedule shares it; a paused shared child stays untouched
        if (!shared) resetTimer(childId)
        playPauseGlobal(childId, child, true, shared ? null : paused ? true : null, true)
    }
    activeTimers.update((a) => {
        const entry = a.find((t) => t.id === id)
        if (!entry) return a
        // resetTimer(childId) above may have mirrored removal onto this cursor; mirror the real child state
        const childActive = childId ? a.find((t) => t.id === childId) : null
        entry.paused = child?.type !== "counter" ? false : childActive?.paused === true
        return a
    })
}

function playPauseSchedule(id: string, forcePlay = false, pausedState: boolean | null = null) {
    const schedule = get(timers)[id]
    if (!schedule?.timers?.length) return

    if (!get(activeTimers).some((a) => a.id === id)) {
        // start: cursor at the first existing child (normalize past deleted ids)
        const startIndex = getScheduleChildIndex(schedule, { id })
        // nothing playable (every id missing): never become active
        if (startIndex < 0) return
        activeTimers.update((a) => [...a, { ...schedule, id, scheduleIndex: startIndex, paused: pausedState === true }])
        customActionActivation("timer_start", id)
        startScheduleChild(id, pausedState === true)
        activeTimers.update((a) => {
            const started = a.find((t) => t.id === id)
            if (started) {
                const startedChildId = getScheduleChildId(schedule, { id }, a)
                started.paused = startedChildId ? a.find((t) => t.id === startedChildId)?.paused === true : false
            }
            return a
        })
        broadcastActiveTimers()
        return
    }

    // already running: toggle only this schedule's cursor; a shared child stays running for other active schedules
    const childId = getScheduleChildId(schedule, { id })
    const child = childId ? get(timers)[childId] : null
    const shared = !!(childId && isChildSharedWithSchedule(childId, id))
    if (child?.type === "counter" && childId && !shared) {
        playPauseGlobal(childId, child, forcePlay, pausedState, true)
    } else if (child?.type === "counter" && childId && shared) {
        // all other schedules on this child are paused; resuming this one resumes the child for both
        const resumeChild = (pausedState === false || forcePlay || (pausedState === null && get(activeTimers).find((a) => a.id === id)?.paused === true)) && get(activeTimers).find((a) => a.id === childId)?.paused === true
        if (resumeChild) {
            activeTimers.update((a) => {
                const c = a.find((t) => t.id === childId)
                if (c) c.paused = false
                return a
            })
        }
    }
    activeTimers.update((a) => {
        const entry = a.find((t) => t.id === id)
        if (entry) {
            const childActive = a.find((t) => t.id === childId)
            const nextPaused = pausedState !== null ? pausedState : forcePlay ? false : !(entry.paused === true)
            entry.paused = child?.type !== "counter" ? false : shared ? nextPaused : childActive?.paused === true
        }
        return a
    })
    broadcastActiveTimers()
}

/** Force-pause a schedule's current child (API pause path), mirroring the cursor and telling the stage. */
export function pauseScheduleTimer(id: string) {
    const schedule = get(timers)[id]
    if (!schedule || !get(activeTimers).some((a) => a.id === id)) return

    const childId = getScheduleChildId(schedule, { id })
    const child = childId ? get(timers)[childId] : null
    // clock/event children can't be paused, and an inactive child stays inactive
    if (!childId || child?.type !== "counter" || !get(activeTimers).some((a) => a.id === childId)) return

    if (isChildSharedWithSchedule(childId, id)) {
        // pause only this schedule's cursor; the shared child keeps running for other schedules
        activeTimers.update((a) => {
            const entry = a.find((t) => t.id === id)
            if (entry) entry.paused = true
            return a
        })
        broadcastActiveTimers()
        return
    }

    playPauseGlobal(childId, child, false, true)
    broadcastActiveTimers()
}

/** Advance the given schedule (or the active one) to its next timer. Stops at the last one. */
export function nextSchedule(id?: string) {
    const scheduleId = id || get(activeTimers).find((a) => a.type === "schedule")?.id
    if (!scheduleId) return

    const schedule = get(timers)[scheduleId]
    const active = get(activeTimers).find((a) => a.id === scheduleId)
    if (schedule?.type !== "schedule" || !active) return

    const ids = schedule.timers || []
    // advance from the child actually showing, not the raw cursor (it may point at a deleted id)
    const currentIndex = getScheduleChildIndex(schedule, { id: scheduleId })
    if (currentIndex < 0) {
        resetTimer(scheduleId)
        return
    }

    let index = currentIndex + 1
    while (index < ids.length && (!get(timers)[ids[index]] || get(timers)[ids[index]].type === "schedule")) index++

    if (index >= ids.length) {
        // past the last timer: the schedule stops
        resetTimer(scheduleId)
        return
    }

    const wasPaused = active.paused === true
    if (!isChildSharedWithSchedule(ids[currentIndex], scheduleId)) resetTimer(ids[currentIndex])

    activeTimers.update((a) => {
        const entry = a.find((t) => t.id === scheduleId)
        if (entry) {
            entry.scheduleIndex = index
            entry.paused = wasPaused
        }
        return a
    })

    startScheduleChild(scheduleId, wasPaused)
    broadcastActiveTimers()
}

export function isTimerPlaying(timer: Timer, id: string, updater: any[] = get(activeTimers)): boolean {
    if (timer.type === "schedule") {
        const entry = updater.find((a) => a.id === id)
        if (!entry || entry.paused === true) return false
        const childId = getScheduleChildId(timer, { id }, updater)
        const child = childId ? get(timers)[childId] : null
        if (!child || !childId) return false
        if (child.type !== "counter") return true
        const childActive = updater.find((a) => a.id === childId)
        return !!childActive && childActive.paused !== true
    }

    return timer.type !== "counter" || !!updater.find((a) => a.id === id && a.paused !== true)
}

/** True when any other active schedule currently resolves to this child. */
export function isChildSharedWithSchedule(childId: string, excludeScheduleId?: string): boolean {
    return get(activeTimers).some((other) => {
        if (other.type !== "schedule" || other.id === excludeScheduleId || other.id === childId || other.paused === true) return false
        const otherTimer = get(timers)[other.id]
        return !!otherTimer && getScheduleChildId(otherTimer, { id: other.id }) === childId
    })
}

/** Re-resolve an active schedule after its child list changes: stop the old child, start the new one. */
export function reconcileSchedule(id: string, previousIds?: string[]) {
    const schedule = get(timers)[id]
    const active = get(activeTimers).find((a) => a.id === id)
    if (!schedule || !active) return

    let index = getScheduleChildIndex(schedule, { id })
    const prevIndex = active.scheduleIndex ?? 0
    // removing the current last child stops the schedule instead of wrapping backward
    const oldChildId = previousIds?.slice(prevIndex).find((tid) => {
        const t = tid ? get(timers)[tid] : null
        return t && t.type !== "schedule"
    })
    if (previousIds && oldChildId && !schedule.timers?.includes(oldChildId)) {
        const hasValidFromCursor = previousIds.slice(prevIndex + 1).some((tid) => schedule.timers?.includes(tid) && tid && get(timers)[tid] && get(timers)[tid].type !== "schedule")
        if (!hasValidFromCursor) {
            if (oldChildId && !isChildSharedWithSchedule(oldChildId, id)) resetTimer(oldChildId)
            // remove the cursor directly: resetTimer(id) would re-resolve the shortened list and stop an unrelated item
            activeTimers.set(get(activeTimers).filter((a) => a.id !== id))
            broadcastActiveTimers()
            return
        }
    }
    if (oldChildId && schedule.timers?.includes(oldChildId)) {
        index = schedule.timers.indexOf(oldChildId)
        activeTimers.update((a) => {
            const entry = a.find((t) => t.id === id)
            if (entry) entry.scheduleIndex = index
            return a
        })
    }
    // derive childId AFTER re-resolving index (the old cursor may point at a different timer)
    const childId = index < 0 ? null : schedule.timers?.[index] || null
    if (index < 0 || !childId) {
        // stop any active children from the old list before stopping the schedule
        const oldIds = previousIds || schedule.timers || []
        get(activeTimers).forEach((entry) => {
            if (entry.type !== "schedule" && oldIds.includes(entry.id) && !isChildSharedWithSchedule(entry.id, id)) resetTimer(entry.id)
        })
        resetTimer(id)
        return
    }
    // nothing changed for the active child: keep its elapsed time (index may have shifted)
    const childActive = get(activeTimers).find((a) => a.id === childId)
    const child = get(timers)[childId]
    if (oldChildId === childId && (child?.type !== "counter" || childActive)) {
        if (index !== prevIndex) broadcastActiveTimers()
        return
    }
    const wasPaused = active.paused === true
    // only stop the old current child if no other active schedule shares it
    if (oldChildId && oldChildId !== childId && child && !isChildSharedWithSchedule(oldChildId, id)) resetTimer(oldChildId)

    // start/reset the resolved child when it changed (paused if the schedule was paused)
    activeTimers.update((a) => {
        const entry = a.find((t) => t.id === id)
        if (entry) entry.scheduleIndex = index
        return a
    })
    if (child?.type === "counter") startScheduleChild(id, wasPaused)
    activeTimers.update((a) => {
        const entry = a.find((t) => t.id === id)
        if (entry) {
            entry.scheduleIndex = index
            const nextChild = a.find((t) => t.id === childId)
            entry.paused = child?.type !== "counter" ? false : nextChild?.paused === true
        }
        return a
    })
    broadcastActiveTimers()
}

export function deleteTimer(id: string) {
    // 1. snapshot active schedules running this child before any state changes
    const wasActiveSchedule = get(activeTimers).some((a) => a.id === id)
    const affected: { id: string; wasCurrent: boolean; hadSuccessor: boolean; wasPaused: boolean; removedIndex: number }[] = []
    get(activeTimers).forEach((entry) => {
        if (entry.type !== "schedule") return
        const schedule = get(timers)[entry.id]
        const ids = schedule?.timers || []
        const removedIndex = ids.indexOf(id)
        if (removedIndex < 0) return
        const wasCurrent = getScheduleChildIndex(schedule, { id: entry.id }) === removedIndex
        const hadSuccessor =
            wasCurrent &&
            ids.slice(removedIndex + 1).some((nextId) => {
                const next = nextId ? get(timers)[nextId] : null
                return next && next.type !== "schedule"
            })
        affected.push({ id: entry.id, wasCurrent, hadSuccessor, wasPaused: entry.paused === true, removedIndex })
    })

    // 2. stop the deleted timer's active entry and any child it owned (only for an active schedule)
    if (get(timers)[id]?.type === "schedule" && get(activeTimers).some((a) => a.id === id)) {
        const childId = getScheduleChildId(get(timers)[id], { id })
        if (childId && get(timers)[childId]?.type === "counter" && !isChildSharedWithSchedule(childId, id)) activeTimers.set(get(activeTimers).filter((a) => a.id !== childId))
    }
    activeTimers.set(get(activeTimers).filter((a) => a.id !== id))

    // 3. remove from store and strip dangling ids from every schedule
    timers.update((a) => {
        delete a[id]
        Object.values(a).forEach((timer) => {
            if (timer.type === "schedule" && timer.timers?.includes(id)) timer.timers = timer.timers.filter((timerId) => timerId !== id)
        })
        return a
    })

    // 4. reconcile affected schedules in one update
    activeTimers.update((active) => {
        return active.filter((entry) => {
            const meta = affected.find((a) => a.id === entry.id)
            if (!meta) return true
            const schedule = get(timers)[entry.id]
            const ids = schedule?.timers || []
            const oldCursor = entry.scheduleIndex ?? 0
            // shift against the RAW old cursor first, then clamp to the shortened list
            const shifted = !meta.wasCurrent && meta.removedIndex < oldCursor ? oldCursor - 1 : oldCursor
            entry.scheduleIndex = Math.min(Math.max(shifted, 0), Math.max(ids.length - 1, 0))
            // a running schedule whose current child was the last item stops (even when paused)
            if (meta.wasCurrent && !meta.hadSuccessor) return false
            return true
        })
    })

    // 5. start replacement children for running schedules whose current child was deleted
    const resumedPaused = new Map<string, boolean>()
    affected.forEach(({ id: scheduleId, wasCurrent, hadSuccessor, wasPaused }) => {
        if (wasPaused || !wasCurrent || !hadSuccessor) return
        const schedule = get(timers)[scheduleId]
        if (!schedule || !get(activeTimers).some((a) => a.id === scheduleId)) return
        const childId = getScheduleChildId(schedule, { id: scheduleId })
        const child = childId ? get(timers)[childId] : null
        if (child?.type === "counter" && childId) {
            if (!isChildSharedWithSchedule(childId, scheduleId)) resetTimer(childId)
            playPauseGlobal(childId, child, true, null, true)
            resumedPaused.set(scheduleId, get(activeTimers).find((a) => a.id === childId)?.paused === true)
        } else {
            resumedPaused.set(scheduleId, false)
        }
    })
    if (resumedPaused.size) {
        activeTimers.update((active) => {
            active.forEach((entry) => {
                if (resumedPaused.has(entry.id)) entry.paused = resumedPaused.get(entry.id)
            })
            return active
        })
    }
    // paused schedules keep their cursor and current child paused
    if (affected.some((a) => a.wasPaused)) {
        activeTimers.update((active) => {
            active.forEach((entry) => {
                const meta = affected.find((a) => a.id === entry.id)
                if (!meta?.wasPaused) return
                const schedule = get(timers)[entry.id]
                const childId = getScheduleChildId(schedule, { id: entry.id })
                const isCounter = childId ? get(timers)[childId]?.type === "counter" : false
                entry.paused = isCounter
                const child = active.find((a) => a.id === childId)
                // don't pause a shared child that another active running schedule is using
                const sharedWithRunning = childId && active.some((other) => other.type === "schedule" && other.id !== entry.id && other.paused !== true && getScheduleChildId(get(timers)[other.id], { id: other.id }) === childId)
                if (child && isCounter && !sharedWithRunning) child.paused = true
            })
            return active
        })
    }
    if (affected.length || wasActiveSchedule) broadcastActiveTimers()
}

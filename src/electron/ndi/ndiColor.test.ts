import { describe, expect, it, vi } from "vitest"
import { previewStreamFrameJs } from "../capture/streamFrames"
import { ndiAdapter } from "./ndiWorker"
import { bgraToUyvy, ndiUyvyFormat } from "./uyvy"

// senderWorker refuses to load outside a worker thread; the adapter contract itself does not need one
vi.mock("worker_threads", () => ({ parentPort: { on() {}, postMessage() {} } }))

// Reference formula copied from osr-capture/src/osr_readback.h (CardCoefficients) & src/convert.cc (CardInto)
function osrCardUyvyRef(bgra: Buffer, width: number, height: number, format: 5 | 6): Buffer {
    const bt601 = format === 6
    const ky = bt601 ? [263, 516, 100] : [187, 629, 63]
    const kb = bt601 ? [-152, -298, 450] : [-103, -347, 450]
    const kr = bt601 ? [450, -377, -73] : [450, -409, -41]
    const luma = (r: number, g: number, b: number) => ((ky[0] * r + ky[1] * g + ky[2] * b + 512) >> 10) + 16
    const cb = (r: number, g: number, b: number) => (kb[0] * r + kb[1] * g + kb[2] * b + 128 * 1024 + 512) >> 10
    const cr = (r: number, g: number, b: number) => (kr[0] * r + kr[1] * g + kr[2] * b + 128 * 1024 + 512) >> 10

    const out = Buffer.alloc(width * 2 * height)
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x += 2) {
            const s0 = (y * width + x) * 4
            const s1 = x + 1 < width ? s0 + 4 : s0
            const b0 = bgra[s0]
            const g0 = bgra[s0 + 1]
            const r0 = bgra[s0 + 2]
            const b1 = bgra[s1]
            const g1 = bgra[s1 + 1]
            const r1 = bgra[s1 + 2]
            const ra = (r0 + r1 + 1) >> 1
            const ga = (g0 + g1 + 1) >> 1
            const ba = (b0 + b1 + 1) >> 1
            const d = (y * width + x) * 2
            out[d] = cb(ra, ga, ba)
            out[d + 1] = luma(r0, g0, b0)
            if (x + 1 < width) {
                out[d + 2] = cr(ra, ga, ba)
                out[d + 3] = luma(r1, g1, b1)
            }
        }
    }
    return out
}

function makeSolidBgra(r: number, g: number, b: number, width: number, height: number): Buffer {
    const buf = Buffer.allocUnsafe(width * height * 4)
    for (let i = 0; i < buf.length; i += 4) {
        buf[i] = b
        buf[i + 1] = g
        buf[i + 2] = r
        buf[i + 3] = 255
    }
    return buf
}

const TEST_VECTORS: [string, number, number, number][] = [
    ["black", 0, 0, 0],
    ["near-black", 20, 20, 20],
    ["mid-gray", 128, 128, 128],
    ["near-white", 235, 235, 235],
    ["white", 255, 255, 255],
    ["red", 255, 0, 0],
    ["green", 0, 255, 0],
    ["blue", 0, 0, 255],
    ["yellow", 255, 255, 0],
    ["cyan", 0, 255, 255],
    ["magenta", 255, 0, 255],
    ["skin-tone", 194, 150, 130]
]

describe("ndiUyvyFormat", () => {
    it("selects BT.709 (5) for HD/UHD and BT.601 (6) for SD", () => {
        expect(ndiUyvyFormat(640, 480)).toBe(6)
        expect(ndiUyvyFormat(720, 576)).toBe(6)
        expect(ndiUyvyFormat(1280, 719)).toBe(6)
        expect(ndiUyvyFormat(1280, 720)).toBe(5)
        expect(ndiUyvyFormat(1920, 1080)).toBe(5)
        expect(ndiUyvyFormat(3840, 2160)).toBe(5)
    })

    it("returns BGRA (0) for odd widths so UYVY chroma pairing cannot drift per line", () => {
        expect(ndiUyvyFormat(641, 480)).toBe(0)
        expect(ndiUyvyFormat(1365, 768)).toBe(0)
        expect(ndiUyvyFormat(1919, 1080)).toBe(0)
    })
})

describe("ndiAdapter.prepareVideo", () => {
    it("converts opaque even-width BGRA to limited-range UYVY", () => {
        const buf = makeSolidBgra(255, 0, 0, 640, 480)
        const out = ndiAdapter.prepareVideo(null, buf, { width: 640, height: 480 }, 0, false)
        expect(out.format).toBe(6)
        expect(out.data.length).toBe(640 * 2 * 480)
    })

    it("keeps odd-width frames as BGRA, buffer untouched", () => {
        const buf = makeSolidBgra(255, 0, 0, 641, 480)
        const out = ndiAdapter.prepareVideo(null, buf, { width: 641, height: 480 }, 0, false)
        expect(out.format).toBe(0)
        expect(out.data).toBe(buf)
    })

    it("keeps transparent frames as BGRA, buffer untouched", () => {
        const buf = makeSolidBgra(255, 0, 0, 640, 480)
        const out = ndiAdapter.prepareVideo(null, buf, { width: 640, height: 480 }, 0, true)
        expect(out.format).toBe(0)
        expect(out.data).toBe(buf)
    })

    it("passes GPU-converted formats through untouched", () => {
        const buf = Buffer.alloc(640 * 480 * 2)
        const out = ndiAdapter.prepareVideo(null, buf, { width: 640, height: 480 }, 5, false)
        expect(out.format).toBe(5)
        expect(out.data).toBe(buf)
    })
})

describe("bgraToUyvy", () => {
    it("encodes black and white to exact limited-range levels", () => {
        for (const bt601 of [false, true]) {
            const black = bgraToUyvy(makeSolidBgra(0, 0, 0, 4, 2), 4, 2, bt601)
            expect([...black.subarray(0, 4)]).toEqual([128, 16, 128, 16])

            const white = bgraToUyvy(makeSolidBgra(255, 255, 255, 4, 2), 4, 2, bt601)
            expect([...white.subarray(0, 4)]).toEqual([128, 235, 128, 235])
        }
    })

    it("matches osr-capture CardCoefficients byte-for-byte for formats 5 and 6", () => {
        const w = 16
        const h = 4
        const bgra = Buffer.allocUnsafe(w * h * 4)
        for (let i = 0; i < w * h; i++) {
            const [, r, g, b] = TEST_VECTORS[i % TEST_VECTORS.length]
            bgra[i * 4] = b
            bgra[i * 4 + 1] = g
            bgra[i * 4 + 2] = r
            bgra[i * 4 + 3] = 255
        }

        expect(bgraToUyvy(bgra, w, h, false).equals(osrCardUyvyRef(bgra, w, h, 5))).toBe(true)
        expect(bgraToUyvy(bgra, w, h, true).equals(osrCardUyvyRef(bgra, w, h, 6))).toBe(true)
    })

    it("averages chroma across each pixel pair instead of point-sampling pixel 0", () => {
        // Pixel 0 = pure red (255,0,0), pixel 1 = pure blue (0,0,255) -> avg RGB = (128,0,128)
        const pair = Buffer.from([0, 0, 255, 255, 255, 0, 0, 255])
        const uyvy = bgraToUyvy(pair, 2, 1, false)
        const redOnly = bgraToUyvy(makeSolidBgra(255, 0, 0, 2, 1), 2, 1, false)
        const avgColor = bgraToUyvy(makeSolidBgra(128, 0, 128, 2, 1), 2, 1, false)

        expect(uyvy[0]).toBe(avgColor[0]) // U matches averaged RGB
        expect(uyvy[2]).toBe(avgColor[2]) // V matches averaged RGB
        expect(uyvy[0]).not.toBe(redOnly[0])
        expect(uyvy[2]).not.toBe(redOnly[2])
    })

    it("round-trips HD (BT.709) and SD (BT.601) through previewStreamFrameJs within rounding error", () => {
        for (const [w, h] of [
            [1280, 720],
            [640, 480]
        ] as const) {
            for (const [name, r, g, b] of TEST_VECTORS) {
                const uyvy = bgraToUyvy(makeSolidBgra(r, g, b, w, h), w, h)
                const decoded = previewStreamFrameJs({ xres: w, yres: h, data: uyvy, format: "uyvy" }, w).data
                const maxDelta = Math.max(Math.abs(decoded[0] - r), Math.abs(decoded[1] - g), Math.abs(decoded[2] - b))
                expect(maxDelta, `${name} at ${w}x${h} decoded=(${decoded[0]},${decoded[1]},${decoded[2]})`).toBeLessThanOrEqual(3)
            }
        }
    })

    it("keeps all output values within limited range bounds", () => {
        for (const bt601 of [false, true]) {
            for (const [, r, g, b] of TEST_VECTORS) {
                const uyvy = bgraToUyvy(makeSolidBgra(r, g, b, 2, 1), 2, 1, bt601)
                expect(uyvy[0]).toBeGreaterThanOrEqual(16)
                expect(uyvy[0]).toBeLessThanOrEqual(240)
                expect(uyvy[1]).toBeGreaterThanOrEqual(16)
                expect(uyvy[1]).toBeLessThanOrEqual(235)
                expect(uyvy[2]).toBeGreaterThanOrEqual(16)
                expect(uyvy[2]).toBeLessThanOrEqual(240)
                expect(uyvy[3]).toBeGreaterThanOrEqual(16)
                expect(uyvy[3]).toBeLessThanOrEqual(235)
            }
        }
    })

    it("does not overwrite the next row on odd widths", () => {
        const w = 3
        const h = 2
        const bgra = Buffer.alloc(w * h * 4)
        // Row 0: pure white, row 1: pure black
        for (let x = 0; x < w; x++) {
            const i = x * 4
            bgra[i] = bgra[i + 1] = bgra[i + 2] = bgra[i + 3] = 255
        }
        const uyvy = bgraToUyvy(bgra, w, h, false)
        // Row 1 starts at byte w * 2 = 6; its U and Y0 must be black (128, 16)
        expect(uyvy[6]).toBe(128)
        expect(uyvy[7]).toBe(16)
    })
})

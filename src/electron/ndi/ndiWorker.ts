import { loadOsrCapture, frameTimestamp, type FrameSize, type SenderAdapter, type VideoFrameOpts } from "../capture/senderWorker"
import { bgraToUyvy, ndiUyvyFormat } from "./uyvy"

// NDI adapter for the shared sender engine (../capture/senderWorker): everything grandiose-specific.
//
// Resources:
// https://www.npmjs.com/package/grandiose-mac
// https://github.com/Streampunk/grandiose
// https://github.com/rse/grandiose
// https://github.com/rse/vingester

const BYTES_PER_FLOAT32 = 4

// grandiose (native NDI addon), loaded inside the worker
let grandioseModule: any | null = null
let grandiosePromise: Promise<any | null> | null = null
let warned = false
const loadGrandiose = async (): Promise<any | null> => {
    if (grandioseModule) return grandioseModule
    if (!grandiosePromise) {
        grandiosePromise = import("grandiose")
            .then((m: any) => {
                grandioseModule = m.default || m
                return grandioseModule
            })
            .catch((err) => {
                if (!warned) console.error("Could not load NDI module:", err)
                warned = true
                grandiosePromise = null
                return null
            })
    }
    return grandiosePromise
}

export const ndiAdapter: SenderAdapter = {
    tag: "ndi",
    label: "NDI",
    load: loadGrandiose,
    describe: (msg) => (msg.groups ? `; In group: ${msg.groups}` : ""),
    recreateDelayMs: 500,

    async create(grandiose: any, _id: string, msg: any) {
        /* eslint @typescript-eslint/await-thenable: 0 */
        const sender = await grandiose.send({ name: msg.name, groups: msg.groups, clockVideo: false, clockAudio: false })
        if (!sender) return null
        return { sender, sendFrame: (frame: any) => sender.video(frame), sendAudio: (frame: any) => sender.audio(frame), tsKey: "timecode" }
    },
    connections: (sender: any) => {
        try {
            return sender?.connections?.() || 0
        } catch {
            return 0
        }
    },
    destroy: (sender: any) => {
        try {
            sender?.destroy?.()
        } catch {
            // sender already destroyed
        }
    },

    // NDI expects limited-range UYVY (BT.709 for HD, BT.601 for SD). GPU-converted card formats 5/6
    // pass through as-is. Formats 1/2 are BT.601 full-range for other protocols; leave them untouched
    // if one ever arrives so buffer stride and fourCC stay consistent.
    prepareVideo(_grandiose: any, buffer: Buffer, size: FrameSize, format: number, transparent: boolean) {
        if (format === 5 || format === 6 || format === 1 || format === 2) return { data: buffer, format }

        // Transparent outputs keep BGRA (the NDI SDK handles alpha; osr-capture has no limited-range
        // UYVA). Odd widths keep BGRA too: UYVY pixel pairs are 4 bytes, so an odd width shifts
        // chroma pairing by two bytes per line and receivers swap U/V on alternating lines.
        const targetFormat = transparent ? 0 : ndiUyvyFormat(size.width, size.height)
        if (!targetFormat) return { data: buffer, format: 0 }

        const osr = loadOsrCapture()
        if (osr && typeof osr.convertBgraToCard === "function") {
            return { data: osr.convertBgraToCard(buffer, size.width, size.height, targetFormat), format: targetFormat }
        }
        return { data: bgraToUyvy(buffer, size.width, size.height, targetFormat === 6), format: targetFormat }
    },

    videoFrame(grandiose: any, data: Buffer, { size, ratio, framerate, format }: VideoFrameOpts) {
        const bgra = format === 0
        const fourCC = bgra ? grandiose.FOURCC_BGRA : format === 2 ? grandiose.FOURCC_UYVA : grandiose.FOURCC_UYVY
        return {
            timecode: frameTimestamp(),
            xres: size.width,
            yres: size.height,
            frameRateN: Math.round(framerate * 1000),
            frameRateD: 1000,
            pictureAspectRatio: ratio,
            frameFormatType: grandiose.FORMAT_TYPE_PROGRESSIVE,
            lineStrideBytes: size.width * (bgra ? 4 : 2),
            fourCC,
            data
        }
    },

    audioFrame(grandiose: any, buffer: Buffer, sampleRate: number, channelCount: number) {
        const noSamples = Math.trunc(buffer.length / (channelCount * BYTES_PER_FLOAT32))
        if (noSamples <= 0) return null

        return {
            sampleRate,
            noChannels: channelCount,
            noSamples,
            channelStrideBytes: noSamples * BYTES_PER_FLOAT32,
            fourCC: grandiose.FOURCC_FLTp,
            data: buffer
        }
    }
}

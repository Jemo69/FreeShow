// NDI UYVY (4:2:2) expects limited-range BT.709 for HD (height >= 720) and BT.601 for SD,
// matching streamFrames.ts and osr-capture's PreviewFrame and card formats 5 and 6.
// UYVY packs pixel pairs into 4-byte groups, so an odd width shifts chroma pairing by two bytes
// on every line and receivers swap U/V on alternating lines; those widths stay BGRA (format 0).
export function ndiUyvyFormat(width: number, height: number): 0 | 5 | 6 {
    if (width % 2) return 0
    return height >= 720 ? 5 : 6
}

// Fixed-point BGRA -> UYVY matching osr-capture's CardCoefficients (osr_readback.h, scaled by 1024)
// and all GPU backends byte-for-byte, with pixel-pair chroma averaging.
// Every intermediate sum is non-negative so `>> 10` is a plain floor matching C++/HLSL/GLSL/Metal.
export function bgraToUyvy(bgra: Buffer, width: number, height: number, bt601 = height < 720): Buffer {
    const out = Buffer.allocUnsafe(width * 2 * height)
    const ky0 = bt601 ? 263 : 187
    const ky1 = bt601 ? 516 : 629
    const ky2 = bt601 ? 100 : 63
    const kb0 = bt601 ? -152 : -103
    const kb1 = bt601 ? -298 : -347
    const kb2 = 450
    const kr0 = 450
    const kr1 = bt601 ? -377 : -409
    const kr2 = bt601 ? -73 : -41
    const rowIn = width * 4
    const rowOut = width * 2
    for (let y = 0; y < height; y++) {
        let si = y * rowIn
        let di = y * rowOut
        for (let x = 0; x < width; x += 2) {
            const b0 = bgra[si]
            const g0 = bgra[si + 1]
            const r0 = bgra[si + 2]
            const hasPair = x + 1 < width
            const si1 = hasPair ? si + 4 : si
            const b1 = bgra[si1]
            const g1 = bgra[si1 + 1]
            const r1 = bgra[si1 + 2]
            const ra = (r0 + r1 + 1) >> 1
            const ga = (g0 + g1 + 1) >> 1
            const ba = (b0 + b1 + 1) >> 1
            out[di] = (kb0 * ra + kb1 * ga + kb2 * ba + 131584) >> 10 // 128 * 1024 + 512
            out[di + 1] = ((ky0 * r0 + ky1 * g0 + ky2 * b0 + 512) >> 10) + 16
            if (hasPair) {
                out[di + 2] = (kr0 * ra + kr1 * ga + kr2 * ba + 131584) >> 10
                out[di + 3] = ((ky0 * r1 + ky1 * g1 + ky2 * b1 + 512) >> 10) + 16
            }
            si += 8
            di += 4
        }
    }
    return out
}

import { describe, expect, it } from 'vitest'

import { sniffImage } from './image-upload'

describe('sniffImage', () => {
  it('knows the four picture types by their first bytes', () => {
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0]))).toMatchObject({ ext: 'png' })
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toMatchObject({ ext: 'jpg' })
    expect(sniffImage(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39]))).toMatchObject({ ext: 'gif' })
    expect(sniffImage(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toMatchObject({ ext: 'webp' })
  })
  it('refuses anything else, such as an svg or a script renamed to .png', () => {
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull()
    expect(sniffImage(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull()
    expect(sniffImage(new Uint8Array())).toBeNull()
  })
})

import { describe, expect, it } from 'vitest'
import { direct, sized, tintOf } from './art'

describe('sized', () => {
  it('takes TMDB images from the server, in the size the TV needs', () => {
    expect(sized('https://image.tmdb.org/t/p/original/mqN7RxojEiPoh3FTSTwOtwg7KAu.jpg', 'w1280')).toBe('/art/w1280/mqN7RxojEiPoh3FTSTwOtwg7KAu.jpg')
    expect(sized('https://image.tmdb.org/t/p/w342/mqN7RxojEiPoh3FTSTwOtwg7KAu.png', 'w500')).toBe('/art/w500/mqN7RxojEiPoh3FTSTwOtwg7KAu.png')
  })

  it('leaves alone what the server would refuse', () => {
    expect(sized('https://image.tmdb.org/t/p/original/mqN7RxojEiPoh3.svg', 'w500')).toBe('https://image.tmdb.org/t/p/w500/mqN7RxojEiPoh3.svg')
    expect(sized('https://images.metahub.space/poster/medium/tt1727587/img', 'w342')).toBe('https://images.metahub.space/poster/medium/tt1727587/img')
    expect(sized(undefined, 'w342')).toBeUndefined()
    expect(sized('', 'w342')).toBe('')
  })

  it('knows where to find the image without the server', () => {
    expect(direct('/art/w342/mqN7RxojEiPoh3FTSTwOtwg7KAu.jpg')).toBe('https://image.tmdb.org/t/p/w342/mqN7RxojEiPoh3FTSTwOtwg7KAu.jpg')
    expect(direct('https://example.com/a.jpg')).toBeNull()
  })
})

describe('tintOf', () => {
  const pixels = (...colors: number[][]) => colors.flatMap((color) => [...color, 255])

  it('picks the colour that stands out, bright enough to glow', () => {
    const tint = tintOf(pixels([20, 20, 22], [128, 128, 128], [120, 20, 20], [90, 15, 15]))!
    expect(Math.max(...tint)).toBe(235)
    expect(tint[0]).toBeGreaterThan(tint[1] * 4)
  })

  it('has nothing to say about a grey picture', () => {
    expect(tintOf(pixels([0, 0, 0], [128, 130, 128], [255, 255, 255]))).toBeNull()
    expect(tintOf([])).toBeNull()
  })
})

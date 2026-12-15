import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { reachable, sentence, speech, type Config, type Monitor, type MonitorDeparture } from '../lib/trams.ts'

const DIVA = '60201184'
const config: Config = {
  stops: [{ diva: DIVA, walkMinutes: 6, lines: [{ name: '41', direction: 'H' }, { name: '40', direction: 'H' }] }],
}

// A departure `countdown` minutes from now; `extra` adds or overrides fields.
const dep = (countdown: number, extra: Partial<MonitorDeparture> = {}): MonitorDeparture => ({
  departureTime: {
    timePlanned: `2026-12-15T20:${10 + countdown}:00.000+0100`,
    timeReal: `2026-12-15T20:${10 + countdown}:20.000+0100`,
    countdown,
  },
  ...extra,
})
const monitor = (name: string, towards: string, direction: string, departure: MonitorDeparture[], diva = DIVA): Monitor => ({
  locationStop: { properties: { name: diva } },
  lines: [{ name, towards, direction, departures: { departure } }],
})
const LANG = (stop: string) => `<lang xml:lang="de-DE">${stop}</lang>`

// The clock only moves when a test says so. Every test starts with the 15 s fair-use window already over.
mock.timers.enable({ apis: ['Date'], now: Date.now() })
beforeEach(() => mock.timers.tick(15_000))
afterEach(() => mock.restoreAll())

test('merges monitors and removes duplicate departures', () => {
  const twice = [monitor('41', 'Pötzleinsdorf', 'H', [dep(9), dep(17)]), monitor('41', 'Pötzleinsdorf', 'H', [dep(9), dep(17)])]
  assert.deepEqual(reachable(twice, config).map((d) => d.countdown), [9, 17])
})

test('works when timeReal and vehicle are missing', () => {
  const planned = { departureTime: { timePlanned: '2026-12-15T20:19:00.000+0100', countdown: 9 } }
  assert.deepEqual(reachable([monitor('41', 'Pötzleinsdorf', 'H', [planned])], config), [
    { line: '41', towards: 'Pötzleinsdorf', countdown: 9, leaveIn: 3 },
  ])
})

test('prefers the vehicle over the line, and does not match on towards', () => {
  const shortRun = dep(9, { vehicle: { name: '41', towards: 'Gersthof', direction: 'H' } })
  const otherWay = dep(12, { vehicle: { name: '41', towards: 'Schottentor U', direction: 'R' } })
  assert.deepEqual(reachable([monitor('41', 'Pötzleinsdorf', 'H', [shortRun, otherWay])], config), [
    { line: '41', towards: 'Gersthof', countdown: 9, leaveIn: 3 },
  ])
})

test('ignores other stops, lines and directions', () => {
  const monitors = [
    monitor('41', 'Pötzleinsdorf', 'H', [dep(9)], '60200001'),
    monitor('43', 'Neuwaldegg', 'H', [dep(10)]),
    monitor('41', 'Schottentor U', 'R', [dep(11)]),
  ]
  assert.deepEqual(reachable(monitors, config), [])
})

test('skips departures that cannot be reached on foot', () => {
  const found = reachable([monitor('41', 'Pötzleinsdorf', 'H', [dep(5), dep(6)])], config)
  assert.deepEqual(found.map((d) => [d.countdown, d.leaveIn]), [[6, 0]])
})

test('sorts by soonest across lines', () => {
  const monitors = [monitor('41', 'Pötzleinsdorf', 'H', [dep(9), dep(17)]), monitor('40', 'Herbeckstraße', 'H', [dep(12)])]
  assert.deepEqual(reachable(monitors, config).map((d) => [d.line, d.countdown]), [['41', 9], ['40', 12], ['41', 17]])
})

test('strips trailing S and U markers from names', () => {
  const towards = (name: string) => reachable([monitor('41', name, 'H', [dep(9)])], config)[0].towards
  assert.equal(towards('Bhf. Meidling S U'), 'Bhf. Meidling')
  assert.equal(towards('Schottentor U '), 'Schottentor')
  assert.equal(towards('Praterstern S'), 'Praterstern')
  assert.equal(towards('Pötzleinsdorf'), 'Pötzleinsdorf')
})

test('says the next departure, when to leave and the one after', () => {
  const said = sentence([
    { line: '41', towards: 'Schottentor', countdown: 9, leaveIn: 3 },
    { line: '41', towards: 'Schottentor', countdown: 17, leaveIn: 11 },
    { line: '41', towards: 'Schottentor', countdown: 25, leaveIn: 19 },
  ])
  assert.equal(said, `Line 41 to ${LANG('Schottentor')} leaves in 9 minutes. Leave in 3 minutes. The one after that is in 17 minutes.`)
})

test('says "Leave now!" when there is no time to spare', () => {
  assert.equal(
    sentence([{ line: '41', towards: 'Schottentor', countdown: 6, leaveIn: 0 }]),
    `Line 41 to ${LANG('Schottentor')} leaves in 6 minutes. Leave now!`,
  )
})

test('says "1 minute", not "1 minutes"', () => {
  assert.equal(
    sentence([
      { line: '41', towards: 'Schottentor', countdown: 1, leaveIn: 1 },
      { line: '41', towards: 'Schottentor', countdown: 2, leaveIn: 1 },
    ]),
    `Line 41 to ${LANG('Schottentor')} leaves in 1 minute. Leave in 1 minute. The one after that is in 2 minutes.`,
  )
  assert.match(sentence([{ line: '41', towards: 'X', countdown: 9, leaveIn: 3 }, { line: '41', towards: 'X', countdown: 1, leaveIn: 0 }]), /is in 1 minute\.$/)
})

test('names the line and destination when the second departure is a different line', () => {
  const said = sentence([
    { line: '41', towards: 'Pötzleinsdorf', countdown: 9, leaveIn: 3 },
    { line: '40', towards: 'Herbeckstraße', countdown: 12, leaveIn: 6 },
  ])
  assert.equal(
    said,
    `Line 41 to ${LANG('Pötzleinsdorf')} leaves in 9 minutes. Leave in 3 minutes. After that, line 40 to ${LANG('Herbeckstraße')} leaves in 12 minutes.`,
  )
})

test('says so when nothing is reachable', () => {
  assert.equal(sentence([]), "I can't see any departures you could reach right now.")
})

test('XML-escapes text from the API', () => {
  const said = sentence([{ line: '4<1', towards: `A & B "C" 'D' >`, countdown: 9, leaveIn: 3 }])
  assert.match(said, /^Line 4&lt;1 to <lang xml:lang="de-DE">A &amp; B &quot;C&quot; &apos;D&apos; &gt;<\/lang> leaves/)
})

test('asks Wiener Linien at most once every 15 seconds, and never repeats an older answer', async () => {
  let countdown = 9
  const fetched = mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: { monitors: [monitor('41', 'Pötzleinsdorf', 'H', [dep(countdown)])] } }),
  )

  assert.match(await speech(config), /leaves in 9 minutes/)
  countdown = 8
  mock.timers.tick(14_999)
  assert.match(await speech(config), /leaves in 9 minutes/)
  assert.equal(fetched.mock.callCount(), 1)

  mock.timers.tick(1)
  assert.match(await speech(config), /leaves in 8 minutes/)
  assert.equal(fetched.mock.callCount(), 2)
})

test('fetches every configured stop, uncached and with a timeout, then builds the sentence', async () => {
  const body = { data: { monitors: [monitor('41', 'Pötzleinsdorf', 'H', [dep(9)])] } }
  const fetched = mock.method(globalThis, 'fetch', async () => Response.json(body))
  const two = { stops: [...config.stops, { diva: '60200001', walkMinutes: 2, lines: [] }] }

  assert.equal(await speech(two), `Line 41 to ${LANG('Pötzleinsdorf')} leaves in 9 minutes. Leave in 3 minutes.`)
  const [url, init] = fetched.mock.calls[0].arguments
  assert.equal(url, 'https://www.wienerlinien.at/ogd_realtime/monitor?diva=60201184&diva=60200001')
  assert.equal(init?.cache, 'no-store') // Next's own fetch cache would hand out expired answers
  assert.ok(init?.signal instanceof AbortSignal)
})

for (const [name, failing, realError] of [
  ['the network fails', async () => Promise.reject(new Error('socket hang up')), /socket hang up/],
  ['Wiener Linien answers with an error status', async () => new Response('oops', { status: 500 }), /HTTP 500/],
  [
    'the answer has no monitors',
    async () => Response.json({ message: { value: 'Too many requests', messageCode: 316 } }),
    /Too many requests/,
  ],
] as const) {
  test(`apologises and logs the real error when ${name}`, async () => {
    mock.method(globalThis, 'fetch', failing)
    const logged = mock.method(console, 'error', () => {})
    assert.equal(await speech(config), "Sorry, I can't reach Wiener Linien right now. Try again in a minute.")
    assert.equal(logged.mock.callCount(), 1)
    assert.match(String(logged.mock.calls[0].arguments[1]), realError)
  })
}

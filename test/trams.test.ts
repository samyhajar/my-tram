import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import {
  reachable,
  sentence,
  speech,
  type Config,
  type Departure,
  type Monitor,
  type MonitorDeparture,
} from '../lib/trams.ts'

const DIVA = '60201184'
const config: Config = {
  stops: [
    {
      diva: DIVA,
      name: 'Schottentor',
      walkMinutes: 6,
      lines: [
        { name: '41', direction: 'H', towards: 'Pötzleinsdorf' },
        { name: '40', direction: 'H', towards: 'Herbeckstraße' },
      ],
    },
  ],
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

// What `sentence` gets for a normal run of my tram; tests override single fields.
const tram: Departure = { stop: 'Scheibenbergstraße', line: '41', towards: 'Schottentor', countdown: 18, leaveIn: 10 }
const START = `From ${LANG('Scheibenbergstraße')}, line 41 to ${LANG('Schottentor')} leaves in 18 minutes`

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
    { stop: 'Schottentor', line: '41', towards: 'Pötzleinsdorf', countdown: 9, leaveIn: 3 },
  ])
})

test('prefers the vehicle over the line, and keeps a short run with the place where it ends', () => {
  const shortRun = dep(9, { vehicle: { name: '41', towards: 'Gersthof', direction: 'H' } })
  const otherWay = dep(12, { vehicle: { name: '41', towards: 'Schottentor U', direction: 'R' } })
  assert.deepEqual(reachable([monitor('41', 'Pötzleinsdorf', 'H', [shortRun, otherWay])], config), [
    { stop: 'Schottentor', line: '41', towards: 'Pötzleinsdorf', endsAt: 'Gersthof', countdown: 9, leaveIn: 3 },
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

test('cleans up the name of the place where a tram ends: S and U markers, and the depot part', () => {
  const endsAt = (name: string) => reachable([monitor('41', name, 'H', [dep(9)])], config)[0].endsAt
  assert.equal(endsAt('Bhf. Meidling S U'), 'Bhf. Meidling')
  assert.equal(endsAt('Schottentor U '), 'Schottentor')
  assert.equal(endsAt('Praterstern S'), 'Praterstern')
  assert.equal(endsAt('Sternwartestraße, Betriebsbhf. Gürtel'), 'Sternwartestraße')
  assert.equal(endsAt('Ottakring, Maroltingergasse'), 'Ottakring, Maroltingergasse')
  assert.equal(endsAt('Pötzleinsdorf U'), undefined) // the normal destination, once the marker is gone
})

test('says the stop, the next departure, when to leave home and the one after', () => {
  const said = sentence([tram, { ...tram, countdown: 25, leaveIn: 17 }, { ...tram, countdown: 33, leaveIn: 25 }])
  assert.equal(said, `${START}. Leave home in 10 minutes. The one after that is in 25 minutes.`)
})

test('says where the second tram ends when it is a short run', () => {
  const said = sentence([tram, { ...tram, countdown: 25, leaveIn: 17, endsAt: 'Sternwartestraße' }])
  assert.equal(
    said,
    `${START}. Leave home in 10 minutes. The one after that is in 25 minutes, but it only goes as far as ${LANG('Sternwartestraße')}.`,
  )
})

test('says where the first tram ends when it is a short run', () => {
  assert.equal(
    sentence([{ ...tram, endsAt: 'Sternwartestraße' }]),
    `${START}, but it only goes as far as ${LANG('Sternwartestraße')}. Leave home in 10 minutes.`,
  )
})

test('says "Leave now!" when there is no time to spare', () => {
  assert.equal(sentence([{ ...tram, leaveIn: 0 }]), `${START}. Leave now!`)
})

test('says "1 minute", not "1 minutes"', () => {
  assert.equal(
    sentence([{ ...tram, countdown: 1, leaveIn: 1 }, { ...tram, countdown: 2, leaveIn: 2 }]),
    `From ${LANG('Scheibenbergstraße')}, line 41 to ${LANG('Schottentor')} leaves in 1 minute. Leave home in 1 minute. The one after that is in 2 minutes.`,
  )
  assert.match(sentence([tram, { ...tram, countdown: 1, leaveIn: 0 }]), /is in 1 minute\.$/)
})

test('names the line and destination when the second departure is a different line', () => {
  const said = sentence([tram, { ...tram, line: '40', towards: 'Herbeckstraße', countdown: 22, leaveIn: 14 }])
  assert.equal(said, `${START}. Leave home in 10 minutes. After that, line 40 to ${LANG('Herbeckstraße')} leaves in 22 minutes.`)
})

test('names the stop when the second departure leaves from a different one', () => {
  const said = sentence([tram, { ...tram, stop: 'Pötzleinsdorf', countdown: 22, leaveIn: 15 }])
  assert.equal(
    said,
    `${START}. Leave home in 10 minutes. After that, from ${LANG('Pötzleinsdorf')}, line 41 to ${LANG('Schottentor')} leaves in 22 minutes.`,
  )
})

test('says so when nothing is reachable', () => {
  assert.equal(sentence([]), "I can't see any departures you could reach right now.")
})

test('XML-escapes every name', () => {
  const said = sentence([{ stop: 'A & B', line: '4<1', towards: '"C"', endsAt: `'D' >`, countdown: 9, leaveIn: 3 }])
  assert.equal(
    said,
    `From ${LANG('A &amp; B')}, line 4&lt;1 to ${LANG('&quot;C&quot;')} leaves in 9 minutes, but it only goes as far as ${LANG('&apos;D&apos; &gt;')}. Leave home in 3 minutes.`,
  )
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
  const two = { stops: [...config.stops, { diva: '60200001', name: 'Elsewhere', walkMinutes: 2, lines: [] }] }

  assert.equal(
    await speech(two),
    `From ${LANG('Schottentor')}, line 41 to ${LANG('Pötzleinsdorf')} leaves in 9 minutes. Leave home in 3 minutes.`,
  )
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

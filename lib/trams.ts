import defaultConfig from '../trams.config.json' with { type: 'json' }

export type Config = {
  stops: {
    diva: string
    name: string
    walkMinutes: number
    // `towards` is where the line normally ends. Trams that end elsewhere are announced as short runs.
    lines: { name: string; direction: string; towards: string }[]
  }[]
}
export type Departure = {
  stop: string
  line: string
  towards: string
  endsAt?: string // only for a short run
  countdown: number
  leaveIn: number
}

// Only the parts of the Wiener Linien monitor response that we read.
type Heading = { name: string; towards: string; direction: string }
export type MonitorDeparture = {
  departureTime: { countdown: number; timePlanned?: string; timeReal?: string }
  vehicle?: Heading
}
export type Monitor = {
  locationStop: { properties: { name: string } }
  lines: (Heading & { departures: { departure: MonitorDeparture[] } })[]
}

const API = 'https://www.wienerlinien.at/ogd_realtime/monitor'

// "Bhf. Meidling S U" becomes "Bhf. Meidling", "Sternwartestraße, Betriebsbhf. Gürtel" becomes "Sternwartestraße".
const tidy = (name: string) => name.trim().replace(/,\s*Betriebsbhf\..*$/, '').replace(/(\s+[SU])+$/, '')

/** The configured departures I can still reach on foot, soonest first, without duplicates. */
export function reachable(monitors: Monitor[], config: Config): Departure[] {
  const found = new Map<string, Departure>()
  for (const monitor of monitors) {
    const diva = monitor.locationStop.properties.name
    const stop = config.stops.find((s) => s.diva === diva)
    if (!stop) continue
    for (const line of monitor.lines) {
      for (const { departureTime: time, vehicle } of line.departures.departure) {
        const name = vehicle?.name ?? line.name
        const direction = vehicle?.direction ?? line.direction
        const wanted = stop.lines.find((l) => l.name === name && l.direction === direction)
        const leaveIn = time.countdown - stop.walkMinutes
        if (!wanted || leaveIn < 0) continue
        // The same line shows up in several monitors of one stop: the planned time tells its departures apart.
        const key = [diva, name, direction, time.timePlanned ?? time.countdown].join('|')
        if (found.has(key)) continue
        const endsAt = tidy(vehicle?.towards ?? line.towards)
        found.set(key, {
          stop: stop.name,
          line: name,
          towards: wanted.towards,
          ...(endsAt !== wanted.towards && { endsAt }),
          countdown: time.countdown,
          leaveIn,
        })
      }
    }
  }
  return [...found.values()].sort((a, b) => a.countdown - b.countdown)
}

const XML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => XML[c])
const minutes = (n: number) => `${n} minute${n === 1 ? '' : 's'}`
const german = (stopName: string) => `<lang xml:lang="de-DE">${esc(stopName)}</lang>`
const lineTo = (d: Departure) => `line ${esc(d.line)} to ${german(d.towards)}`
const shortRun = (d: Departure) => (d.endsAt ? `, but it only goes as far as ${german(d.endsAt)}` : '')

/** SSML (without the <speak> wrapper) for the first two departures. */
export function sentence([first, second]: Departure[]): string {
  if (!first) return "I can't see any departures you could reach right now."
  const leave = first.leaveIn ? `Leave home in ${minutes(first.leaveIn)}.` : 'Leave now!'
  let said = `From ${german(first.stop)}, ${lineTo(first)} leaves in ${minutes(first.countdown)}${shortRun(first)}. ${leave}`
  if (second) {
    const sameStop = second.stop === first.stop
    const sameLine = sameStop && second.line === first.line && second.towards === first.towards
    said += sameLine
      ? ` The one after that is in ${minutes(second.countdown)}`
      : ` After that, ${sameStop ? '' : `from ${german(second.stop)}, `}${lineTo(second)} leaves in ${minutes(second.countdown)}`
    said += `${shortRun(second)}.`
  }
  return said
}

async function fetchMonitors(url: string): Promise<Monitor[]> {
  // Alexa gives up after about 8 s, so stop waiting at 4.5 s.
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(4500) })
  if (!res.ok) throw new Error(`Wiener Linien answered HTTP ${res.status}`)
  const { data, message } = await res.json()
  // Errors such as "too many requests" arrive as HTTP 200 with a message and no data.
  if (!data?.monitors) throw new Error(`Wiener Linien answered ${JSON.stringify(message)}`)
  return data.monitors
}

// Fair use: one request per 15 s. Whoever asks again sooner shares the last request, even a failed one.
// Not `next: { revalidate: 15 }`: after a pause Next would first hand out the old answer, and Alexa
// would read out countdowns from the last time I asked.
let last = { at: 0, url: '', monitors: Promise.resolve<Monitor[]>([]) }

/** What Alexa should say right now. Never throws. */
export async function speech(config: Config = defaultConfig): Promise<string> {
  try {
    const url = `${API}?${config.stops.map((s) => `diva=${s.diva}`).join('&')}`
    if (url !== last.url || Date.now() - last.at >= 15_000) last = { at: Date.now(), url, monitors: fetchMonitors(url) }
    return sentence(reachable(await last.monitors, config))
  } catch (err) {
    console.error('Wiener Linien request failed:', err)
    return "Sorry, I can't reach Wiener Linien right now. Try again in a minute."
  }
}

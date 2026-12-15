import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import type { RequestEnvelope } from 'ask-sdk-model'
import { handle } from '../lib/skill.ts'

const NOTHING = "<speak>I can't see any departures you could reach right now.</speak>"

// Only `request` matters to the skill; the route checks the rest of the envelope.
const envelope = (request: object) => ({ version: '1.0', request }) as RequestEnvelope
const intent = (name: string) => envelope({ type: 'IntentRequest', intent: { name } })

// Wiener Linien answers with no departures, so the tram answer is the same whatever trams.config.json holds.
beforeEach(() => mock.method(globalThis, 'fetch', async () => Response.json({ data: { monitors: [] } })))
afterEach(() => mock.restoreAll())

for (const [name, request] of [
  ['LaunchRequest', envelope({ type: 'LaunchRequest' })],
  ['NextTramIntent', intent('NextTramIntent')],
] as const) {
  test(`${name} says the next departure and ends the session`, async () => {
    const { response } = await handle(request)
    assert.deepEqual(response.outputSpeech, { type: 'SSML', ssml: NOTHING })
    assert.equal(response.shouldEndSession, true)
    assert.equal(response.reprompt, undefined)
  })
}

for (const name of ['AMAZON.HelpIntent', 'AMAZON.FallbackIntent']) {
  test(`${name} gives a short hint with a reprompt and keeps the session open`, async () => {
    const { response } = await handle(intent(name))
    const hint = response.outputSpeech
    assert.ok(hint?.type === 'SSML')
    assert.match(hint.ssml, /^<speak>.*next one.*<\/speak>$/)
    assert.deepEqual(response.reprompt?.outputSpeech, hint)
    assert.equal(response.shouldEndSession, false)
  })
}

for (const name of ['AMAZON.StopIntent', 'AMAZON.CancelIntent', 'AMAZON.NavigateHomeIntent']) {
  test(`${name} says "Bye!" and ends the session`, async () => {
    const { response } = await handle(intent(name))
    assert.deepEqual(response.outputSpeech, { type: 'SSML', ssml: '<speak>Bye!</speak>' })
    assert.equal(response.shouldEndSession, true)
  })
}

test('SessionEndedRequest gets a valid response with no speech', async () => {
  assert.deepEqual(await handle(envelope({ type: 'SessionEndedRequest', reason: 'USER_INITIATED' })), {
    version: '1.0',
    response: {},
  })
})

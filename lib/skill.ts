import type { RequestEnvelope, ResponseEnvelope } from 'ask-sdk-model'
import { speech } from './trams.ts'

const HINT = 'You can ask me when the next one is.'

// A reprompt keeps the session open; without one the session ends.
function say(ssml: string, reprompt?: string): ResponseEnvelope {
  const speak = (text: string) => ({ type: 'SSML' as const, ssml: `<speak>${text}</speak>` })
  return {
    version: '1.0',
    response: {
      outputSpeech: speak(ssml),
      ...(reprompt && { reprompt: { outputSpeech: speak(reprompt) } }),
      shouldEndSession: !reprompt,
    },
  }
}

export async function handle({ request }: RequestEnvelope): Promise<ResponseEnvelope> {
  if (request.type === 'LaunchRequest') return say(await speech())
  if (request.type !== 'IntentRequest') return { version: '1.0', response: {} } // SessionEndedRequest
  switch (request.intent.name) {
    case 'NextTramIntent':
      return say(await speech())
    case 'AMAZON.StopIntent':
    case 'AMAZON.CancelIntent':
    case 'AMAZON.NavigateHomeIntent':
      return say('Bye!')
    default: // AMAZON.HelpIntent and AMAZON.FallbackIntent
      return say(HINT, HINT)
  }
}

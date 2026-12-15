import { speech } from '../lib/trams.ts'

// Prints what Alexa would say right now, without the SSML tags.
console.log((await speech()).replace(/<[^>]+>/g, ''))

import {parts} from '../src/parts.js'

// The baseline head is composed of skin, hair, eye and ear, in that order.
const svg = parts.head.svg
const paths = svg.match(/<path [^>]*\/>/g)
if (paths?.length !== 4) throw Error('Baseline head artwork changed; review the reference masks.')
const [skin,hair,eye,ear] = paths
export const hairSilhouette = svg.replace(skin,'').replace(eye,'').replace(ear,'')
export const facialDetails = svg.replace(skin,'').replace(hair,'')

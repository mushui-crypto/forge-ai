import weapon from '../poc-01b/normalized/weapon.png?url'
import weaponManifest from '../poc-01b/normalized/weapon.json'
import outfit from '../poc-01b/normalized/outfit.png?url'
import outfitManifest from '../poc-01b/normalized/outfit.json'
import hair from '../poc-01b/normalized/hair.png?url'
import hairManifest from '../poc-01b/normalized/hair.json'

const part = (label, url, manifest) => ({
  label, url, source: 'ai-normalized-png',
  width: manifest.size[0], height: manifest.size[1], anchor: manifest.anchor,
})

export const aiParts = {
  [weaponManifest.partId]: part('AI 晶石法杖', weapon, weaponManifest),
  [hairManifest.partId]: part('AI 前发', hair, hairManifest),
  [outfitManifest.partId]: part('AI 法师短袍', outfit, outfitManifest),
}
